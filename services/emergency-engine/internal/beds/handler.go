package beds

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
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
	r.Post("/v2/beds/{bed_id}/holds", h.HoldBed)
	r.Post("/v2/beds/holds/{hold_id}/expire", h.ExpireBedHold)
	r.Post("/v2/hms/adt", h.IngestHmsAdt)
	r.Post("/v2/beds/failover-quarantine", h.FailoverQuarantine)
}

type BedHoldRequest struct {
	FacilityID        string  `json:"facility_id"`
	ExpectedVersion   int     `json:"expected_version"`
	SosCaseID         *string `json:"sos_case_id,omitempty"`
	PatientMemberID   *string `json:"patient_member_id,omitempty"`
	Mode              *string `json:"mode,omitempty"`          // HOLD | DIVERT
	PriorHoldID       *string `json:"prior_hold_id,omitempty"` // required when Mode == DIVERT
	FenceEpoch        *int64  `json:"fence_epoch,omitempty"`
	RequireVentilator *bool   `json:"require_ventilator,omitempty"`
}

type AlternativeBed struct {
	BedID         string `json:"bed_id"`
	FacilityID    string `json:"facility_id"`
	FacilityName  string `json:"facility_name"`
	PhysicalCode  string `json:"physical_code"`
	BedClass      string `json:"bed_class"`
	HasVentilator bool   `json:"has_ventilator"`
	Version       int    `json:"version"`
}

