package dispatch

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/aarogyatwin/emergency-engine/internal/config"
	"github.com/aarogyatwin/emergency-engine/internal/db"
	"github.com/aarogyatwin/emergency-engine/internal/events"
	"github.com/aarogyatwin/emergency-engine/internal/middleware"
	"github.com/aarogyatwin/emergency-engine/internal/ports"
	"github.com/aarogyatwin/emergency-engine/internal/ws"
	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Handler struct {
	pool  *pgxpool.Pool
	cfg   config.Config
	pqc   ports.PQCKeySignerPort
	wsHub *ws.Hub
}

func NewHandler(pool *pgxpool.Pool, cfg config.Config, pqc ports.PQCKeySignerPort, wsHub *ws.Hub) *Handler {
	return &Handler{pool: pool, cfg: cfg, pqc: pqc, wsHub: wsHub}
}

func (h *Handler) RegisterRoutes(r chi.Router) {
	r.Post("/v2/hospital/dispatch/{dispatch_id}/plan", h.PlanDispatch)
	r.Get("/v2/field/assignment", h.GetFieldAssignment)
	r.Get("/v2/field/assignment/emergency-card", h.GetFieldEmergencyCard)
	r.Post("/v2/field/assignment/ack", h.AckFieldAssignment)
}

type PlanDispatchRequest struct {
	PlanVersion        int     `json:"plan_version"`
	AnnotationRevision int     `json:"annotation_revision"`
	VehicleID          string  `json:"vehicle_id"`
	CrewID             string  `json:"crew_id"`
	ReceivingSiteID    string  `json:"receiving_site_id"`
	UnitCode           string  `json:"unit_code"`
	FenceEpoch         int64   `json:"fence_epoch"`
	TakeoverAckRef     *string `json:"takeover_ack_ref,omitempty"`
}

func vehicleSatisfiesAnnotation(vehicleClass string, vehicleEq []string, requiredClass string, requiredEq []string) error {
	if vehicleClass == "MORTUARY" {
		return middleware.NewAppError(middleware.CodeDomainRuleViolation, "MORTUARY vehicles are strictly excluded from patient dispatch")
	}
	if requiredClass != "" {
		switch requiredClass {
		case "CARDIAC":
			if vehicleClass != "CARDIAC" && vehicleClass != "AIR" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, "CARDIAC capability set requires CARDIAC or AIR unit")
			}
		case "NICU_PICU":
			if vehicleClass != "NICU_PICU" && vehicleClass != "AIR" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, "NICU_PICU capability set requires NICU_PICU or AIR unit")
			}
		case "ICU":
			if vehicleClass != "ICU" && vehicleClass != "AIR" && vehicleClass != "CARDIAC" && vehicleClass != "NICU_PICU" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Vehicle class %s cannot satisfy ICU requirement", vehicleClass))
			}
		case "ALS":
			if vehicleClass == "BLS" || vehicleClass == "WHEELCHAIR" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Vehicle class %s cannot satisfy ALS requirement", vehicleClass))
			}
		case "BLS":
			if vehicleClass == "WHEELCHAIR" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, "WHEELCHAIR unit cannot satisfy BLS requirement")
			}
		case "AIR":
			if vehicleClass != "AIR" {
				return middleware.NewAppError(middleware.CodeDomainRuleViolation, "AIR requirement requires AIR unit")
			}
		}
	}

	haveEq := make(map[string]bool, len(vehicleEq))
	for _, eq := range vehicleEq {
		haveEq[strings.ToUpper(strings.TrimSpace(eq))] = true
	}
	for _, req := range requiredEq {
		norm := strings.ToUpper(strings.TrimSpace(req))
		if norm != "" && !haveEq[norm] {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Vehicle lacks required clinical equipment %q", req))
		}
	}
	return nil
}

