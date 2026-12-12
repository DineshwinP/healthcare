package workers

import (
	"context"
	"log/slog"
	"time"

	"github.com/aarogyatwin/emergency-engine/internal/blood"
	"github.com/aarogyatwin/emergency-engine/internal/config"
	"github.com/aarogyatwin/emergency-engine/internal/db"
	"github.com/aarogyatwin/emergency-engine/internal/events"
	"github.com/aarogyatwin/emergency-engine/internal/ports"
	"github.com/aarogyatwin/emergency-engine/internal/ws"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// SweepCounts summarizes actions executed in one durable UTC sweep pass.
type SweepCounts struct {
	MaskedRings         int
	Cascades            int
	SupervisorEscalated int
	HandoverEscalated   int
	CrewEscalated       int
	BedHoldsExpired     int
	BedHoldsQuarantined int
	BloodExpiredCommits int
	BloodCasesPaused    int
	BloodRingsExpanded  int
}

// TimerWorker executes idempotent, UTC-backed durable escalation & expiration sweeps.
type TimerWorker struct {
	pool         *pgxpool.Pool
	cfg          config.Config
	telephony    ports.TelephonyBridgePort
	wsHub        *ws.Hub
	donorCounter blood.DonorCounterPort
	logger       *slog.Logger
}

func NewTimerWorker(
	pool *pgxpool.Pool,
	cfg config.Config,
	telephony ports.TelephonyBridgePort,
	wsHub *ws.Hub,
	donorCounter blood.DonorCounterPort,
	logger *slog.Logger,
) *TimerWorker {
	return &TimerWorker{
		pool:         pool,
		cfg:          cfg,
		telephony:    telephony,
		wsHub:        wsHub,
		donorCounter: donorCounter,
		logger:       logger,
	}
}

func (w *TimerWorker) RunLoop(ctx context.Context, interval time.Duration) {
	if interval <= 0 {
		interval = time.Second
	}
	ticker := time.NewTicker(interval)
	defer ticker.Stop()

	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if _, err := w.SweepAll(ctx); err != nil && ctx.Err() == nil && w.logger != nil {
				w.logger.Warn("timer_sweep_error", slog.String("error", err.Error()))
			}
		}
	}
}

func (w *TimerWorker) SweepAll(ctx context.Context) (SweepCounts, error) {
	var counts SweepCounts
	var err error

	if counts.MaskedRings, err = w.SweepDoctorRing(ctx); err != nil {
		return counts, err
	}
	if counts.Cascades, err = w.SweepDoctorCascade(ctx); err != nil {
		return counts, err
	}
	if counts.SupervisorEscalated, err = w.SweepSupervisorDeadline(ctx); err != nil {
		return counts, err
	}
	if counts.HandoverEscalated, err = w.SweepHandoverAck(ctx); err != nil {
		return counts, err
	}
	if counts.CrewEscalated, err = w.SweepAmbulanceCrewEscalation(ctx); err != nil {
		return counts, err
	}
	if counts.BedHoldsExpired, counts.BedHoldsQuarantined, err = w.SweepBedHoldExpiry(ctx); err != nil {
		return counts, err
	}
	if counts.BloodExpiredCommits, counts.BloodCasesPaused, counts.BloodRingsExpanded, err = w.SweepBloodRingsAndCommitments(ctx); err != nil {
		return counts, err
	}
	return counts, nil
}

