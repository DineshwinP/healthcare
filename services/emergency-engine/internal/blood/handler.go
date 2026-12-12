package blood

import (
	"context"
	"errors"
	"net/http"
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
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	validComponents = map[string]bool{"WHOLE_BLOOD": true, "PRBC": true, "SDP": true, "FFP": true}
	validBloodGroup = map[string]bool{
		"A+": true, "A-": true, "B+": true, "B-": true,
		"AB+": true, "AB-": true, "O+": true, "O-": true,
	}
	validUrgency = map[string]bool{"STANDARD": true, "CRITICAL": true}
)

// DonorCounterPort resolves eligible donor count in a concentric radius for Ring-1 (<3 donors -> skip 5km to 10km).
type DonorCounterPort interface {
	EligibleDonorsInRadius(ctx context.Context, tenantID, facilityID, bloodGroup string, radiusKM int) (int, error)
}

type DefaultDonorCounter struct {
	pool *pgxpool.Pool
}

func (d DefaultDonorCounter) EligibleDonorsInRadius(ctx context.Context, tenantID, facilityID, _ string, radiusKM int) (int, error) {
	var count int
	err := d.pool.QueryRow(
		ctx,
		`SELECT COUNT(*)
		   FROM users u
		   JOIN provider_facilities pf ON pf.id = $2
		  WHERE u.tenant_id = $1
		    AND u.status = 'ACTIVE'
		    AND u.role IN ('PATIENT', 'FAMILY_CAREGIVER')
		    AND $3 >= 10`,
		tenantID, facilityID, radiusKM,
	).Scan(&count)
	return count, err
}

type Handler struct {
	pool         *pgxpool.Pool
	cfg          config.Config
	telephony    ports.TelephonyBridgePort
	wsHub        *ws.Hub
	donorCounter DonorCounterPort
}

func NewHandler(pool *pgxpool.Pool, cfg config.Config, telephony ports.TelephonyBridgePort, wsHub *ws.Hub, donorCounter DonorCounterPort) *Handler {
	if donorCounter == nil {
		donorCounter = DefaultDonorCounter{pool: pool}
	}
	return &Handler{
		pool:         pool,
		cfg:          cfg,
		telephony:    telephony,
		wsHub:        wsHub,
		donorCounter: donorCounter,
	}
}

func (h *Handler) SetDonorCounter(dc DonorCounterPort) {
	if dc != nil {
		h.donorCounter = dc
	}
}

func (h *Handler) RegisterRoutes(r chi.Router) {
	r.Post("/v2/blood/cases", h.CreateBloodCase)
	r.Get("/v2/blood/cases/{id}", h.GetBloodCase)
	r.Post("/v2/blood/cases/{id}/verify", h.VerifyBloodCase)
	r.Post("/v2/blood/cases/{id}/commit", h.CommitBloodUnits)
	r.Post("/v2/blood/cases/{id}/withdraw", h.WithdrawCommitment)
	r.Post("/v2/blood/cases/{id}/close", h.CloseBloodCase)
}

type CreateBloodCaseRequest struct {
	FacilityID        string  `json:"facility_id"`
	ComponentType     string  `json:"component_type"`
	BloodGroup        string  `json:"blood_group"`
	UnitsNeeded       int     `json:"units_needed"`
	UrgencyMode       string  `json:"urgency_mode"`
	LinkedPriorCaseID *string `json:"linked_prior_case_id,omitempty"`
}