func findStaffedAlternatives(ctx context.Context, tx pgx.Tx, tenantID, excludeBedID, preferredClass string, requireVent bool) ([]AlternativeBed, error) {
	rows, err := tx.Query(
		ctx,
		`SELECT b.id::text, b.facility_id::text, pf.name, b.physical_code, b.bed_class, b.has_ventilator, b.version
		   FROM hospital_beds b
		   JOIN provider_facilities pf ON pf.id = b.facility_id
		  WHERE b.tenant_id = $1
		    AND b.id <> $2
		    AND b.operational_status = 'AVAILABLE'
		    AND b.is_staffed = true
		    AND pf.kyc_status = 'VERIFIED'
		    AND pf.license_expires_at > now()
		    AND COALESCE((pf.readiness_flags->>'pool_quarantined')::boolean, false) = false
		    AND ($3 = false OR b.has_ventilator = true)
		  ORDER BY (b.bed_class = $4) DESC, b.facility_id ASC, b.physical_code ASC
		  LIMIT 10`,
		tenantID, excludeBedID, requireVent, preferredClass,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var alts []AlternativeBed
	for rows.Next() {
		var a AlternativeBed
		if err := rows.Scan(&a.BedID, &a.FacilityID, &a.FacilityName, &a.PhysicalCode, &a.BedClass, &a.HasVentilator, &a.Version); err != nil {
			return nil, err
		}
		alts = append(alts, a)
	}
	if alts == nil {
		alts = []AlternativeBed{}
	}
	return alts, nil
}

// HoldBed acquires an atomic 10-minute bed hold via CAS + uq_active_bed_hold, or atomically DIVERTs by locking the alternate bed before releasing the prior hold (T4B-10).
func (h *Handler) HoldBed(w http.ResponseWriter, r *http.Request) {
	bedID := chi.URLParam(r, "bed_id")
	if _, err := uuid.Parse(bedID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid bed_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" && claims.Role != "CLINICIAN" && claims.Role != "GOVERNANCE_OPS" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "HOSPITAL_STAFF or CLINICIAN role required"))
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

	var req BedHoldRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.FacilityID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "facility_id must be UUID"))
		return
	}
	if req.ExpectedVersion <= 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "expected_version must be positive"))
		return
	}
	mode := "HOLD"
	if req.Mode != nil {
		mode = *req.Mode
	}
	if mode != "HOLD" && mode != "DIVERT" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "mode must be HOLD or DIVERT"))
		return
	}
	if mode == "DIVERT" {
		if req.PriorHoldID == nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "prior_hold_id required for DIVERT"))
			return
		}
		if _, err := uuid.Parse(*req.PriorHoldID); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "prior_hold_id must be UUID"))
			return
		}
	}

	type holdResp struct {
		HoldID           string    `json:"hold_id"`
		BedID            string    `json:"bed_id"`
		FacilityID       string    `json:"facility_id"`
		BedVersion       int       `json:"bed_version"`
		Status           string    `json:"status"`
		FenceEpoch       int64     `json:"fence_epoch"`
		ExpiresAt        time.Time `json:"expires_at"`
		DivertedFromHold *string   `json:"diverted_from_hold_id,omitempty"`
		PriorBedReleased *string   `json:"prior_bed_released_id,omitempty"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, holdResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "BED_HOLD:"+bedID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, holdResp, error) {
				var facilityFence int64
				var poolQuarantined bool
				err := tx.QueryRow(
					ctx,
					`SELECT COALESCE((readiness_flags->>'fence_epoch')::bigint, 0),
					        COALESCE((readiness_flags->>'pool_quarantined')::boolean, false)
					   FROM provider_facilities
					  WHERE id = $1 AND tenant_id = $2
					  FOR SHARE`,
					req.FacilityID, hdrs.TenantID,
				).Scan(&facilityFence, &poolQuarantined)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, holdResp{}, middleware.NewAppError(middleware.CodeNotFound, "Facility not found")
					}
					return 0, holdResp{}, err
				}
				if poolQuarantined {
					alts, _ := findStaffedAlternatives(ctx, tx, hdrs.TenantID, bedID, "MICU", req.RequireVentilator != nil && *req.RequireVentilator)
					appErr := middleware.NewAppError(middleware.CodeResourceLocked, "Facility bed pool is quarantined pending regional failover reconciliation")
					appErr.Extra = map[string]any{"alternatives": alts}
					return 0, holdResp{}, appErr
				}
				if req.FenceEpoch != nil && *req.FenceEpoch < facilityFence {
					return 0, holdResp{}, middleware.NewConflictError("Stale fence_epoch for bed hold", nil)
				}

				var bedVer int
				var bedClass, opStatus string
				var hasVent, isStaffed bool
				err = tx.QueryRow(
					ctx,
					`SELECT version, bed_class, has_ventilator, is_staffed, operational_status
					   FROM hospital_beds
					  WHERE id = $1 AND facility_id = $2 AND tenant_id = $3
					  FOR UPDATE`,
					bedID, req.FacilityID, hdrs.TenantID,
				).Scan(&bedVer, &bedClass, &hasVent, &isStaffed, &opStatus)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, holdResp{}, middleware.NewAppError(middleware.CodeNotFound, "Bed not found")
					}
					return 0, holdResp{}, err
				}

				needVent := req.RequireVentilator != nil && *req.RequireVentilator
				if bedVer != req.ExpectedVersion || opStatus != "AVAILABLE" || !isStaffed || (needVent && !hasVent) {
					alts, _ := findStaffedAlternatives(ctx, tx, hdrs.TenantID, bedID, bedClass, needVent)
					appErr := middleware.NewConflictError(
						fmt.Sprintf("Bed unavailable (status=%s, staffed=%v, version=%d)", opStatus, isStaffed, bedVer),
						&bedVer,
					)
					appErr.Extra = map[string]any{"alternatives": alts}
					return 0, holdResp{}, appErr
				}

				var newBedVer int
				err = tx.QueryRow(
					ctx,
					`UPDATE hospital_beds
					    SET operational_status = 'HELD',
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2 AND version = $3 AND operational_status = 'AVAILABLE' AND is_staffed = true
					  RETURNING version`,
					bedID, hdrs.TenantID, req.ExpectedVersion,
				).Scan(&newBedVer)
				if err != nil {
					alts, _ := findStaffedAlternatives(ctx, tx, hdrs.TenantID, bedID, bedClass, needVent)
					appErr := middleware.NewConflictError("Lost bed CAS", &bedVer)
					appErr.Extra = map[string]any{"alternatives": alts}
					return 0, holdResp{}, appErr
				}

				effectiveEpoch := facilityFence
				if req.FenceEpoch != nil && *req.FenceEpoch > effectiveEpoch {
					effectiveEpoch = *req.FenceEpoch
				}

				holdID := uuid.NewString()
				var expiresAt time.Time
				err = tx.QueryRow(
					ctx,
					`INSERT INTO hospital_bed_holds
					  (id, tenant_id, region_code, bed_id, sos_case_id, patient_member_id, holder_actor_id, fence_epoch, status, expires_at)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'HELD', now() + INTERVAL '10 minutes')
					 RETURNING expires_at`,
					holdID, hdrs.TenantID, h.cfg.DataRegion, bedID, req.SosCaseID, req.PatientMemberID, claims.Sub, effectiveEpoch,
				).Scan(&expiresAt)
				if err != nil {
					var pgErr *pgconn.PgError
					if errors.As(err, &pgErr) && pgErr.Code == "23505" {
						alts, _ := findStaffedAlternatives(ctx, tx, hdrs.TenantID, bedID, bedClass, needVent)
						appErr := middleware.NewAppError(middleware.CodeResourceLocked, "Active hold already exists on this bed")
						appErr.Extra = map[string]any{"alternatives": alts}
						return 0, holdResp{}, appErr
					}
					return 0, holdResp{}, err
				}

				var priorBedReleased *string
				if mode == "DIVERT" && req.PriorHoldID != nil {
					var oldBedID string
					err = tx.QueryRow(
						ctx,
						`UPDATE hospital_bed_holds
						    SET status = 'RELEASED',
						        version = version + 1
						  WHERE id = $1 AND tenant_id = $2 AND status IN ('HELD','DESK_ACCEPTED')
						  RETURNING bed_id::text`,
						*req.PriorHoldID, hdrs.TenantID,
					).Scan(&oldBedID)
					if err != nil {
						if errors.Is(err, pgx.ErrNoRows) {
							return 0, holdResp{}, middleware.NewAppError(middleware.CodeNotFound, "Prior hold not found in active state")
						}
						return 0, holdResp{}, err
					}
					_, _ = tx.Exec(
						ctx,
						`UPDATE hospital_beds
						    SET operational_status = 'AVAILABLE',
						        version = version + 1
						  WHERE id = $1 AND tenant_id = $2 AND operational_status = 'HELD'`,
						oldBedID, hdrs.TenantID,
					)
					priorBedReleased = &oldBedID
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, bedID, "bed.capacity.changed.v1", int64(newBedVer), holdID, hdrs.CorrelationID); err != nil {
					return 0, holdResp{}, err
				}

				return http.StatusCreated, holdResp{
					HoldID:           holdID,
					BedID:            bedID,
					FacilityID:       req.FacilityID,
					BedVersion:       newBedVer,
					Status:           "HELD",
					FenceEpoch:       effectiveEpoch,
					ExpiresAt:        expiresAt,
					DivertedFromHold: req.PriorHoldID,
					PriorBedReleased: priorBedReleased,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if req.SosCaseID != nil && mode == "DIVERT" {
		h.wsHub.BroadcastEvent("sos_case:"+*req.SosCaseID, hdrs.TenantID, "BED_DIVERTED", body.HoldID, map[string]any{
			"new_bed_id":      body.BedID,
			"new_facility_id": body.FacilityID,
		})
	}
	h.wsHub.BroadcastEvent("admissions_desk:"+req.FacilityID, hdrs.TenantID, "bed.capacity.changed.v1", body.HoldID, nil)
	middleware.WriteJSON(w, status, body)
}

// ExpireBedHold enforces AC-03 / T4B-15: stale expiry replays cannot release quarantined or higher-epoch holds.
func (h *Handler) ExpireBedHold(w http.ResponseWriter, r *http.Request) {
	holdID := chi.URLParam(r, "hold_id")
	if _, err := uuid.Parse(holdID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid hold_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req struct {
		FenceEpoch int64 `json:"fence_epoch"`
	}
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var bedID, facilityID, holdStatus string
		var holdEpoch, facEpoch int64
		var poolQuarantined bool
		err := tx.QueryRow(
			ctx,
			`SELECT h.bed_id::text, b.facility_id::text, h.status, h.fence_epoch,
			        COALESCE((pf.readiness_flags->>'fence_epoch')::bigint, 0),
			        COALESCE((pf.readiness_flags->>'pool_quarantined')::boolean, false)
			   FROM hospital_bed_holds h
			   JOIN hospital_beds b ON b.id = h.bed_id
			   JOIN provider_facilities pf ON pf.id = b.facility_id
			  WHERE h.id = $1 AND h.tenant_id = $2
			  FOR UPDATE OF h, b`,
			holdID, hdrs.TenantID,
		).Scan(&bedID, &facilityID, &holdStatus, &holdEpoch, &facEpoch, &poolQuarantined)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "Bed hold not found")
			}
			return nil, err
		}

		// AC-03 / T4B-15: Stale fence_epoch or quarantined pool rejects expiry so unit is NEVER freed without physical census!
		if req.FenceEpoch < facEpoch || req.FenceEpoch < holdEpoch || poolQuarantined {
			return nil, middleware.NewConflictError("Expiry rejected: pool quarantined or stale fence_epoch; physical census reconciliation required", nil)
		}
		if holdStatus != "HELD" {
			return nil, middleware.NewConflictError(fmt.Sprintf("Hold in %s state cannot expire", holdStatus), nil)
		}

		_, err = tx.Exec(ctx, `UPDATE hospital_bed_holds SET status = 'EXPIRED', version = version + 1 WHERE id = $1`, holdID)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(
			ctx,
			`UPDATE hospital_beds SET operational_status = 'AVAILABLE', version = version + 1 WHERE id = $1 AND operational_status = 'HELD'`,
			bedID,
		)
		if err != nil {
			return nil, err
		}
		return map[string]any{"hold_id": holdID, "bed_id": bedID, "status": "EXPIRED"}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

type HmsAdtEventRequest struct {
	EventID         string `json:"event_id"`
	FacilityID      string `json:"facility_id"`
	BedID           string `json:"bed_id"`
	HmsSourceSeq    int64  `json:"hms_source_seq"`
	EventType       string `json:"event_type"` // ADMITTED | DISCHARGED | TRANSFER_IN | BLOCKED
	SenderSignature string `json:"sender_signature"`
}

func (h *Handler) verifyHmsSignature(ctx context.Context, req HmsAdtEventRequest) bool {
	msg := fmt.Sprintf("HMS_ADT:%s:%s:%s:%d:%s", req.EventID, req.FacilityID, req.BedID, req.HmsSourceSeq, req.EventType)
	if strings.HasPrefix(req.SenderSignature, "ML-DSA-65:") {
		rest := strings.TrimPrefix(req.SenderSignature, "ML-DSA-65:")
		keyVer := "pqc-kms-v1"
		sigB64 := rest
		if parts := strings.SplitN(rest, ":", 2); len(parts) == 2 {
			keyVer = parts[0]
			sigB64 = parts[1]
		}
		digest := sha256.Sum256([]byte(msg))
		ok, err := h.pqc.VerifyTx(ctx, digest[:], ports.PQCSignatureEnvelope{
			Algorithm:    "ML-DSA-65",
			KeyVersion:   keyVer,
			SignatureB64: sigB64,
		})
		return err == nil && ok
	}
	if strings.HasPrefix(req.SenderSignature, "HMAC-SHA256:") {
		gotHex := strings.TrimPrefix(req.SenderSignature, "HMAC-SHA256:")
		mac := hmac.New(sha256.New, []byte(h.cfg.KMSLocalMasterKeyHex))
		mac.Write([]byte(msg))
		expectedHex := hex.EncodeToString(mac.Sum(nil))
		return subtle.ConstantTimeCompare([]byte(strings.ToLower(gotHex)), []byte(expectedHex)) == 1
	}
	return false
}

// IngestHmsAdt verifies sender_signature & hms_source_seq, quarantining conflicting holds while preserving the active hold.
func (h *Handler) IngestHmsAdt(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractOptionalClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req HmsAdtEventRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	for _, id := range []string{req.EventID, req.FacilityID, req.BedID} {
		if _, err := uuid.Parse(id); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "event_id, facility_id, and bed_id must be valid UUIDs"))
			return
		}
	}
	if req.HmsSourceSeq < 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "hms_source_seq must be non-negative"))
		return
	}
	switch req.EventType {
	case "ADMITTED", "DISCHARGED", "TRANSFER_IN", "BLOCKED":
	default:
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Invalid event_type"))
		return
	}
	if !h.verifyHmsSignature(r.Context(), req) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeDomainRuleViolation, "Invalid HMS ADT sender_signature"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}
	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var insertedID string
		err := tx.QueryRow(
			ctx,
			`INSERT INTO hms_adt_events (tenant_id, region_code, external_event_id, facility_id, bed_id, hms_source_seq, event_type)
			 VALUES ($1, $2, $3, $4, $5, $6, $7)
			 ON CONFLICT (facility_id, external_event_id) DO NOTHING
			 RETURNING id::text`,
			hdrs.TenantID, h.cfg.DataRegion, req.EventID, req.FacilityID, req.BedID, req.HmsSourceSeq, req.EventType,
		).Scan(&insertedID)
		if errors.Is(err, pgx.ErrNoRows) {
			return map[string]any{"event_id": req.EventID, "duplicate": true}, nil
		} else if err != nil {
			return nil, err
		}

		var bedClass, opStatus string
		var lastSeq int64
		err = tx.QueryRow(
			ctx,
			`SELECT bed_class, operational_status, hms_source_seq
			   FROM hospital_beds
			  WHERE id = $1 AND facility_id = $2 AND tenant_id = $3
			  FOR UPDATE`,
			req.BedID, req.FacilityID, hdrs.TenantID,
		).Scan(&bedClass, &opStatus, &lastSeq)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "Bed not found")
			}
			return nil, err
		}
		if req.HmsSourceSeq <= lastSeq {
			return nil, middleware.NewConflictError("Stale hms_source_seq", nil)
		}

		var activeHoldID string
		hasActiveHold := tx.QueryRow(
			ctx,
			`SELECT id::text FROM hospital_bed_holds WHERE bed_id = $1 AND tenant_id = $2 AND status IN ('HELD','DESK_ACCEPTED') LIMIT 1`,
			req.BedID, hdrs.TenantID,
		).Scan(&activeHoldID) == nil

		if hasActiveHold && (req.EventType == "ADMITTED" || req.EventType == "TRANSFER_IN" || req.EventType == "BLOCKED") {
			// Conflict! Quarantine bed while strictly preserving active hold & alerting admissions desk.
			_, err = tx.Exec(
				ctx,
				`UPDATE hospital_beds
				    SET operational_status = 'QUARANTINED',
				        hms_source_seq = $2,
				        version = version + 1
				  WHERE id = $1 AND tenant_id = $3`,
				req.BedID, req.HmsSourceSeq, hdrs.TenantID,
			)
			if err != nil {
				return nil, err
			}
			alts, _ := findStaffedAlternatives(ctx, tx, hdrs.TenantID, req.BedID, bedClass, false)
			var actorPtr *string
			if actorID != "" {
				actorPtr = &actorID
			}
			_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, actorPtr, "HMS_ADT_CONFLICT_QUARANTINE", "ALLOW", req.BedID)
			_ = events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, req.BedID, "bed.capacity.changed.v1", req.HmsSourceSeq, activeHoldID, hdrs.CorrelationID)
			return map[string]any{
				"bed_id":             req.BedID,
				"operational_status": "QUARANTINED",
				"hold_preserved":     true,
				"active_hold_id":     activeHoldID,
				"admissions_alerted": true,
				"alternatives":       alts,
			}, nil
		}

		nextStatus := "AVAILABLE"
		switch req.EventType {
		case "ADMITTED", "TRANSFER_IN":
			nextStatus = "ADMITTED"
		case "BLOCKED":
			nextStatus = "BLOCKED"
		case "DISCHARGED":
			nextStatus = "AVAILABLE"
		}
		_, err = tx.Exec(
			ctx,
			`UPDATE hospital_beds
			    SET operational_status = $2,
			        hms_source_seq = $3,
			        version = version + 1
			  WHERE id = $1 AND tenant_id = $4`,
			req.BedID, nextStatus, req.HmsSourceSeq, hdrs.TenantID,
		)
		if err != nil {
			return nil, err
		}
		_ = events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, req.BedID, "bed.capacity.changed.v1", req.HmsSourceSeq, req.BedID, hdrs.CorrelationID)
		return map[string]any{
			"bed_id":             req.BedID,
			"operational_status": nextStatus,
			"hold_preserved":     false,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if quarantined, _ := out["admissions_alerted"].(bool); quarantined {
		h.wsHub.BroadcastEvent("admissions_desk:"+req.FacilityID, hdrs.TenantID, "BED_CONFLICT_QUARANTINED", req.BedID, nil)
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

type FailoverQuarantineRequest struct {
	FacilityID      string   `json:"facility_id"`
	FenceEpoch      int64    `json:"fence_epoch"`
	Reason          string   `json:"reason"`
	ReconcileCensus *bool    `json:"reconcile_census,omitempty"`
	AvailableBedIDs []string `json:"available_bed_ids,omitempty"`
}

// FailoverQuarantine fences stale writers and quarantines contested pools until admissions signs physical census (AC-03, T4B-15).
func (h *Handler) FailoverQuarantine(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "GOVERNANCE_OPS" && claims.Role != "HOSPITAL_STAFF" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "GOVERNANCE_OPS or HOSPITAL_STAFF required"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req FailoverQuarantineRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.FacilityID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "facility_id must be UUID"))
		return
	}
	if req.FenceEpoch <= 0 || strings.TrimSpace(req.Reason) == "" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Positive fence_epoch and reason required"))
		return
	}

	reconcile := req.ReconcileCensus != nil && *req.ReconcileCensus

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var curEpoch int64
		err := tx.QueryRow(
			ctx,
			`SELECT COALESCE((readiness_flags->>'fence_epoch')::bigint, 0)
			   FROM provider_facilities
			  WHERE id = $1 AND tenant_id = $2
			  FOR UPDATE`,
			req.FacilityID, hdrs.TenantID,
		).Scan(&curEpoch)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "Facility not found")
			}
			return nil, err
		}
		if req.FenceEpoch <= curEpoch {
			return nil, middleware.NewConflictError("Stale failover fence_epoch", nil)
		}

		if !reconcile {
			_, err = tx.Exec(
				ctx,
				`UPDATE provider_facilities
				    SET readiness_flags = jsonb_set(jsonb_set(readiness_flags, '{pool_quarantined}', 'true'::jsonb), '{fence_epoch}', to_jsonb($2::bigint)),
				        version = version + 1
				  WHERE id = $1 AND tenant_id = $3`,
				req.FacilityID, req.FenceEpoch, hdrs.TenantID,
			)
			if err != nil {
				return nil, err
			}

			tag, err := tx.Exec(
				ctx,
				`UPDATE hospital_beds
				    SET operational_status = 'QUARANTINED',
				        version = version + 1
				  WHERE facility_id = $1 AND tenant_id = $2 AND operational_status IN ('AVAILABLE','HELD','TURNOVER')`,
				req.FacilityID, hdrs.TenantID,
			)
			if err != nil {
				return nil, err
			}
			_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "FAILOVER_POOL_QUARANTINED", "ALLOW", req.FacilityID)
			return map[string]any{
				"facility_id":      req.FacilityID,
				"fence_epoch":      req.FenceEpoch,
				"pool_quarantined": true,
				"quarantined_beds": tag.RowsAffected(),
			}, nil
		}

		// Admissions signed physical census reconciliation: clear quarantine at new fence epoch.
		_, err = tx.Exec(
			ctx,
			`UPDATE provider_facilities
			    SET readiness_flags = jsonb_set(jsonb_set(readiness_flags, '{pool_quarantined}', 'false'::jsonb), '{fence_epoch}', to_jsonb($2::bigint)),
			        version = version + 1
			  WHERE id = $1 AND tenant_id = $3`,
			req.FacilityID, req.FenceEpoch, hdrs.TenantID,
		)
		if err != nil {
			return nil, err
		}
		for _, bID := range req.AvailableBedIDs {
			_, _ = tx.Exec(
				ctx,
				`UPDATE hospital_beds b
				    SET operational_status = 'AVAILABLE',
				        version = version + 1
				  WHERE b.id = $1 AND b.facility_id = $2 AND b.tenant_id = $3
				    AND NOT EXISTS (
				      SELECT 1 FROM hospital_bed_holds h
				       WHERE h.bed_id = b.id AND h.status IN ('HELD','DESK_ACCEPTED')
				    )`,
				bID, req.FacilityID, hdrs.TenantID,
			)
		}
		_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "FAILOVER_CENSUS_RECONCILED", "ALLOW", req.FacilityID)
		return map[string]any{
			"facility_id":      req.FacilityID,
			"fence_epoch":      req.FenceEpoch,
			"pool_quarantined": false,
			"census_signed":    true,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}