// SweepDoctorRing triggers masked ring at +15s (ring_by <= now) for unacknowledged attempts.
func (w *TimerWorker) SweepDoctorRing(ctx context.Context) (int, error) {
	type ringItem struct {
		attemptID string
		caseID    string
		tenantID  string
		rosterID  string
	}
	items, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) ([]ringItem, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT a.id::text, a.sos_case_id::text, a.tenant_id::text, a.roster_id::text
			   FROM sos_doctor_attempts a
			   JOIN emergency_doctor_sos_cases c ON c.id = a.sos_case_id
			  WHERE a.state = 'ALERTING'
			    AND a.ring_by <= now()
			    AND a.cascade_at > now()
			    AND c.state <> 'CLOSED'
			    AND c.lead_role_id IS NULL
			  FOR UPDATE OF a SKIP LOCKED`,
		)
		if err != nil {
			return nil, err
		}
		var list []ringItem
		for rows.Next() {
			var it ringItem
			if err := rows.Scan(&it.attemptID, &it.caseID, &it.tenantID, &it.rosterID); err != nil {
				rows.Close()
				return nil, err
			}
			list = append(list, it)
		}
		rows.Close()

		for _, it := range list {
			if _, err := tx.Exec(
				ctx,
				`UPDATE sos_doctor_attempts
				    SET state = 'RINGING', attempt_version = attempt_version + 1, version = version + 1
				  WHERE id = $1`,
				it.attemptID,
			); err != nil {
				return nil, err
			}
			if _, err := tx.Exec(
				ctx,
				`UPDATE emergency_doctor_sos_cases
				    SET state = CASE WHEN state = 'ALERTING' THEN 'RINGING' ELSE state END,
				        version = version + 1
				  WHERE id = $1 AND lead_role_id IS NULL AND state <> 'CLOSED'`,
				it.caseID,
			); err != nil {
				return nil, err
			}
		}
		return list, nil
	})
	if err != nil {
		return 0, err
	}

	for _, it := range items {
		_, _ = w.telephony.TriggerMaskedRing(ctx, it.caseID, it.attemptID, "roster:"+it.rosterID)
		if w.wsHub != nil {
			w.wsHub.BroadcastEvent("sos_case:"+it.caseID, it.tenantID, "DOCTOR_RINGING", it.attemptID, nil)
		}
	}
	return len(items), nil
}

// SweepDoctorCascade expires attempts past +20s (cascade_at <= now), transitions to CASCADED preserving supervisor_due_at, and alerts next eligible specialist.
func (w *TimerWorker) SweepDoctorCascade(ctx context.Context) (int, error) {
	type cascadeEvt struct {
		caseID       string
		tenantID     string
		expiredID    string
		nextAttempt  string
		nextRosterID string
	}
	evts, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) ([]cascadeEvt, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT a.id::text, a.sos_case_id::text, a.tenant_id::text, a.attempt_version
			   FROM sos_doctor_attempts a
			   JOIN emergency_doctor_sos_cases c ON c.id = a.sos_case_id
			  WHERE a.state IN ('ALERTING','RINGING')
			    AND a.cascade_at <= now()
			    AND c.state <> 'CLOSED'
			    AND c.lead_role_id IS NULL
			  FOR UPDATE OF a, c SKIP LOCKED`,
		)
		if err != nil {
			return nil, err
		}
		type target struct {
			attemptID string
			caseID    string
			tenantID  string
			ver       int
		}
		var targets []target
		for rows.Next() {
			var t target
			if err := rows.Scan(&t.attemptID, &t.caseID, &t.tenantID, &t.ver); err != nil {
				rows.Close()
				return nil, err
			}
			targets = append(targets, t)
		}
		rows.Close()

		var out []cascadeEvt
		for _, t := range targets {
			_, err := tx.Exec(
				ctx,
				`UPDATE sos_doctor_attempts
				    SET state = 'EXPIRED', attempt_version = attempt_version + 1, version = version + 1
				  WHERE id = $1`,
				t.attemptID,
			)
			if err != nil {
				return nil, err
			}

			// Preserve original supervisor_due_at!
			_, err = tx.Exec(
				ctx,
				`UPDATE emergency_doctor_sos_cases
				    SET state = 'CASCADED', version = version + 1
				  WHERE id = $1 AND lead_role_id IS NULL AND state <> 'CLOSED'`,
				t.caseID,
			)
			if err != nil {
				return nil, err
			}

			var nextRosterID, nextAttemptID string
			err = tx.QueryRow(
				ctx,
				`SELECT cer.id::text
				   FROM clinician_emergency_roster cer
				   JOIN provider_facilities pf ON pf.id = cer.hospital_id
				   JOIN users u ON u.id = cer.practitioner_user_id
				  WHERE cer.tenant_id = $1
				    AND pf.kyc_status = 'VERIFIED'
				    AND pf.license_expires_at > now()
				    AND u.status = 'ACTIVE'
				    AND cer.verified_until > now()
				    AND cer.state = 'ON_DUTY_AVAILABLE'
				    AND cer.available_slots > 0
				    AND cer.heartbeat_at > now() - INTERVAL '30 seconds'
				    AND cer.shift_range @> now()
				    AND NOT EXISTS (
				      SELECT 1 FROM sos_doctor_attempts sda
				       WHERE sda.sos_case_id = $2 AND sda.roster_id = cer.id
				    )
				  ORDER BY cer.hospital_id ASC, cer.id ASC
				  LIMIT 1`,
				t.tenantID, t.caseID,
			).Scan(&nextRosterID)
			if err == nil && nextRosterID != "" {
				var maxNum int
				_ = tx.QueryRow(ctx, `SELECT COALESCE(MAX(attempt_number), 0) FROM sos_doctor_attempts WHERE sos_case_id = $1`, t.caseID).Scan(&maxNum)
				nextAttemptID = uuid.NewString()
				_, insErr := tx.Exec(
					ctx,
					`INSERT INTO sos_doctor_attempts
					  (id, tenant_id, region_code, sos_case_id, attempt_number, roster_id, state, ring_by, cascade_at, attempt_version)
					 VALUES ($1, $2, $3, $4, $5, $6, 'ALERTING', now() + INTERVAL '15 seconds', now() + INTERVAL '20 seconds', 1)`,
					nextAttemptID, t.tenantID, w.cfg.DataRegion, t.caseID, maxNum+1, nextRosterID,
				)
				if insErr == nil {
					_, _ = tx.Exec(ctx, `UPDATE emergency_doctor_sos_cases SET active_attempt_id = $2 WHERE id = $1`, t.caseID, nextAttemptID)
				}
			}

			_ = events.AppendOutboxEvent(ctx, tx, t.tenantID, t.caseID, "sos.doctor.cascaded.v1", int64(t.ver+1), t.attemptID, uuid.NewString())
			out = append(out, cascadeEvt{
				caseID:       t.caseID,
				tenantID:     t.tenantID,
				expiredID:    t.attemptID,
				nextAttempt:  nextAttemptID,
				nextRosterID: nextRosterID,
			})
		}
		return out, nil
	})
	if err != nil {
		return 0, err
	}

	if w.wsHub != nil {
		for _, e := range evts {
			w.wsHub.BroadcastEvent("sos_case:"+e.caseID, e.tenantID, "sos.doctor.cascaded.v1", e.expiredID, nil)
			if e.nextRosterID != "" && e.nextAttempt != "" {
				w.wsHub.BroadcastEvent("clinician:"+e.nextRosterID, e.tenantID, "sos.doctor.alerted.v1", e.nextAttempt, nil)
			}
		}
	}
	return len(evts), nil
}