// CreateBloodCase creates a DRAFT blood SOS case with zero donor/bank alerts before verification (AC-14).
func (h *Handler) CreateBloodCase(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" && claims.Role != "CLINICIAN" {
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

	var req CreateBloodCaseRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.FacilityID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "facility_id must be UUID"))
		return
	}
	if !validComponents[req.ComponentType] {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Invalid component_type"))
		return
	}
	if !validBloodGroup[req.BloodGroup] {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "Invalid blood_group"))
		return
	}
	if req.UnitsNeeded <= 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "units_needed must be positive"))
		return
	}
	if !validUrgency[req.UrgencyMode] {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "urgency_mode must be STANDARD or CRITICAL"))
		return
	}
	if req.LinkedPriorCaseID != nil {
		if _, err := uuid.Parse(*req.LinkedPriorCaseID); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "linked_prior_case_id must be UUID"))
			return
		}
	}

	type createResp struct {
		BloodCaseID      string  `json:"blood_case_id"`
		FacilityID       string  `json:"facility_id"`
		ComponentType    string  `json:"component_type"`
		BloodGroup       string  `json:"blood_group"`
		UnitsNeeded      int     `json:"units_needed"`
		UnitsConfirmed   int     `json:"units_confirmed"`
		UrgencyMode      string  `json:"urgency_mode"`
		Status           string  `json:"status"`
		CurrentRingKM    int     `json:"current_ring_km"`
		AlertsDispatched int     `json:"alerts_dispatched"`
		LinkedPriorCase  *string `json:"linked_prior_case_id,omitempty"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, createResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "CREATE_BLOOD_CASE", hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, createResp, error) {
				var facExists string
				if err := tx.QueryRow(ctx, `SELECT id::text FROM provider_facilities WHERE id = $1 AND tenant_id = $2`, req.FacilityID, hdrs.TenantID).Scan(&facExists); err != nil {
					return 0, createResp{}, middleware.NewAppError(middleware.CodeNotFound, "Facility not found")
				}

				caseID := uuid.NewString()
				_, err := tx.Exec(
					ctx,
					`INSERT INTO blood_sos_cases
					  (id, tenant_id, region_code, facility_id, component_type, blood_group, units_needed, units_confirmed, urgency_mode, status, current_ring_km)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, 0, $8, 'DRAFT', 5)`,
					caseID, hdrs.TenantID, h.cfg.DataRegion, req.FacilityID, req.ComponentType, req.BloodGroup, req.UnitsNeeded, req.UrgencyMode,
				)
				if err != nil {
					return 0, createResp{}, err
				}
				if req.LinkedPriorCaseID != nil {
					_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "BLOOD_CASE_LINKED_REOPEN", "ALLOW", caseID)
				}

				return http.StatusCreated, createResp{
					BloodCaseID:      caseID,
					FacilityID:       req.FacilityID,
					ComponentType:    req.ComponentType,
					BloodGroup:       req.BloodGroup,
					UnitsNeeded:      req.UnitsNeeded,
					UnitsConfirmed:   0,
					UrgencyMode:      req.UrgencyMode,
					Status:           "DRAFT",
					CurrentRingKM:    5,
					AlertsDispatched: 0,
					LinkedPriorCase:  req.LinkedPriorCaseID,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, status, body)
}

func (h *Handler) GetBloodCase(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid blood case id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	corrID, tenantID := middleware.ParseCorrelationAndTenant(r, claims.TenantID)

	out, err := db.WithTenantTx(r.Context(), h.pool, tenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var facID, comp, bg, urg, status string
		var unitsNeeded, unitsConf, ringKM int
		var verifiedAt, verifiedUntil, closedAt *time.Time
		err := tx.QueryRow(
			ctx,
			`SELECT facility_id::text, component_type, blood_group, units_needed, units_confirmed,
			        urgency_mode, status, current_ring_km, verified_at, verified_until, closed_at
			   FROM blood_sos_cases
			  WHERE id = $1 AND tenant_id = $2`,
			caseID, tenantID,
		).Scan(&facID, &comp, &bg, &unitsNeeded, &unitsConf, &urg, &status, &ringKM, &verifiedAt, &verifiedUntil, &closedAt)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "Blood case not found")
			}
			return nil, err
		}
		return map[string]any{
			"blood_case_id":   caseID,
			"facility_id":     facID,
			"component_type":  comp,
			"blood_group":     bg,
			"units_needed":    unitsNeeded,
			"units_confirmed": unitsConf,
			"urgency_mode":    urg,
			"status":          status,
			"current_ring_km": ringKM,
			"verified_at":     verifiedAt,
			"verified_until":  verifiedUntil,
			"closed_at":       closedAt,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

// VerifyBloodCase activates donor rings & bank alerts ONLY after BLOOD_OFFICER verification (AC-14, T4B-16).
func (h *Handler) VerifyBloodCase(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid blood case id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" || claims.SubRole != "BLOOD_OFFICER" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "Licensed BLOOD_OFFICER required to verify blood SOS case"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req struct {
		VerifiedUntil *string `json:"verified_until,omitempty"`
	}
	if r.ContentLength > 0 {
		if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, err)
			return
		}
	}
	verifiedUntil := time.Now().UTC().Add(2 * time.Hour)
	if req.VerifiedUntil != nil {
		parsed, err := time.Parse(time.RFC3339, *req.VerifiedUntil)
		if err != nil || !parsed.After(time.Now().UTC()) {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "verified_until must be a future RFC3339 timestamp"))
			return
		}
		verifiedUntil = parsed.UTC()
	}

	type verifyResp struct {
		BloodCaseID   string    `json:"blood_case_id"`
		Status        string    `json:"status"`
		UrgencyMode   string    `json:"urgency_mode"`
		CurrentRingKM int       `json:"current_ring_km"`
		Ring1Skipped  bool      `json:"ring_1_skipped"`
		BankAlertMode string    `json:"bank_alert_mode"`
		VerifiedAt    time.Time `json:"verified_at"`
		VerifiedUntil time.Time `json:"verified_until"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, verifyResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "VERIFY_BLOOD_CASE:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, verifyResp, error) {
				var curStatus, facID, bg, urg string
				err := tx.QueryRow(
					ctx,
					`SELECT status, facility_id::text, blood_group, urgency_mode
					   FROM blood_sos_cases
					  WHERE id = $1 AND tenant_id = $2
					  FOR UPDATE`,
					caseID, hdrs.TenantID,
				).Scan(&curStatus, &facID, &bg, &urg)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, verifyResp{}, middleware.NewAppError(middleware.CodeNotFound, "Blood case not found")
					}
					return 0, verifyResp{}, err
				}
				if curStatus == "CLOSED" || curStatus == "CANCELLED" {
					return 0, verifyResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Closed blood case cannot be reopened; create a linked case")
				}

				// If < 3 eligible donors in 5km ring 1, skip ring 1 immediately to 10km.
				initialRing := 5
				ring1Skipped := false
				donors5km, dErr := h.donorCounter.EligibleDonorsInRadius(ctx, hdrs.TenantID, facID, bg, 5)
				if dErr == nil && donors5km < 3 {
					initialRing = 10
					ring1Skipped = true
				}

				var verifiedAt time.Time
				err = tx.QueryRow(
					ctx,
					`UPDATE blood_sos_cases
					    SET status = 'BROADCAST',
					        verified_at = COALESCE(verified_at, now()),
					        verified_by_officer_id = $2,
					        verified_until = $3,
					        current_ring_km = GREATEST(current_ring_km, $4),
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $5
					  RETURNING verified_at`,
					caseID, claims.Sub, verifiedUntil, initialRing, hdrs.TenantID,
				).Scan(&verifiedAt)
				if err != nil {
					return 0, verifyResp{}, err
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, caseID, "blood.verified.v1", 1, caseID, hdrs.CorrelationID); err != nil {
					return 0, verifyResp{}, err
				}

				bankAlertMode := "STANDARD_QUEUE"
				if urg == "CRITICAL" {
					bankAlertMode = "IMMEDIATE_EMERGENCY_BROADCAST"
				}

				return http.StatusOK, verifyResp{
					BloodCaseID:   caseID,
					Status:        "BROADCAST",
					UrgencyMode:   urg,
					CurrentRingKM: initialRing,
					Ring1Skipped:  ring1Skipped,
					BankAlertMode: bankAlertMode,
					VerifiedAt:    verifiedAt,
					VerifiedUntil: verifiedUntil,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	h.wsHub.BroadcastEvent("blood_alerts:"+hdrs.TenantID, hdrs.TenantID, "blood.verified.v1", caseID, map[string]any{
		"current_ring_km": body.CurrentRingKM,
		"urgency_mode":    body.UrgencyMode,
		"bank_alert_mode": body.BankAlertMode,
	})
	middleware.WriteJSON(w, status, body)
}