// PlanDispatch assigns or performs controlled takeover under the 3 partial unique indexes (INV-03, T4B-06, T4B-07, T4B-15).
func (h *Handler) PlanDispatch(w http.ResponseWriter, r *http.Request) {
	dispatchID := chi.URLParam(r, "dispatch_id")
	if _, err := uuid.Parse(dispatchID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid dispatch_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" && claims.Role != "GOVERNANCE_OPS" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "HOSPITAL_STAFF role required for fleet planning"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req PlanDispatchRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if req.PlanVersion <= 0 || req.AnnotationRevision < 0 || req.FenceEpoch < 0 || len(strings.TrimSpace(req.UnitCode)) == 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Invalid plan_version, annotation_revision, fence_epoch, or unit_code"))
		return
	}
	for _, idField := range []string{req.VehicleID, req.CrewID, req.ReceivingSiteID} {
		if _, err := uuid.Parse(idField); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "vehicle_id, crew_id, and receiving_site_id must be valid UUIDs"))
			return
		}
	}

	type planResp struct {
		PlanID             string  `json:"plan_id"`
		DispatchID         string  `json:"dispatch_id"`
		PlanVersion        int     `json:"plan_version"`
		AnnotationRevision int     `json:"annotation_revision"`
		VehicleID          string  `json:"vehicle_id"`
		CrewID             string  `json:"crew_id"`
		ReceivingSiteID    string  `json:"receiving_site_id"`
		SourcePool         string  `json:"source_pool"`
		PoolTransitioned   *string `json:"pool_transitioned,omitempty"`
		State              string  `json:"state"`
		FenceEpoch         int64   `json:"fence_epoch"`
		ControlledTakeover bool    `json:"controlled_takeover"`
	}

	var errStaleFence = errors.New("stale_fence_epoch")

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, planResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "HOSPITAL_DISPATCH_PLAN:"+dispatchID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, planResp, error) {
				var sosCaseID, dState string
				var latestAnnRev int
				var activePlanID *string
				err := tx.QueryRow(
					ctx,
					`SELECT sos_case_id::text, state, latest_annotation_revision, active_plan_id::text
					   FROM annotated_ambulance_dispatches
					  WHERE id = $1 AND tenant_id = $2
					  FOR UPDATE`,
					dispatchID, hdrs.TenantID,
				).Scan(&sosCaseID, &dState, &latestAnnRev, &activePlanID)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, planResp{}, middleware.NewAppError(middleware.CodeNotFound, "Dispatch not found")
					}
					return 0, planResp{}, err
				}
				if dState == "CLOSED" {
					return 0, planResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Dispatch is closed")
				}
				if req.AnnotationRevision != latestAnnRev {
					return 0, planResp{}, middleware.NewConflictError("Stale annotation_revision; re-read latest clinician upgrade", &latestAnnRev)
				}

				// Load vehicle and reject MORTUARY immediately.
				var vehHospitalID, vehPool, vehClass string
				var vehEq []string
				var vehActive bool
				err = tx.QueryRow(
					ctx,
					`SELECT hospital_id::text, source_pool, fleet_class, equipment, is_active
					   FROM hospital_fleet_vehicles
					  WHERE id = $1 AND tenant_id = $2
					  FOR SHARE`,
					req.VehicleID, hdrs.TenantID,
				).Scan(&vehHospitalID, &vehPool, &vehClass, &vehEq, &vehActive)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, planResp{}, middleware.NewAppError(middleware.CodeNotFound, "Fleet vehicle not found")
					}
					return 0, planResp{}, err
				}
				if vehClass == "MORTUARY" {
					return 0, planResp{}, middleware.NewAppError(middleware.CodeDomainRuleViolation, "MORTUARY vehicles are strictly excluded from emergency dispatch")
				}
				if !vehActive {
					return 0, planResp{}, middleware.NewAppError(middleware.CodeResourceLocked, "Fleet vehicle is inactive")
				}

				// Validate fence_epoch against receiving site / vehicle hospital failover fences (T4B-15, AC-03).
				var siteFenceEpoch int64
				var siteQuarantined bool
				_ = tx.QueryRow(
					ctx,
					`SELECT COALESCE((readiness_flags->>'fence_epoch')::bigint, 0),
					        COALESCE((readiness_flags->>'pool_quarantined')::boolean, false)
					   FROM provider_facilities
					  WHERE id = $1 AND tenant_id = $2`,
					req.ReceivingSiteID, hdrs.TenantID,
				).Scan(&siteFenceEpoch, &siteQuarantined)

				var vehHospFence int64
				var vehHospQuarantined bool
				_ = tx.QueryRow(
					ctx,
					`SELECT COALESCE((readiness_flags->>'fence_epoch')::bigint, 0),
					        COALESCE((readiness_flags->>'pool_quarantined')::boolean, false)
					   FROM provider_facilities
					  WHERE id = $1 AND tenant_id = $2`,
					vehHospitalID, hdrs.TenantID,
				).Scan(&vehHospFence, &vehHospQuarantined)

				var maxPlanFence int64
				_ = tx.QueryRow(
					ctx,
					`SELECT COALESCE(MAX(fence_epoch), 0) FROM hospital_fleet_plans WHERE dispatch_id = $1 AND tenant_id = $2`,
					dispatchID, hdrs.TenantID,
				).Scan(&maxPlanFence)

				effectiveMinFence := siteFenceEpoch
				if vehHospFence > effectiveMinFence {
					effectiveMinFence = vehHospFence
				}
				if maxPlanFence > effectiveMinFence {
					effectiveMinFence = maxPlanFence
				}
				if req.FenceEpoch < effectiveMinFence {
					return 0, planResp{}, errStaleFence
				}
				if siteQuarantined || vehHospQuarantined {
					return 0, planResp{}, middleware.NewAppError(middleware.CodeResourceLocked, "Hospital pool quarantined after failover; census reconciliation required")
				}

				// If clinical annotation exists, verify vehicle class/equipment & destination preservation.
				var reqClass string
				var reqEq []string
				var destHospID string
				if latestAnnRev > 0 {
					err = tx.QueryRow(
						ctx,
						`SELECT fleet_class, equipment_required, destination_hospital_id::text
						   FROM ambulance_clinical_annotations
						  WHERE dispatch_id = $1 AND revision = $2`,
						dispatchID, latestAnnRev,
					).Scan(&reqClass, &reqEq, &destHospID)
					if err != nil {
						return 0, planResp{}, err
					}
					if err := vehicleSatisfiesAnnotation(vehClass, vehEq, reqClass, reqEq); err != nil {
						return 0, planResp{}, err
					}
				}

				// Load crew
				var crewOnDuty bool
				err = tx.QueryRow(
					ctx,
					`SELECT is_on_duty FROM hospital_fleet_crews WHERE id = $1 AND tenant_id = $2 FOR SHARE`,
					req.CrewID, hdrs.TenantID,
				).Scan(&crewOnDuty)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, planResp{}, middleware.NewAppError(middleware.CodeNotFound, "Fleet crew not found")
					}
					return 0, planResp{}, err
				}
				if !crewOnDuty {
					return 0, planResp{}, middleware.NewAppError(middleware.CodeResourceLocked, "Fleet crew is not on duty")
				}

				// T4B-06: Track pool transition when OWNED vehicles are exhausted and CONTRACTED partner pool is engaged.
				var poolTransitioned *string
				if vehPool == "CONTRACTED" {
					var availableOwned int
					_ = tx.QueryRow(
						ctx,
						`SELECT COUNT(*)
						   FROM hospital_fleet_vehicles v
						  WHERE v.hospital_id = $1 AND v.tenant_id = $2
						    AND v.source_pool = 'OWNED'
						    AND v.is_active = true
						    AND v.fleet_class <> 'MORTUARY'
						    AND NOT EXISTS (
						      SELECT 1 FROM hospital_fleet_plans p
						       WHERE p.vehicle_id = v.id AND p.state IN ('ASSIGNED','TAKEOVER_PENDING')
						    )`,
						vehHospitalID, hdrs.TenantID,
					).Scan(&availableOwned)
					if availableOwned == 0 {
						pt := "CONTRACTED"
						poolTransitioned = &pt
					}
				}

				var maxPlanVer int
				_ = tx.QueryRow(
					ctx,
					`SELECT COALESCE(MAX(plan_version), 0) FROM hospital_fleet_plans WHERE dispatch_id = $1`,
					dispatchID,
				).Scan(&maxPlanVer)
				if req.PlanVersion != maxPlanVer+1 {
					return 0, planResp{}, middleware.NewConflictError("Stale or non-sequential plan_version", &maxPlanVer)
				}

				// Check if an active ASSIGNED plan exists (controlled takeover REPLAN -> TAKEOVER_PENDING -> ASSIGNED).
				var priorPlanID, priorState string
				hasPriorActive := false
				err = tx.QueryRow(
					ctx,
					`SELECT id::text, state
					   FROM hospital_fleet_plans
					  WHERE dispatch_id = $1 AND state IN ('ASSIGNED','TAKEOVER_PENDING')
					  FOR UPDATE`,
					dispatchID,
				).Scan(&priorPlanID, &priorState)
				if err == nil {
					hasPriorActive = true
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return 0, planResp{}, err
				}

				newPlanID := uuid.NewString()
				controlledTakeover := false

				if hasPriorActive {
					// T4B-07: Controlled takeover requires verified takeover_ack_ref while incumbent BLS plan remains active.
					if req.TakeoverAckRef == nil || len(strings.TrimSpace(*req.TakeoverAckRef)) < 4 {
						return 0, planResp{}, middleware.NewAppError(middleware.CodeDomainRuleViolation, "Controlled takeover requires takeover_ack_ref; incumbent plan preserved")
					}
					controlledTakeover = true

					// Step 1: Temporarily transition prior plan to REPLAN so uq_active_plan_dispatch frees for TAKEOVER_PENDING.
					_, err = tx.Exec(
						ctx,
						`UPDATE hospital_fleet_plans SET state = 'REPLAN', version = version + 1 WHERE id = $1`,
						priorPlanID,
					)
					if err != nil {
						return 0, planResp{}, err
					}

					// Step 2: Insert candidate with TAKEOVER_PENDING + takeover_ack_ref (acquires vehicle & crew unique indexes).
					_, err = tx.Exec(
						ctx,
						`INSERT INTO hospital_fleet_plans
						  (id, tenant_id, region_code, dispatch_id, plan_version, hospital_id, vehicle_id, crew_id,
						   annotation_revision, source_pool, state, fence_epoch, takeover_ack_ref, crew_ack_due_at)
						 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'TAKEOVER_PENDING', $11, $12, now() + INTERVAL '60 seconds')`,
						newPlanID, hdrs.TenantID, h.cfg.DataRegion, dispatchID, req.PlanVersion, req.ReceivingSiteID,
						req.VehicleID, req.CrewID, req.AnnotationRevision, vehPool, req.FenceEpoch, *req.TakeoverAckRef,
					)
					if err != nil {
						if isUniqueViolation(err) {
							return 0, planResp{}, middleware.NewAppError(middleware.CodeResourceLocked, "Candidate vehicle or crew already locked by active dispatch")
						}
						return 0, planResp{}, err
					}

					// Step 3: Atomically mark prior plan SUPERSEDED and new plan ASSIGNED.
					_, err = tx.Exec(
						ctx,
						`UPDATE hospital_fleet_plans SET state = 'SUPERSEDED', version = version + 1 WHERE id = $1`,
						priorPlanID,
					)
					if err != nil {
						return 0, planResp{}, err
					}
					_, err = tx.Exec(
						ctx,
						`UPDATE hospital_fleet_plans SET state = 'ASSIGNED', version = version + 1 WHERE id = $1`,
						newPlanID,
					)
					if err != nil {
						return 0, planResp{}, err
					}
				} else {
					_, err = tx.Exec(
						ctx,
						`INSERT INTO hospital_fleet_plans
						  (id, tenant_id, region_code, dispatch_id, plan_version, hospital_id, vehicle_id, crew_id,
						   annotation_revision, source_pool, state, fence_epoch, takeover_ack_ref, crew_ack_due_at)
						 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ASSIGNED', $11, $12, now() + INTERVAL '60 seconds')`,
						newPlanID, hdrs.TenantID, h.cfg.DataRegion, dispatchID, req.PlanVersion, req.ReceivingSiteID,
						req.VehicleID, req.CrewID, req.AnnotationRevision, vehPool, req.FenceEpoch, req.TakeoverAckRef,
					)
					if err != nil {
						if isUniqueViolation(err) {
							return 0, planResp{}, middleware.NewAppError(middleware.CodeResourceLocked, "Vehicle, crew, or dispatch already locked in active plan")
						}
						return 0, planResp{}, err
					}
				}

				_, err = tx.Exec(
					ctx,
					`UPDATE annotated_ambulance_dispatches
					    SET active_plan_id = $2,
					        state = 'ASSIGNED',
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $3`,
					dispatchID, newPlanID, hdrs.TenantID,
				)
				if err != nil {
					return 0, planResp{}, err
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, dispatchID, "hospital.dispatch.planned.v1", int64(req.PlanVersion), newPlanID, hdrs.CorrelationID); err != nil {
					return 0, planResp{}, err
				}

				return http.StatusCreated, planResp{
					PlanID:             newPlanID,
					DispatchID:         dispatchID,
					PlanVersion:        req.PlanVersion,
					AnnotationRevision: req.AnnotationRevision,
					VehicleID:          req.VehicleID,
					CrewID:             req.CrewID,
					ReceivingSiteID:    req.ReceivingSiteID,
					SourcePool:         vehPool,
					PoolTransitioned:   poolTransitioned,
					State:              "ASSIGNED",
					FenceEpoch:         req.FenceEpoch,
					ControlledTakeover: controlledTakeover,
				}, nil
			},
		)
	})
	if err != nil {
		if errors.Is(err, errStaleFence) {
			_, _ = db.WithSystemTx(r.Context(), h.pool, func(sCtx context.Context, sTx pgx.Tx) (struct{}, error) {
				_, _ = sTx.Exec(
					sCtx,
					`UPDATE provider_facilities
					    SET readiness_flags = jsonb_set(readiness_flags, '{pool_quarantined}', 'true'::jsonb)
					  WHERE id = $1 AND tenant_id = $2`,
					req.ReceivingSiteID, hdrs.TenantID,
				)
				_ = events.RecordICTAudit(sCtx, sTx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "STALE_DISPATCH_FENCE_QUARANTINE", "DENY", dispatchID)
				return struct{}{}, nil
			})
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewConflictError("Stale fence_epoch rejected and pool quarantined", nil))
			return
		}
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	h.wsHub.BroadcastEvent("ambulance_dispatch:"+dispatchID, hdrs.TenantID, "hospital.dispatch.planned.v1", body.PlanID, map[string]any{
		"plan_version": body.PlanVersion,
		"source_pool":  body.SourcePool,
	})
	middleware.WriteJSON(w, status, body)
}