// SweepSupervisorDeadline marks uncovered cases past +60s as SUPERVISED and alerts the duty supervisor.
func (w *TimerWorker) SweepSupervisorDeadline(ctx context.Context) (int, error) {
	type supEvt struct {
		caseID   string
		tenantID string
	}
	evts, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) ([]supEvt, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT id::text, tenant_id::text
			   FROM emergency_doctor_sos_cases
			  WHERE lead_role_id IS NULL
			    AND is_supervised = false
			    AND supervisor_due_at IS NOT NULL
			    AND supervisor_due_at <= now()
			    AND state <> 'CLOSED'
			  FOR UPDATE SKIP LOCKED`,
		)
		if err != nil {
			return nil, err
		}
		var list []supEvt
		for rows.Next() {
			var e supEvt
			if err := rows.Scan(&e.caseID, &e.tenantID); err != nil {
				rows.Close()
				return nil, err
			}
			list = append(list, e)
		}
		rows.Close()

		for _, e := range list {
			_, err := tx.Exec(
				ctx,
				`UPDATE emergency_doctor_sos_cases
				    SET is_supervised = true, state = 'SUPERVISED', version = version + 1
				  WHERE id = $1`,
				e.caseID,
			)
			if err != nil {
				return nil, err
			}
			_ = events.RecordICTAudit(ctx, tx, e.tenantID, uuid.NewString(), nil, "SUPERVISOR_ESCALATION_60S", "ALLOW", e.caseID)
		}
		return list, nil
	})
	if err != nil {
		return 0, err
	}
	if w.wsHub != nil {
		for _, e := range evts {
			w.wsHub.BroadcastEvent("sos_case:"+e.caseID, e.tenantID, "SUPERVISOR_ESCALATED", e.caseID, map[string]any{
				"uncovered_clinical_case": true,
			})
		}
	}
	return len(evts), nil
}

// SweepHandoverAck escalates ER handovers unacknowledged at +30s.
func (w *TimerWorker) SweepHandoverAck(ctx context.Context) (int, error) {
	type ackEvt struct {
		caseID   string
		tenantID string
	}
	evts, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) ([]ackEvt, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT c.id::text, c.tenant_id::text
			   FROM emergency_doctor_sos_cases c
			  WHERE c.handover_ref IS NOT NULL
			    AND c.er_acknowledged_at IS NULL
			    AND c.handover_ack_due_at IS NOT NULL
			    AND c.handover_ack_due_at <= now()
			    AND c.state <> 'CLOSED'
			    AND NOT EXISTS (
			      SELECT 1 FROM access_events ae
			       WHERE ae.resource_id = c.id AND ae.action = 'ER_HANDOVER_ESCALATED_30S'
			    )
			  FOR UPDATE OF c SKIP LOCKED`,
		)
		if err != nil {
			return nil, err
		}
		var list []ackEvt
		for rows.Next() {
			var e ackEvt
			if err := rows.Scan(&e.caseID, &e.tenantID); err != nil {
				rows.Close()
				return nil, err
			}
			list = append(list, e)
		}
		rows.Close()

		for _, e := range list {
			corr := uuid.NewString()
			_ = events.RecordAccessEvent(ctx, tx, e.tenantID, nil, "SYSTEM", nil, nil, "SOS_HANDOVER", e.caseID, "ER_HANDOVER_ESCALATED_30S", "ALLOW", corr)
			_ = events.RecordICTAudit(ctx, tx, e.tenantID, corr, nil, "ER_HANDOVER_ACK_TIMEOUT_30S", "ALLOW", e.caseID)
		}
		return list, nil
	})
	if err != nil {
		return 0, err
	}
	if w.wsHub != nil {
		for _, e := range evts {
			w.wsHub.BroadcastEvent("sos_case:"+e.caseID, e.tenantID, "ER_HANDOVER_ESCALATED", e.caseID, nil)
		}
	}
	return len(evts), nil
}