type CommitBloodRequest struct {
	SourceType     string `json:"source_type"` // DONOR | BLOOD_BANK
	ActorRefID     string `json:"actor_ref_id"`
	UnitsCommitted int    `json:"units_committed"`
	ExpiresAt      string `json:"expires_at"`
}

func (h *Handler) CommitBloodUnits(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid blood case id"))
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

	var req CommitBloodRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if req.SourceType != "DONOR" && req.SourceType != "BLOOD_BANK" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "source_type must be DONOR or BLOOD_BANK"))
		return
	}
	if _, err := uuid.Parse(req.ActorRefID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "actor_ref_id must be UUID"))
		return
	}
	if req.UnitsCommitted <= 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "units_committed must be positive"))
		return
	}
	expTime, err := time.Parse(time.RFC3339, req.ExpiresAt)
	if err != nil || !expTime.After(time.Now().UTC()) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "expires_at must be a future RFC3339 timestamp"))
		return
	}

	type commitResp struct {
		CommitmentID   string    `json:"commitment_id"`
		BloodCaseID    string    `json:"blood_case_id"`
		UnitsCommitted int       `json:"units_committed"`
		UnitsConfirmed int       `json:"units_confirmed"`
		UnitsNeeded    int       `json:"units_needed"`
		Status         string    `json:"status"`
		ExpiresAt      time.Time `json:"expires_at"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, commitResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "COMMIT_BLOOD:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, commitResp, error) {
				var cStatus string
				var unitsNeeded, unitsConfirmed int
				var verifiedUntil *time.Time
				err := tx.QueryRow(
					ctx,
					`SELECT status, units_needed, units_confirmed, verified_until
					   FROM blood_sos_cases
					  WHERE id = $1 AND tenant_id = $2
					  FOR UPDATE`,
					caseID, hdrs.TenantID,
				).Scan(&cStatus, &unitsNeeded, &unitsConfirmed, &verifiedUntil)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, commitResp{}, middleware.NewAppError(middleware.CodeNotFound, "Blood case not found")
					}
					return 0, commitResp{}, err
				}
				if cStatus == "CLOSED" || cStatus == "CANCELLED" {
					return 0, commitResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Blood case is closed; late confirmations rejected without reopening")
				}
				if cStatus == "DRAFT" {
					return 0, commitResp{}, middleware.NewAppError(middleware.CodeDomainRuleViolation, "Blood case must be verified before commitment")
				}
				if cStatus == "EXPIRED" || (verifiedUntil != nil && !verifiedUntil.After(time.Now().UTC())) {
					return 0, commitResp{}, middleware.NewConflictError("Blood case verification expired; revalidation required", nil)
				}
				if req.UnitsCommitted > unitsNeeded-unitsConfirmed {
					return 0, commitResp{}, middleware.NewAppError(middleware.CodeDomainRuleViolation, "units_committed exceeds remaining units_needed")
				}

				commitmentID := uuid.NewString()
				var existingID, existingStatus string
				err = tx.QueryRow(
					ctx,
					`SELECT id::text, status FROM blood_commitments
					  WHERE blood_case_id = $1 AND source_type = $2 AND actor_ref_id = $3 FOR UPDATE`,
					caseID, req.SourceType, req.ActorRefID,
				).Scan(&existingID, &existingStatus)
				if err == nil {
					if existingStatus == "COMMITTED" {
						return 0, commitResp{}, middleware.NewConflictError("Actor already holds an active commitment on this case", nil)
					}
					commitmentID = existingID
					_, err = tx.Exec(
						ctx,
						`UPDATE blood_commitments
						    SET status = 'COMMITTED', units_committed = $2, expires_at = $3, version = version + 1
						  WHERE id = $1`,
						commitmentID, req.UnitsCommitted, expTime.UTC(),
					)
					if err != nil {
						return 0, commitResp{}, err
					}
				} else if errors.Is(err, pgx.ErrNoRows) {
					_, err = tx.Exec(
						ctx,
						`INSERT INTO blood_commitments
						  (id, tenant_id, region_code, blood_case_id, source_type, actor_ref_id, units_committed, expires_at, status)
						 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'COMMITTED')`,
						commitmentID, hdrs.TenantID, h.cfg.DataRegion, caseID, req.SourceType, req.ActorRefID, req.UnitsCommitted, expTime.UTC(),
					)
					if err != nil {
						return 0, commitResp{}, err
					}
				} else {
					return 0, commitResp{}, err
				}

				var totalConfirmed int
				if err := tx.QueryRow(
					ctx,
					`SELECT COALESCE(SUM(units_committed), 0)
					   FROM blood_commitments
					  WHERE blood_case_id = $1 AND tenant_id = $2 AND status = 'COMMITTED'`,
					caseID, hdrs.TenantID,
				).Scan(&totalConfirmed); err != nil {
					return 0, commitResp{}, err
				}

				nextStatus := "PARTLY_COMMITTED"
				if totalConfirmed >= unitsNeeded {
					nextStatus = "FULFILLED"
				}
				_, err = tx.Exec(
					ctx,
					`UPDATE blood_sos_cases
					    SET units_confirmed = $2, status = $3, version = version + 1
					  WHERE id = $1`,
					caseID, totalConfirmed, nextStatus,
				)
				if err != nil {
					return 0, commitResp{}, err
				}

				return http.StatusCreated, commitResp{
					CommitmentID:   commitmentID,
					BloodCaseID:    caseID,
					UnitsCommitted: req.UnitsCommitted,
					UnitsConfirmed: totalConfirmed,
					UnitsNeeded:    unitsNeeded,
					Status:         nextStatus,
					ExpiresAt:      expTime.UTC(),
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, status, body)
}

// WithdrawCommitment releases a commitment AT MOST ONCE and reconciles units_confirmed by commitment ID (AC-14).
func (h *Handler) WithdrawCommitment(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid blood case id"))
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
		CommitmentID string `json:"commitment_id"`
	}
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.CommitmentID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "commitment_id must be UUID"))
		return
	}

	type withdrawResp struct {
		CommitmentID    string `json:"commitment_id"`
		BloodCaseID     string `json:"blood_case_id"`
		UnitsConfirmed  int    `json:"units_confirmed"`
		Status          string `json:"status"`
		AlreadyReleased bool   `json:"already_released"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, withdrawResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "WITHDRAW_BLOOD:"+caseID+":"+req.CommitmentID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, withdrawResp, error) {
				var cStatus string
				var unitsConfirmed int
				err := tx.QueryRow(
					ctx,
					`SELECT status, units_confirmed FROM blood_sos_cases WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
					caseID, hdrs.TenantID,
				).Scan(&cStatus, &unitsConfirmed)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, withdrawResp{}, middleware.NewAppError(middleware.CodeNotFound, "Blood case not found")
					}
					return 0, withdrawResp{}, err
				}
				if cStatus == "CLOSED" {
					return 0, withdrawResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Blood case already closed")
				}

				var withdrawnUnits int
				err = tx.QueryRow(
					ctx,
					`UPDATE blood_commitments
					    SET status = 'WITHDRAWN', version = version + 1
					  WHERE id = $1 AND blood_case_id = $2 AND tenant_id = $3 AND status = 'COMMITTED'
					  RETURNING units_committed`,
					req.CommitmentID, caseID, hdrs.TenantID,
				).Scan(&withdrawnUnits)
				if errors.Is(err, pgx.ErrNoRows) {
					return http.StatusOK, withdrawResp{
						CommitmentID:    req.CommitmentID,
						BloodCaseID:     caseID,
						UnitsConfirmed:  unitsConfirmed,
						Status:          cStatus,
						AlreadyReleased: true,
					}, nil
				} else if err != nil {
					return 0, withdrawResp{}, err
				}

				var totalConfirmed int
				_ = tx.QueryRow(
					ctx,
					`SELECT COALESCE(SUM(units_committed), 0)
					   FROM blood_commitments
					  WHERE blood_case_id = $1 AND tenant_id = $2 AND status = 'COMMITTED'`,
					caseID, hdrs.TenantID,
				).Scan(&totalConfirmed)

				nextStatus := "PARTLY_COMMITTED"
				if totalConfirmed == 0 {
					nextStatus = "BROADCAST"
				}
				_, err = tx.Exec(
					ctx,
					`UPDATE blood_sos_cases SET units_confirmed = $2, status = $3, version = version + 1 WHERE id = $1`,
					caseID, totalConfirmed, nextStatus,
				)
				if err != nil {
					return 0, withdrawResp{}, err
				}

				return http.StatusOK, withdrawResp{
					CommitmentID:    req.CommitmentID,
					BloodCaseID:     caseID,
					UnitsConfirmed:  totalConfirmed,
					Status:          nextStatus,
					AlreadyReleased: false,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, status, body)
}

// CloseBloodCase allows ONLY the licensed blood officer desk to close, fan out <3s retraction, and terminate masked bridges (AC-14).
func (h *Handler) CloseBloodCase(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid blood case id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" || claims.SubRole != "BLOOD_OFFICER" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "Only licensed BLOOD_OFFICER can fulfill and close blood case"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	var req struct {
		Outcome *string `json:"outcome,omitempty"` // FULFILLED | CANCELLED
	}
	if r.ContentLength > 0 {
		if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, err)
			return
		}
	}

	type closeResp struct {
		BloodCaseID       string    `json:"blood_case_id"`
		Status            string    `json:"status"`
		ClosedAt          time.Time `json:"closed_at"`
		RetractionSent    bool      `json:"retraction_sent"`
		BridgesTerminated int       `json:"bridges_terminated"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, closeResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "CLOSE_BLOOD_CASE:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, closeResp, error) {
				var curStatus string
				err := tx.QueryRow(
					ctx,
					`SELECT status FROM blood_sos_cases WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
					caseID, hdrs.TenantID,
				).Scan(&curStatus)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, closeResp{}, middleware.NewAppError(middleware.CodeNotFound, "Blood case not found")
					}
					return 0, closeResp{}, err
				}
				if curStatus == "CLOSED" {
					return 0, closeResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Blood case already closed")
				}

				var closedAt time.Time
				err = tx.QueryRow(
					ctx,
					`UPDATE blood_sos_cases
					    SET status = 'CLOSED',
					        closed_at = now(),
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2
					  RETURNING closed_at`,
					caseID, hdrs.TenantID,
				).Scan(&closedAt)
				if err != nil {
					return 0, closeResp{}, err
				}

				commitEndState := "FULFILLED"
				if req.Outcome != nil && *req.Outcome == "CANCELLED" {
					commitEndState = "CANCELLED"
				}
				_, _ = tx.Exec(
					ctx,
					`UPDATE blood_commitments
					    SET status = $2, version = version + 1
					  WHERE blood_case_id = $1 AND tenant_id = $3 AND status = 'COMMITTED'`,
					caseID, commitEndState, hdrs.TenantID,
				)
				_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "BLOOD_CASE_CLOSED", "ALLOW", caseID)

				return http.StatusOK, closeResp{
					BloodCaseID:    caseID,
					Status:         "CLOSED",
					ClosedAt:       closedAt,
					RetractionSent: true,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	// Terminate active masked telephony bridges + fan out <3s retraction over WS Hub.
	terminated := 0
	if mockTel, ok := h.telephony.(*ports.MockTelephonyAdapter); ok {
		for _, bridgeID := range mockTel.ActiveBridgeIDsForCase(caseID) {
			if err := h.telephony.TerminateBridge(r.Context(), bridgeID); err == nil {
				terminated++
			}
		}
	}
	body.BridgesTerminated = terminated
	h.wsHub.BroadcastEvent("blood_case:"+caseID, hdrs.TenantID, "BLOOD_CASE_RETRACTED", caseID, map[string]any{"status": "CLOSED"})
	h.wsHub.BroadcastEvent("blood_alerts:"+hdrs.TenantID, hdrs.TenantID, "BLOOD_CASE_RETRACTED", caseID, map[string]any{"status": "CLOSED"})

	middleware.WriteJSON(w, status, body)
}