// GetFieldEmergencyCard explicitly denies DRIVER access to emergency cards (T4B-14).
func (h *Handler) GetFieldEmergencyCard(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	corrID, _ := middleware.ParseCorrelationAndTenant(r, claims.TenantID)
	if claims.Role != "FIELD_PARTNER" || claims.SubRole == "DRIVER" {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeForbidden, "DRIVER role restricted to route-only assignment; clinical/emergency card forbidden"))
		return
	}
	h.GetFieldAssignment(w, r)
}

// GetFieldAssignment enforces strict DRIVER route-only vs active PARAMEDIC scoped clinical isolation (T4B-14).
func (h *Handler) GetFieldAssignment(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	corrID, tenantID := middleware.ParseCorrelationAndTenant(r, claims.TenantID)
	if claims.TenantID != tenantID {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}
	if claims.Role != "FIELD_PARTNER" || (claims.SubRole != "DRIVER" && claims.SubRole != "PARAMEDIC") {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeForbidden, "Active DRIVER or PARAMEDIC role required"))
		return
	}
	if claims.SubRole == "DRIVER" && (r.URL.Query().Get("include") == "card" || r.URL.Query().Get("include") == "clinical") {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeForbidden, "DRIVER role cannot read emergency card or clinical notes"))
		return
	}

	dispatchFilter := strings.TrimSpace(r.URL.Query().Get("dispatch_id"))
	if dispatchFilter != "" {
		if _, err := uuid.Parse(dispatchFilter); err != nil {
			middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeValidationError, "Invalid dispatch_id"))
			return
		}
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, tenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var planID, dispatchID, sosCaseID, receivingSiteID, hospitalName, callSign, driverID string
		var paramedicID, patientMemberID, pickupLandmark *string
		var planVersion, latestAnnRev int

		query := `
			SELECT p.id::text, p.dispatch_id::text, d.sos_case_id::text, p.plan_version,
			       p.hospital_id::text, pf.name, v.call_sign,
			       c.driver_user_id::text, c.paramedic_user_id::text,
			       d.latest_annotation_revision, sc.patient_member_id::text, sc.landmark
			  FROM hospital_fleet_plans p
			  JOIN annotated_ambulance_dispatches d ON d.id = p.dispatch_id
			  JOIN emergency_doctor_sos_cases sc ON sc.id = d.sos_case_id
			  JOIN hospital_fleet_crews c ON c.id = p.crew_id
			  JOIN hospital_fleet_vehicles v ON v.id = p.vehicle_id
			  JOIN provider_facilities pf ON pf.id = p.hospital_id
			 WHERE p.tenant_id = $1
			   AND p.state = 'ASSIGNED'
			   AND d.state <> 'CLOSED'`
		args := []any{tenantID}
		if dispatchFilter != "" {
			query += " AND p.dispatch_id = $2 LIMIT 1"
			args = append(args, dispatchFilter)
		} else if claims.SubRole == "DRIVER" {
			query += " AND c.driver_user_id = $2 ORDER BY p.created_at DESC LIMIT 1"
			args = append(args, claims.Sub)
		} else {
			query += " AND c.paramedic_user_id = $2 ORDER BY p.created_at DESC LIMIT 1"
			args = append(args, claims.Sub)
		}

		err := tx.QueryRow(ctx, query, args...).Scan(
			&planID, &dispatchID, &sosCaseID, &planVersion,
			&receivingSiteID, &hospitalName, &callSign,
			&driverID, &paramedicID,
			&latestAnnRev, &patientMemberID, &pickupLandmark,
		)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeForbidden, "No active assignment found for this field crew actor")
			}
			return nil, err
		}

		if claims.SubRole == "DRIVER" {
			if driverID != claims.Sub {
				return nil, middleware.NewAppError(middleware.CodeForbidden, "Not assigned as active driver on this dispatch")
			}
			_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, nil, nil, "FIELD_ROUTE", dispatchID, "READ", "ALLOW", corrID)
			return map[string]any{
				"dispatch_id":        dispatchID,
				"plan_id":            planID,
				"plan_version":       planVersion,
				"call_sign":          callSign,
				"receiving_site_id":  receivingSiteID,
				"receiving_hospital": hospitalName,
				"pickup_landmark":    pickupLandmark,
				"route_only":         true,
			}, nil
		}

		// PARAMEDIC: must match ACTIVE plan's paramedic_user_id; superseded old paramedic gets 403 (T4B-14).
		if paramedicID == nil || *paramedicID != claims.Sub {
			_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, nil, nil, "FIELD_ASSIGNMENT", dispatchID, "READ", "DENY", corrID)
			return nil, middleware.NewAppError(middleware.CodeForbidden, "Replaced or unassigned paramedic access revoked")
		}

		var latestAnnotation map[string]any
		if latestAnnRev > 0 {
			var fleetClass, acuityCode, unitCode, sigRef string
			var equip []string
			var notesCipher []byte
			var signedAt time.Time
			err := tx.QueryRow(
				ctx,
				`SELECT fleet_class, equipment_required, acuity_code, notes_ciphertext, unit_code, signed_at, ml_dsa_signature_ref
				   FROM ambulance_clinical_annotations
				  WHERE dispatch_id = $1 AND revision = $2`,
				dispatchID, latestAnnRev,
			).Scan(&fleetClass, &equip, &acuityCode, &notesCipher, &unitCode, &signedAt, &sigRef)
			if err == nil {
				notesPlain, decErr := h.pqc.DecryptPayload(ctx, notesCipher, "annotation:"+dispatchID)
				notesStr := ""
				if decErr == nil {
					notesStr = string(notesPlain)
				}
				latestAnnotation = map[string]any{
					"revision":         latestAnnRev,
					"fleet_class":      fleetClass,
					"equipment":        equip,
					"acuity":           acuityCode,
					"notes":            notesStr,
					"unit_code":        unitCode,
					"signed_at":        signedAt,
					"ml_dsa_signature": sigRef,
				}
			}
		}

		var emergencyCard map[string]any
		if patientMemberID != nil {
			var bg *string
			var allergies, meds, implants []string
			if err := tx.QueryRow(
				ctx,
				`SELECT blood_group, severe_allergies, high_alert_meds, implants
				   FROM emergency_qr_cards
				  WHERE member_id = $1 AND revoked_at IS NULL`,
				*patientMemberID,
			).Scan(&bg, &allergies, &meds, &implants); err == nil {
				emergencyCard = map[string]any{
					"member_id":        *patientMemberID,
					"blood_group":      bg,
					"severe_allergies": allergies,
					"high_alert_meds":  meds,
					"implants":         implants,
				}
			}
		}

		_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, patientMemberID, nil, "FIELD_ASSIGNMENT", dispatchID, "READ", "ALLOW", corrID)
		return map[string]any{
			"dispatch_id":        dispatchID,
			"plan_id":            planID,
			"plan_version":       planVersion,
			"call_sign":          callSign,
			"receiving_site_id":  receivingSiteID,
			"receiving_hospital": hospitalName,
			"route_only":         false,
			"latest_annotation":  latestAnnotation,
			"emergency_card":     emergencyCard,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

// AckFieldAssignment lets the active assigned crew acknowledge the dispatch plan.
func (h *Handler) AckFieldAssignment(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "FIELD_PARTNER" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "FIELD_PARTNER role required"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req struct {
		DispatchID string `json:"dispatch_id"`
	}
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.DispatchID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Invalid dispatch_id"))
		return
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var planID string
		var ackAt time.Time
		err := tx.QueryRow(
			ctx,
			`UPDATE hospital_fleet_plans p
			    SET crew_ack_at = COALESCE(p.crew_ack_at, now()),
			        version = p.version + 1
			   FROM hospital_fleet_crews c
			  WHERE p.crew_id = c.id
			    AND p.dispatch_id = $1
			    AND p.tenant_id = $2
			    AND p.state = 'ASSIGNED'
			    AND (c.driver_user_id = $3 OR c.paramedic_user_id = $3)
			  RETURNING p.id::text, p.crew_ack_at`,
			req.DispatchID, hdrs.TenantID, claims.Sub,
		).Scan(&planID, &ackAt)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeForbidden, "No active plan for field actor")
			}
			return nil, err
		}
		_, _ = tx.Exec(
			ctx,
			`UPDATE annotated_ambulance_dispatches SET state = 'EN_ROUTE', version = version + 1 WHERE id = $1 AND state = 'ASSIGNED'`,
			req.DispatchID,
		)
		return map[string]any{"dispatch_id": req.DispatchID, "plan_id": planID, "crew_ack_at": ackAt, "state": "EN_ROUTE"}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

func isUniqueViolation(err error) bool {
	var pgErr *pgconn.PgError
	return errors.As(err, &pgErr) && pgErr.Code == "23505"
}