// SweepAmbulanceCrewEscalation alerts shift lead at +60s when no crew has accepted dispatch (AC-05, T4B-05).
func (w *TimerWorker) SweepAmbulanceCrewEscalation(ctx context.Context) (int, error) {
	type escEvt struct {
		dispatchID string
		caseID     string
		tenantID   string
	}
	evts, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) ([]escEvt, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT d.id::text, d.sos_case_id::text, d.tenant_id::text
			   FROM annotated_ambulance_dispatches d
			  WHERE d.crew_escalated_at IS NULL
			    AND d.crew_escalation_due_at <= now()
			    AND d.state NOT IN ('ARRIVED','HANDED_OVER','CLOSED')
			    AND NOT EXISTS (
			      SELECT 1 FROM hospital_fleet_plans p
			       WHERE p.dispatch_id = d.id AND p.state = 'ASSIGNED' AND p.crew_ack_at IS NOT NULL
			    )
			  FOR UPDATE OF d SKIP LOCKED`,
		)
		if err != nil {
			return nil, err
		}
		var list []escEvt
		for rows.Next() {
			var e escEvt
			if err := rows.Scan(&e.dispatchID, &e.caseID, &e.tenantID); err != nil {
				rows.Close()
				return nil, err
			}
			list = append(list, e)
		}
		rows.Close()

		for _, e := range list {
			_, err := tx.Exec(
				ctx,
				`UPDATE annotated_ambulance_dispatches
				    SET crew_escalated_at = now(),
				        state = 'SUPERVISED',
				        version = version + 1
				  WHERE id = $1`,
				e.dispatchID,
			)
			if err != nil {
				return nil, err
			}
			_ = events.RecordICTAudit(ctx, tx, e.tenantID, uuid.NewString(), nil, "AMBULANCE_CREW_ESCALATION_60S", "ALLOW", e.dispatchID)
		}
		return list, nil
	})
	if err != nil {
		return 0, err
	}
	if w.wsHub != nil {
		for _, e := range evts {
			w.wsHub.BroadcastEvent("sos_case:"+e.caseID, e.tenantID, "AMBULANCE_CREW_ESCALATED", e.dispatchID, map[string]any{
				"direct_emergency_numbers": []string{"112", "108"},
			})
		}
	}
	return len(evts), nil
}

// SweepBedHoldExpiry expires 10m holds while respecting failover fence_epoch & pool quarantine (AC-03, T4B-15).
func (w *TimerWorker) SweepBedHoldExpiry(ctx context.Context) (expired int, quarantined int, err error) {
	type expRes struct {
		expired     int
		quarantined int
	}
	res, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) (expRes, error) {
		rows, err := tx.Query(
			ctx,
			`SELECT h.id::text, h.tenant_id::text, h.bed_id::text, h.fence_epoch,
			        COALESCE((pf.readiness_flags->>'fence_epoch')::bigint, 0),
			        COALESCE((pf.readiness_flags->>'pool_quarantined')::boolean, false)
			   FROM hospital_bed_holds h
			   JOIN hospital_beds b ON b.id = h.bed_id
			   JOIN provider_facilities pf ON pf.id = b.facility_id
			  WHERE h.status = 'HELD'
			    AND h.expires_at <= now()
			  FOR UPDATE OF h, b SKIP LOCKED`,
		)
		if err != nil {
			return expRes{}, err
		}
		type item struct {
			holdID      string
			tenantID    string
			bedID       string
			holdEpoch   int64
			facEpoch    int64
			quarantined bool
		}
		var list []item
		for rows.Next() {
			var it item
			if err := rows.Scan(&it.holdID, &it.tenantID, &it.bedID, &it.holdEpoch, &it.facEpoch, &it.quarantined); err != nil {
				rows.Close()
				return expRes{}, err
			}
			list = append(list, it)
		}
		rows.Close()

		var out expRes
		for _, it := range list {
			if it.quarantined || it.holdEpoch < it.facEpoch {
				// AC-03 / T4B-15: Never free a quarantined or stale-epoch bed by expiry alone!
				_, _ = tx.Exec(
					ctx,
					`UPDATE hospital_bed_holds SET status = 'QUARANTINED', version = version + 1 WHERE id = $1`,
					it.holdID,
				)
				_, _ = tx.Exec(
					ctx,
					`UPDATE hospital_beds SET operational_status = 'QUARANTINED', version = version + 1 WHERE id = $1`,
					it.bedID,
				)
				out.quarantined++
				continue
			}

			_, err := tx.Exec(
				ctx,
				`UPDATE hospital_bed_holds SET status = 'EXPIRED', version = version + 1 WHERE id = $1`,
				it.holdID,
			)
			if err != nil {
				return out, err
			}
			_, err = tx.Exec(
				ctx,
				`UPDATE hospital_beds
				    SET operational_status = 'AVAILABLE', version = version + 1
				  WHERE id = $1 AND operational_status = 'HELD'`,
				it.bedID,
			)
			if err != nil {
				return out, err
			}
			_ = events.AppendOutboxEvent(ctx, tx, it.tenantID, it.bedID, "bed.capacity.changed.v1", 1, it.holdID, uuid.NewString())
			out.expired++
		}
		return out, nil
	})
	return res.expired, res.quarantined, err
}

// SweepBloodRingsAndCommitments handles blood commitment expiry, verified_until pausing, and 0/5/10/15m -> 5/10/15/20km concentric ring expansion (AC-14, T4B-16).
func (w *TimerWorker) SweepBloodRingsAndCommitments(ctx context.Context) (expiredCommits int, pausedCases int, expandedRings int, err error) {
	type sweepRes struct {
		expiredCommits int
		pausedCases    int
		expandedRings  int
		pausedEvents   [][2]string // [tenantID, caseID]
		ringEvents     [][3]string // [tenantID, caseID, ringKM]
	}

	res, err := db.WithSystemTx(ctx, w.pool, func(ctx context.Context, tx pgx.Tx) (sweepRes, error) {
		var out sweepRes

		// 1. Expire timed-out blood_commitments once & reconcile units_confirmed.
		cRows, err := tx.Query(
			ctx,
			`SELECT bc.id::text, bc.blood_case_id::text, bc.tenant_id::text
			   FROM blood_commitments bc
			   JOIN blood_sos_cases c ON c.id = bc.blood_case_id
			  WHERE bc.status = 'COMMITTED'
			    AND bc.expires_at <= now()
			    AND c.status NOT IN ('CLOSED','CANCELLED')
			  FOR UPDATE OF bc, c SKIP LOCKED`,
		)
		if err != nil {
			return out, err
		}
		type expCommit struct {
			commitID string
			caseID   string
			tenantID string
		}
		var expList []expCommit
		for cRows.Next() {
			var ec expCommit
			if err := cRows.Scan(&ec.commitID, &ec.caseID, &ec.tenantID); err != nil {
				cRows.Close()
				return out, err
			}
			expList = append(expList, ec)
		}
		cRows.Close()

		touchedCases := make(map[string]bool)
		for _, ec := range expList {
			tag, err := tx.Exec(
				ctx,
				`UPDATE blood_commitments SET status = 'EXPIRED', version = version + 1 WHERE id = $1 AND status = 'COMMITTED'`,
				ec.commitID,
			)
			if err != nil {
				return out, err
			}
			if tag.RowsAffected() > 0 {
				out.expiredCommits++
				touchedCases[ec.caseID] = true
			}
		}
		for caseID := range touchedCases {
			var totalConfirmed, unitsNeeded int
			_ = tx.QueryRow(
				ctx,
				`SELECT COALESCE(SUM(units_committed), 0) FROM blood_commitments WHERE blood_case_id = $1 AND status = 'COMMITTED'`,
				caseID,
			).Scan(&totalConfirmed)
			_ = tx.QueryRow(ctx, `SELECT units_needed FROM blood_sos_cases WHERE id = $1`, caseID).Scan(&unitsNeeded)
			nextStatus := "BROADCAST"
			if totalConfirmed >= unitsNeeded && unitsNeeded > 0 {
				nextStatus = "FULFILLED"
			} else if totalConfirmed > 0 {
				nextStatus = "PARTLY_COMMITTED"
			}
			_, _ = tx.Exec(
				ctx,
				`UPDATE blood_sos_cases SET units_confirmed = $2, status = $3, version = version + 1 WHERE id = $1 AND status NOT IN ('CLOSED','CANCELLED')`,
				caseID, totalConfirmed, nextStatus,
			)
		}

		// 2. Pause alerts when verified_until expires & notify responsible officer (AC-14).
		pRows, err := tx.Query(
			ctx,
			`SELECT id::text, tenant_id::text
			   FROM blood_sos_cases
			  WHERE status IN ('VERIFIED','BROADCAST','PARTLY_COMMITTED')
			    AND verified_until IS NOT NULL
			    AND verified_until <= now()
			  FOR UPDATE SKIP LOCKED`,
		)
		if err != nil {
			return out, err
		}
		var pauseList [][2]string
		for pRows.Next() {
			var cid, tid string
			if err := pRows.Scan(&cid, &tid); err != nil {
				pRows.Close()
				return out, err
			}
			pauseList = append(pauseList, [2]string{tid, cid})
		}
		pRows.Close()

		for _, pair := range pauseList {
			_, err := tx.Exec(ctx, `UPDATE blood_sos_cases SET status = 'EXPIRED', version = version + 1 WHERE id = $1`, pair[1])
			if err != nil {
				return out, err
			}
			_ = events.RecordICTAudit(ctx, tx, pair[0], uuid.NewString(), nil, "BLOOD_VERIFIED_UNTIL_EXPIRED_PAUSED", "ALLOW", pair[1])
			out.pausedCases++
			out.pausedEvents = append(out.pausedEvents, pair)
		}

		// 3. Concentric ring expansion: 0/5/10/15 min -> 5/10/15/20 km.
		rRows, err := tx.Query(
			ctx,
			`SELECT id::text, tenant_id::text, facility_id::text, blood_group, current_ring_km, verified_at
			   FROM blood_sos_cases
			  WHERE status IN ('VERIFIED','BROADCAST','PARTLY_COMMITTED')
			    AND verified_at IS NOT NULL
			    AND (verified_until IS NULL OR verified_until > now())
			    AND current_ring_km < 20
			  FOR UPDATE SKIP LOCKED`,
		)
		if err != nil {
			return out, err
		}
		type ringCase struct {
			id, tenantID, facID, bloodGroup string
			curRing                         int
			verifiedAt                      time.Time
		}
		var ringList []ringCase
		for rRows.Next() {
			var rc ringCase
			if err := rRows.Scan(&rc.id, &rc.tenantID, &rc.facID, &rc.bloodGroup, &rc.curRing, &rc.verifiedAt); err != nil {
				rRows.Close()
				return out, err
			}
			ringList = append(ringList, rc)
		}
		rRows.Close()

		now := time.Now().UTC()
		for _, rc := range ringList {
			elapsed := now.Sub(rc.verifiedAt)
			targetRing := 5
			switch {
			case elapsed >= 15*time.Minute:
				targetRing = 20
			case elapsed >= 10*time.Minute:
				targetRing = 15
			case elapsed >= 5*time.Minute:
				targetRing = 10
			}
			if targetRing == 5 && w.donorCounter != nil {
				if cnt, cErr := w.donorCounter.EligibleDonorsInRadius(ctx, rc.tenantID, rc.facID, rc.bloodGroup, 5); cErr == nil && cnt < 3 {
					targetRing = 10
				}
			}
			if targetRing > rc.curRing {
				_, err := tx.Exec(
					ctx,
					`UPDATE blood_sos_cases SET current_ring_km = $2, version = version + 1 WHERE id = $1`,
					rc.id, targetRing,
				)
				if err != nil {
					return out, err
				}
				out.expandedRings++
				ringStr := "10"
				if targetRing == 15 {
					ringStr = "15"
				} else if targetRing == 20 {
					ringStr = "20"
				}
				out.ringEvents = append(out.ringEvents, [3]string{rc.tenantID, rc.id, ringStr})
			}
		}

		return out, nil
	})
	if err != nil {
		return 0, 0, 0, err
	}

	if w.wsHub != nil {
		for _, ev := range res.pausedEvents {
			w.wsHub.BroadcastEvent("blood_alerts:"+ev[0], ev[0], "BLOOD_REVALIDATION_REQUIRED", ev[1], nil)
		}
		for _, ev := range res.ringEvents {
			w.wsHub.BroadcastEvent("blood_alerts:"+ev[0], ev[0], "BLOOD_RING_EXPANDED", ev[1], map[string]any{"current_ring_km": ev[2]})
		}
	}
	return res.expiredCommits, res.pausedCases, res.expandedRings, nil
}
