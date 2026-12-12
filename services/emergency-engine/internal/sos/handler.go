package sos

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"regexp"
	"sort"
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
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	e164Regex       = regexp.MustCompile(`^\+[1-9]\d{6,14}$`)
	supportedLocale = map[string]bool{
		"en": true, "te": true, "hi": true, "ta": true, "mr": true,
		"kn": true, "bn": true, "gu": true, "ml": true,
	}
	validFleetClass = map[string]bool{
		"BLS": true, "ALS": true, "ICU": true, "CARDIAC": true,
		"NICU_PICU": true, "WHEELCHAIR": true, "AIR": true,
	}
)

type Handler struct {
	pool      *pgxpool.Pool
	cfg       config.Config
	maps      ports.MapsRoutingPort
	telephony ports.TelephonyBridgePort
	pqc       ports.PQCKeySignerPort
	wsHub     *ws.Hub
}

func NewHandler(
	pool *pgxpool.Pool,
	cfg config.Config,
	maps ports.MapsRoutingPort,
	telephony ports.TelephonyBridgePort,
	pqc ports.PQCKeySignerPort,
	wsHub *ws.Hub,
) *Handler {
	return &Handler{
		pool:      pool,
		cfg:       cfg,
		maps:      maps,
		telephony: telephony,
		pqc:       pqc,
		wsHub:     wsHub,
	}
}

func (h *Handler) RegisterRoutes(r chi.Router) {
	r.Post("/v2/sos", h.CreateSosCase)
	r.Post("/v2/sos/doctors/search", h.SearchDoctors)
	r.Get("/v2/sos/cases/{case_id}", h.GetCaseStatus)
	r.Post("/v2/sos/cases/{case_id}/close", h.CloseSosCase)
	r.Post("/v2/sos/cases/{case_id}/doctor-alert", h.DoctorAlert)
	r.Post("/v2/sos/cases/{case_id}/doctor-response", h.DoctorResponse)
	r.Post("/v2/sos/cases/{case_id}/media-check", h.MediaCheck)
	r.Post("/v2/sos/cases/{case_id}/handover", h.StartHandover)
	r.Post("/v2/sos/cases/{case_id}/er-ack", h.AckHandover)
	r.Post("/v2/sos/cases/{case_id}/consent-share", h.ConsentShare)
	r.Get("/v2/sos/cases/{case_id}/clinical", h.GetClinicalEvidence)
	r.Post("/v2/sos/cases/{case_id}/ambulance", h.RequestOrAnnotateAmbulance)
}

type GeoPointInput struct {
	Lat       float64  `json:"lat"`
	Lon       float64  `json:"lon"`
	AccuracyM *float64 `json:"accuracy_m,omitempty"`
}

func validateGeoPoint(pt *GeoPointInput) error {
	if pt == nil {
		return nil
	}
	if pt.Lat < -90 || pt.Lat > 90 || pt.Lon < -180 || pt.Lon > 180 {
		return middleware.NewAppError(middleware.CodeValidationError, "Coordinates out of valid WGS84 bounds")
	}
	if pt.AccuracyM != nil && *pt.AccuracyM < 0 {
		return middleware.NewAppError(middleware.CodeValidationError, "accuracy_m must be non-negative")
	}
	return nil
}

type CreateSosRequest struct {
	ClientIncidentNonce  string         `json:"client_incident_nonce"`
	Pickup               *GeoPointInput `json:"pickup,omitempty"`
	Landmark             *string        `json:"landmark,omitempty"`
	CallbackPhone        *string        `json:"callback_phone,omitempty"`
	ConfirmedProblemCode *string        `json:"confirmed_problem_code,omitempty"`
	IncidentPhotoRef     *string        `json:"incident_photo_ref,omitempty"`
	CardLinkRef          *string        `json:"card_link_ref,omitempty"`
	PatientMemberID      *string        `json:"patient_member_id,omitempty"`
}

// CreateSosCase handles anonymous or authenticated SOS intake (INV-02).
func (h *Handler) CreateSosCase(w http.ResponseWriter, r *http.Request) {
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req CreateSosRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if _, err := uuid.Parse(req.ClientIncidentNonce); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "client_incident_nonce must be a valid UUID"))
		return
	}
	if err := validateGeoPoint(req.Pickup); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if req.Landmark != nil && (len(*req.Landmark) < 2 || len(*req.Landmark) > 200) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "landmark must be 2..200 chars"))
		return
	}
	if req.CallbackPhone != nil && !e164Regex.MatchString(*req.CallbackPhone) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "invalid E.164 phone format"))
		return
	}
	if req.ConfirmedProblemCode != nil && (len(*req.ConfirmedProblemCode) < 2 || len(*req.ConfirmedProblemCode) > 64) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "invalid confirmed_problem_code"))
		return
	}
	if req.IncidentPhotoRef != nil {
		if _, err := uuid.Parse(*req.IncidentPhotoRef); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "incident_photo_ref must be a UUID"))
			return
		}
	}
	if req.CardLinkRef != nil && (len(*req.CardLinkRef) < 6 || len(*req.CardLinkRef) > 128) {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "card_link_ref must be 6..128 chars"))
		return
	}
	if req.PatientMemberID != nil {
		if _, err := uuid.Parse(*req.PatientMemberID); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "patient_member_id must be a UUID"))
			return
		}
	}

	actorScope := "anonymous"
	actorID := ""
	if claims != nil {
		actorScope = claims.Sub
		actorID = claims.Sub
	}

	type sosCreateResp struct {
		CaseID        string    `json:"case_id"`
		State         string    `json:"state"`
		ContactMode   string    `json:"contact_mode"`
		CaseReceipt   string    `json:"case_receipt,omitempty"`
		Anonymous     bool      `json:"anonymous"`
		Reconciled    bool      `json:"reconciled,omitempty"`
		DirectNumbers []string  `json:"direct_emergency_numbers"`
		CreatedAt     time.Time `json:"created_at"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (int, sosCreateResp, bool, error) {
		return middleware.RunWithIdempotency(
			ctx,
			tx,
			hdrs.TenantID,
			actorScope,
			"CREATE_SOS_CASE",
			hdrs.IdempotencyKey,
			req,
			func(ctx context.Context) (int, sosCreateResp, error) {
				// Reconcile idempotently on client_incident_nonce if already created via another Idempotency-Key.
				var existingID, existingTenant, existingState, existingMode string
				var existingCreated time.Time
				err := tx.QueryRow(
					ctx,
					`SELECT id::text, tenant_id::text, state, contact_mode, created_at
					   FROM emergency_doctor_sos_cases
					  WHERE client_incident_nonce = $1`,
					req.ClientIncidentNonce,
				).Scan(&existingID, &existingTenant, &existingState, &existingMode, &existingCreated)
				if err == nil {
					if existingTenant != hdrs.TenantID {
						return 0, sosCreateResp{}, middleware.NewAppError(middleware.CodeForbidden, "Incident nonce belongs to a different tenant")
					}
					return http.StatusOK, sosCreateResp{
						CaseID:        existingID,
						State:         existingState,
						ContactMode:   existingMode,
						Anonymous:     claims == nil,
						Reconciled:    true,
						DirectNumbers: []string{"112", "108"},
						CreatedAt:     existingCreated,
					}, nil
				} else if !errors.Is(err, pgx.ErrNoRows) {
					return 0, sosCreateResp{}, err
				}

				// If patient_member_id was linked explicitly by an authenticated user, verify existence inside tenant.
				if req.PatientMemberID != nil {
					if claims == nil {
						return 0, sosCreateResp{}, middleware.NewAppError(middleware.CodeUnauthorized, "Linking patient_member_id directly requires authentication or use card_link_ref")
					}
					var memberExists string
					if err := tx.QueryRow(
						ctx,
						`SELECT fm.id::text
						   FROM family_members fm
						   JOIN families f ON f.id = fm.family_id
						  WHERE fm.id = $1 AND fm.tenant_id = $2`,
						*req.PatientMemberID,
						hdrs.TenantID,
					).Scan(&memberExists); err != nil {
						return 0, sosCreateResp{}, middleware.NewAppError(middleware.CodeNotFound, "Patient member not found")
					}
				}

				caseID := uuid.NewString()
				receiptRaw := make([]byte, 32)
				if _, err := rand.Read(receiptRaw); err != nil {
					return 0, sosCreateResp{}, err
				}
				caseReceipt := base64.RawURLEncoding.EncodeToString(receiptRaw)
				receiptHash := middleware.SHA256Hex([]byte(caseReceipt))

				var phoneEnc []byte
				if req.CallbackPhone != nil {
					enc, err := h.pqc.EncryptPayload(ctx, []byte(*req.CallbackPhone), "sos_callback:"+caseID)
					if err != nil {
						return 0, sosCreateResp{}, err
					}
					phoneEnc = enc
				}

				var latPtr, lonPtr, accPtr *float64
				if req.Pickup != nil {
					lat := req.Pickup.Lat
					lon := req.Pickup.Lon
					latPtr = &lat
					lonPtr = &lon
					accPtr = req.Pickup.AccuracyM
				}

				var createdAt time.Time
				err = tx.QueryRow(
					ctx,
					`INSERT INTO emergency_doctor_sos_cases
					  (id, tenant_id, region_code, client_incident_nonce, case_receipt_hash,
					   patient_member_id, pickup_point, gps_accuracy_m, landmark, callback_phone_enc,
					   confirmed_problem_code, state, contact_mode)
					 VALUES (
					   $1, $2, $3, $4, $5,
					   $6,
					   CASE WHEN $7::float8 IS NOT NULL AND $8::float8 IS NOT NULL
					        THEN ST_SetSRID(ST_MakePoint($8::float8, $7::float8), 4326)::geography
					        ELSE NULL END,
					   $9, $10, $11, $12, 'OPEN', 'NONE'
					 )
					 RETURNING created_at`,
					caseID,
					hdrs.TenantID,
					h.cfg.DataRegion,
					req.ClientIncidentNonce,
					receiptHash,
					req.PatientMemberID,
					latPtr,
					lonPtr,
					accPtr,
					req.Landmark,
					phoneEnc,
					req.ConfirmedProblemCode,
				).Scan(&createdAt)
				if err != nil {
					return 0, sosCreateResp{}, err
				}

				return http.StatusCreated, sosCreateResp{
					CaseID:        caseID,
					State:         "OPEN",
					ContactMode:   "NONE",
					CaseReceipt:   caseReceipt,
					Anonymous:     claims == nil,
					DirectNumbers: []string{"112", "108"},
					CreatedAt:     createdAt,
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

type SosDoctorSearchRequest struct {
	Locale        string         `json:"locale"`
	RadiusM       int            `json:"radius_m"`
	Origin        *GeoPointInput `json:"origin,omitempty"`
	Landmark      *string        `json:"landmark,omitempty"`
	ProblemCode   *string        `json:"problem_code,omitempty"`
	ConfirmedText *string        `json:"confirmed_text,omitempty"`
}

type SpecialistCard struct {
	RosterID           string  `json:"roster_id"`
	RosterVersion      int     `json:"roster_version"`
	PractitionerRoleID string  `json:"practitioner_role_id"`
	SpecialtyCode      string  `json:"specialty_code"`
	SubSpecialtyCode   *string `json:"sub_specialty_code,omitempty"`
	FacilityID         string  `json:"facility_id"`
	FacilityName       string  `json:"facility_name"`
	MatchTier          int     `json:"match_tier"`
	RouteETAS          *int    `json:"route_eta_s"`
	ETAStatus          string  `json:"eta_status"`
	DistanceM          int     `json:"distance_m"`
	VerifiedUntil      string  `json:"verified_until"`
	AvailableSlots     int     `json:"available_slots"`
}

type EditableChip struct {
	ProblemCode string `json:"problem_code"`
	RoleCode    string `json:"role_code"`
	Label       string `json:"label"`
}

type SosDoctorSearchResponse struct {
	Mode                   string           `json:"mode"` // SPECIALIST | GENERAL_ER | DESK
	DistanceKnown          bool             `json:"distance_known"`
	ETAStatus              string           `json:"eta_status"`
	RequiresHumanReview    bool             `json:"requires_human_review"`
	CanRequestAmbulance    bool             `json:"can_request_ambulance"`
	DirectEmergencyNumbers []string         `json:"direct_emergency_numbers"`
	EditableChips          []EditableChip   `json:"editable_chips,omitempty"`
	Cards                  []SpecialistCard `json:"cards"`
}

// SearchDoctors executes INV-01 zero-commercial PostGIS + taxonomy specialist search.
func (h *Handler) SearchDoctors(w http.ResponseWriter, r *http.Request) {
	claims, err := middleware.ExtractOptionalClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	fallbackTenant := ""
	if claims != nil {
		fallbackTenant = claims.TenantID
	}
	corrID, tenantID := middleware.ParseCorrelationAndTenant(r, fallbackTenant)

	var req SosDoctorSearchRequest
	raw, err := middleware.DecodeStrictJSON(r, &req)
	if raw != nil {
		if commErr := middleware.RejectCommercialKeys(raw); commErr != nil {
			middleware.WriteError(w, corrID, commErr)
			return
		}
	}
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}

	if !supportedLocale[req.Locale] {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeValidationError, "Unsupported locale"))
		return
	}
	if req.RadiusM < 1 || req.RadiusM > 100000 {
		middleware.WriteError(w, corrID, middleware.NewAppError(middleware.CodeValidationError, "radius_m must be between 1 and 100000"))
		return
	}
	if err := validateGeoPoint(req.Origin); err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}

	// INV-01 & T4B-13: Missing origin and unresolved/failed geocoding returns DESK mode with empty cards.
	var origin *ports.GeoCoordinates
	if req.Origin != nil {
		origin = &ports.GeoCoordinates{Lat: req.Origin.Lat, Lon: req.Origin.Lon, AccuracyM: req.Origin.AccuracyM}
	} else if req.Landmark != nil && strings.TrimSpace(*req.Landmark) != "" {
		geo, gErr := h.maps.Geocode(r.Context(), *req.Landmark, req.Locale)
		if gErr == nil && geo != nil {
			origin = geo
		}
	}

	if origin == nil {
		middleware.WriteJSON(w, http.StatusOK, SosDoctorSearchResponse{
			Mode:                   "DESK",
			DistanceKnown:          false,
			ETAStatus:              "ETA unavailable",
			RequiresHumanReview:    true,
			CanRequestAmbulance:    true,
			DirectEmergencyNumbers: []string{"112", "108"},
			Cards:                  []SpecialistCard{},
		})
		return
	}

	resp, err := db.WithTenantTx(r.Context(), h.pool, tenantID, "", func(ctx context.Context, tx pgx.Tx) (SosDoctorSearchResponse, error) {
		resolvedProblem := ""
		if req.ProblemCode != nil {
			resolvedProblem = strings.TrimSpace(*req.ProblemCode)
		}

		// Load active taxonomy entries for this locale to validate problem_code or detect ambiguous speech.
		rows, err := tx.Query(
			ctx,
			`SELECT problem_code, role_code, normalized_alias, match_tier
			   FROM problem_specialty_taxonomy
			  WHERE locale = $1 AND effective_range @> now()
			  ORDER BY match_tier ASC, problem_code ASC`,
			req.Locale,
		)
		if err != nil {
			return SosDoctorSearchResponse{}, err
		}
		type taxRow struct {
			ProblemCode string
			RoleCode    string
			Alias       string
			MatchTier   int
		}
		var taxList []taxRow
		validProblems := make(map[string]bool)
		var chips []EditableChip
		seenChips := make(map[string]bool)
		for rows.Next() {
			var tr taxRow
			if err := rows.Scan(&tr.ProblemCode, &tr.RoleCode, &tr.Alias, &tr.MatchTier); err != nil {
				rows.Close()
				return SosDoctorSearchResponse{}, err
			}
			taxList = append(taxList, tr)
			validProblems[tr.ProblemCode] = true
			if !seenChips[tr.ProblemCode] {
				seenChips[tr.ProblemCode] = true
				chips = append(chips, EditableChip{
					ProblemCode: tr.ProblemCode,
					RoleCode:    tr.RoleCode,
					Label:       strings.ReplaceAll(tr.ProblemCode, "_", " "),
				})
			}
		}
		rows.Close()

		mode := "SPECIALIST"
		requiresHumanReview := false

		// T4B-08: Ambiguous/unknown problem_code or contradictory aliases in confirmed_text -> GENERAL_ER + editable chips.
		if resolvedProblem == "" && req.ConfirmedText != nil {
			lowerText := strings.ToLower(*req.ConfirmedText)
			matchedProblems := make(map[string]bool)
			for _, tr := range taxList {
				for _, tok := range strings.Fields(strings.ToLower(tr.Alias)) {
					if len(tok) >= 3 && strings.Contains(lowerText, tok) {
						matchedProblems[tr.ProblemCode] = true
					}
				}
			}
			if len(matchedProblems) == 1 {
				for p := range matchedProblems {
					resolvedProblem = p
				}
			} else {
				mode = "GENERAL_ER"
				requiresHumanReview = true
			}
		} else if resolvedProblem == "" || !validProblems[resolvedProblem] {
			mode = "GENERAL_ER"
			requiresHumanReview = true
		}

		// Query live eligible roster rows with PostGIS radius + capability checks.
		cRows, err := tx.Query(
			ctx,
			`SELECT
			    cer.id::text,
			    cer.version,
			    cer.practitioner_role_id::text,
			    cer.specialty_code,
			    cer.sub_specialty_code,
			    pf.id::text,
			    pf.name,
			    ST_Y(pf.geo_point::geometry) AS dest_lat,
			    ST_X(pf.geo_point::geometry) AS dest_lon,
			    ROUND(ST_Distance(pf.geo_point, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography))::int AS straight_distance_m,
			    COALESCE(MIN(pst.match_tier), 99) AS match_tier,
			    cer.verified_until,
			    cer.available_slots
			 FROM clinician_emergency_roster cer
			 JOIN provider_facilities pf ON pf.id = cer.hospital_id
			 JOIN users u ON u.id = cer.practitioner_user_id
			 LEFT JOIN problem_specialty_taxonomy pst
			   ON pst.locale = $3
			  AND pst.problem_code = $4
			  AND pst.role_code = cer.specialty_code
			  AND pst.effective_range @> now()
			 WHERE cer.tenant_id = $5
			   AND pf.kyc_status = 'VERIFIED'
			   AND pf.license_expires_at > now()
			   AND u.status = 'ACTIVE'
			   AND (u.credential_verified_until IS NULL OR u.credential_verified_until > now())
			   AND cer.verified_until > now()
			   AND cer.state = 'ON_DUTY_AVAILABLE'
			   AND cer.available_slots > 0
			   AND cer.heartbeat_at > now() - INTERVAL '30 seconds'
			   AND cer.shift_range @> now()
			   AND ST_DWithin(pf.geo_point, ST_SetSRID(ST_MakePoint($2, $1), 4326)::geography, $6)
			   AND (
			     $7 = 'GENERAL_ER'
			     OR (
			       pst.problem_code IS NOT NULL
			       AND NOT EXISTS (
			         SELECT 1 FROM unnest(pst.required_capabilities) AS cap
			         WHERE COALESCE((pf.readiness_flags ->> cap)::boolean, false) = false
			       )
			     )
			   )
			 GROUP BY cer.id, cer.version, cer.practitioner_role_id, cer.specialty_code, cer.sub_specialty_code,
			          pf.id, pf.name, pf.geo_point, cer.verified_until, cer.available_slots`,
			origin.Lat,
			origin.Lon,
			req.Locale,
			resolvedProblem,
			tenantID,
			req.RadiusM,
			mode,
		)
		if err != nil {
			return SosDoctorSearchResponse{}, err
		}

		type candidate struct {
			card    SpecialistCard
			destLat float64
			destLon float64
		}
		var candidates []candidate
		for cRows.Next() {
			var c candidate
			var verifiedUntil time.Time
			if err := cRows.Scan(
				&c.card.RosterID,
				&c.card.RosterVersion,
				&c.card.PractitionerRoleID,
				&c.card.SpecialtyCode,
				&c.card.SubSpecialtyCode,
				&c.card.FacilityID,
				&c.card.FacilityName,
				&c.destLat,
				&c.destLon,
				&c.card.DistanceM,
				&c.card.MatchTier,
				&verifiedUntil,
				&c.card.AvailableSlots,
			); err != nil {
				cRows.Close()
				return SosDoctorSearchResponse{}, err
			}
			c.card.VerifiedUntil = verifiedUntil.UTC().Format(time.RFC3339)
			candidates = append(candidates, c)
		}
		cRows.Close()

		etaUnavailableAny := false
		etaAvailableAny := false
		cards := make([]SpecialistCard, 0, len(candidates))
		for _, c := range candidates {
			etaRes, etaErr := h.maps.RouteETA(ctx, *origin, ports.GeoCoordinates{Lat: c.destLat, Lon: c.destLon})
			if etaErr == nil && etaRes != nil {
				eta := etaRes.ETAS
				c.card.RouteETAS = &eta
				c.card.DistanceM = etaRes.DistanceM
				c.card.ETAStatus = "OK"
				etaAvailableAny = true
			} else {
				c.card.RouteETAS = nil
				c.card.ETAStatus = "ETA unavailable"
				etaUnavailableAny = true
			}
			cards = append(cards, c.card)
		}

		// INV-01 strict deterministic ranking:
		// (match_tier ASC, route_eta_s ASC NULLS LAST, distance_m ASC, facility_id ASC, roster_id ASC)
		sort.Slice(cards, func(i, j int) bool {
			a, b := cards[i], cards[j]
			if a.MatchTier != b.MatchTier {
				return a.MatchTier < b.MatchTier
			}
			if a.RouteETAS != nil && b.RouteETAS != nil {
				if *a.RouteETAS != *b.RouteETAS {
					return *a.RouteETAS < *b.RouteETAS
				}
			} else if a.RouteETAS != nil {
				return true
			} else if b.RouteETAS != nil {
				return false
			}
			if a.DistanceM != b.DistanceM {
				return a.DistanceM < b.DistanceM
			}
			if a.FacilityID != b.FacilityID {
				return a.FacilityID < b.FacilityID
			}
			return a.RosterID < b.RosterID
		})

		overallETAStatus := "OK"
		if len(cards) == 0 || (etaUnavailableAny && !etaAvailableAny) {
			overallETAStatus = "ETA unavailable"
		} else if etaUnavailableAny {
			overallETAStatus = "PARTIAL"
		}

		out := SosDoctorSearchResponse{
			Mode:                   mode,
			DistanceKnown:          true,
			ETAStatus:              overallETAStatus,
			RequiresHumanReview:    requiresHumanReview,
			CanRequestAmbulance:    true,
			DirectEmergencyNumbers: []string{"112", "108"},
			Cards:                  cards,
		}
		if mode == "GENERAL_ER" {
			out.EditableChips = chips
		}
		return out, nil
	})
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, resp)
}

func (h *Handler) authorizeCallerOrStaff(
	ctx context.Context,
	tx pgx.Tx,
	r *http.Request,
	claims *middleware.AuthClaims,
	caseID string,
	tenantID string,
	allowHospitalStaff bool,
) (string, string, error) {
	var receiptHash string
	var patientMemberID *string
	err := tx.QueryRow(
		ctx,
		`SELECT case_receipt_hash, patient_member_id::text
		   FROM emergency_doctor_sos_cases
		  WHERE id = $1 AND tenant_id = $2`,
		caseID,
		tenantID,
	).Scan(&receiptHash, &patientMemberID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return "", "", middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
		}
		return "", "", err
	}

	receipt := strings.TrimSpace(r.Header.Get("X-Case-Receipt"))
	if receipt != "" && middleware.VerifyCaseReceiptConstantTime(receipt, receiptHash) {
		return "receipt:" + caseID, "PUBLIC_EMERGENCY", nil
	}

	if claims == nil {
		return "", "", middleware.NewAppError(middleware.CodeUnauthorized, "Missing valid X-Case-Receipt or Bearer token")
	}

	if allowHospitalStaff && (claims.Role == "HOSPITAL_STAFF" || claims.Role == "CLINICIAN" || claims.Role == "GOVERNANCE_OPS") {
		return claims.Sub, claims.Role, nil
	}

	if patientMemberID != nil {
		var allowed bool
		err := tx.QueryRow(
			ctx,
			`SELECT (
			   fm.user_id = $2
			   OR f.primary_user_id = $2
			   OR EXISTS (
			     SELECT 1 FROM consent_grants cg
			      WHERE cg.tenant_id = $3
			        AND cg.subject_member_id = fm.id
			        AND cg.grantee_actor_id = $2
			        AND cg.revoked_at IS NULL
			        AND cg.starts_at <= now()
			        AND cg.expires_at > now()
			   )
			 )
			   FROM family_members fm
			   JOIN families f ON f.id = fm.family_id
			  WHERE fm.id = $1 AND fm.tenant_id = $3`,
			*patientMemberID,
			claims.Sub,
			tenantID,
		).Scan(&allowed)
		if err == nil && allowed {
			return claims.Sub, claims.Role, nil
		}
	} else if claims.Role == "PATIENT" || claims.Role == "FAMILY_CAREGIVER" {
		if receipt != "" {
			return "", "", middleware.NewAppError(middleware.CodeForbidden, "Invalid X-Case-Receipt for case")
		}
		return claims.Sub, claims.Role, nil
	}

	return "", "", middleware.NewAppError(middleware.CodeForbidden, "Not authorized for this SOS case")
}

// GetCaseStatus returns coarse non-PII status for caller receipt or authorized session (AC-05, T4B-14).
func (h *Handler) GetCaseStatus(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
	claims, err := middleware.ExtractOptionalClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	fallbackTenant := ""
	if claims != nil {
		fallbackTenant = claims.TenantID
	}
	corrID, tenantID := middleware.ParseCorrelationAndTenant(r, fallbackTenant)
	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, tenantID, actorID, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		if _, _, err := h.authorizeCallerOrStaff(ctx, tx, r, claims, caseID, tenantID, true); err != nil {
			return nil, err
		}

		var state, contactMode string
		var isSupervised bool
		var leadRoleID, activeAttemptID, roomRef *string
		var firstAlertAt, supervisorDueAt, closedAt *time.Time
		if err := tx.QueryRow(
			ctx,
			`SELECT state, contact_mode, is_supervised, lead_role_id::text, active_attempt_id::text,
			        room_ref, first_alert_at, supervisor_due_at, closed_at
			   FROM emergency_doctor_sos_cases
			  WHERE id = $1 AND tenant_id = $2`,
			caseID,
			tenantID,
		).Scan(&state, &contactMode, &isSupervised, &leadRoleID, &activeAttemptID, &roomRef, &firstAlertAt, &supervisorDueAt, &closedAt); err != nil {
			return nil, err
		}

		var dispatchID, dispatchState *string
		var latestRevision *int
		var crewEscalatedAt *time.Time
		_ = tx.QueryRow(
			ctx,
			`SELECT id::text, state, latest_annotation_revision, crew_escalated_at
			   FROM annotated_ambulance_dispatches
			  WHERE tenant_id = $1 AND sos_case_id = $2`,
			tenantID,
			caseID,
		).Scan(&dispatchID, &dispatchState, &latestRevision, &crewEscalatedAt)

		return map[string]any{
			"case_id":                  caseID,
			"state":                    state,
			"contact_mode":             contactMode,
			"is_supervised":            isSupervised,
			"has_lead":                 leadRoleID != nil,
			"active_attempt_id":        activeAttemptID,
			"room_ref":                 roomRef,
			"first_alert_at":           firstAlertAt,
			"supervisor_due_at":        supervisorDueAt,
			"closed_at":                closedAt,
			"dispatch_id":              dispatchID,
			"ambulance_state":          dispatchState,
			"latest_annotation_rev":    latestRevision,
			"crew_escalated_at":        crewEscalatedAt,
			"direct_emergency_numbers": []string{"112", "108"},
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

// CloseSosCase marks an SOS case CLOSED and terminates active masked bridges without affecting separate blood cases (T4B-16).
func (h *Handler) CloseSosCase(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}
	type closeResp struct {
		CaseID   string    `json:"case_id"`
		State    string    `json:"state"`
		ClosedAt time.Time `json:"closed_at"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (int, closeResp, bool, error) {
		actorScope, _, err := h.authorizeCallerOrStaff(ctx, tx, r, claims, caseID, hdrs.TenantID, true)
		if err != nil {
			return 0, closeResp{}, false, err
		}
		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, actorScope, "CLOSE_SOS_CASE", hdrs.IdempotencyKey, map[string]string{"case_id": caseID},
			func(ctx context.Context) (int, closeResp, error) {
				var closedAt time.Time
				err := tx.QueryRow(
					ctx,
					`UPDATE emergency_doctor_sos_cases
					    SET state = 'CLOSED',
					        closed_at = COALESCE(closed_at, now()),
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2
					  RETURNING closed_at`,
					caseID,
					hdrs.TenantID,
				).Scan(&closedAt)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, closeResp{}, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
					}
					return 0, closeResp{}, err
				}

				// Expire any lingering doctor attempts on this case.
				_, _ = tx.Exec(
					ctx,
					`UPDATE sos_doctor_attempts
					    SET state = 'EXPIRED', attempt_version = attempt_version + 1, version = version + 1
					  WHERE sos_case_id = $1 AND tenant_id = $2 AND state IN ('ALERTING','RINGING')`,
					caseID, hdrs.TenantID,
				)

				// Close active dispatch on this case if caller closed whole SOS case.
				_, _ = tx.Exec(
					ctx,
					`UPDATE annotated_ambulance_dispatches
					    SET state = 'CLOSED', version = version + 1
					  WHERE sos_case_id = $1 AND tenant_id = $2 AND state <> 'CLOSED'`,
					caseID, hdrs.TenantID,
				)

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, caseID, "sos.closed.v1", 1, caseID, hdrs.CorrelationID); err != nil {
					return 0, closeResp{}, err
				}
				return http.StatusOK, closeResp{CaseID: caseID, State: "CLOSED", ClosedAt: closedAt}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if mockTel, ok := h.telephony.(*ports.MockTelephonyAdapter); ok {
		for _, bridgeID := range mockTel.ActiveBridgeIDsForCase(caseID) {
			_ = h.telephony.TerminateBridge(r.Context(), bridgeID)
		}
	}
	h.wsHub.BroadcastEvent("sos_case:"+caseID, hdrs.TenantID, "sos.closed.v1", caseID, nil)
	middleware.WriteJSON(w, status, body)
}

type DoctorAlertRequest struct {
	RosterID         string  `json:"roster_id"`
	RosterVersion    int     `json:"roster_version"`
	ProblemCode      *string `json:"problem_code,omitempty"`
	Description      *string `json:"description,omitempty"`
	IncidentPhotoRef *string `json:"incident_photo_ref,omitempty"`
	CardLinkRef      *string `json:"card_link_ref,omitempty"`
}

// DoctorAlert creates or reuses an open doctor alert attempt and sets 15s/20s/60s UTC deadlines.
func (h *Handler) DoctorAlert(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req DoctorAlertRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.RosterID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "roster_id must be a UUID"))
		return
	}
	if req.RosterVersion <= 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "roster_version must be positive"))
		return
	}
	if req.Description != nil && len(*req.Description) > 300 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "description must be <= 300 chars"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}

	type doctorAlertResp struct {
		AttemptID       string    `json:"attempt_id"`
		AttemptNumber   int       `json:"attempt_number"`
		AttemptVersion  int       `json:"attempt_version"`
		RosterID        string    `json:"roster_id"`
		State           string    `json:"state"`
		Reused          bool      `json:"reused"`
		RingBy          time.Time `json:"ring_by"`
		CascadeAt       time.Time `json:"cascade_at"`
		FirstAlertAt    time.Time `json:"first_alert_at"`
		SupervisorDueAt time.Time `json:"supervisor_due_at"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (int, doctorAlertResp, bool, error) {
		actorScope, _, err := h.authorizeCallerOrStaff(ctx, tx, r, claims, caseID, hdrs.TenantID, true)
		if err != nil {
			return 0, doctorAlertResp{}, false, err
		}

		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, actorScope, "SOS_DOCTOR_ALERT:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, doctorAlertResp, error) {
				var caseState string
				var firstAlertAt, supervisorDueAt *time.Time
				err := tx.QueryRow(
					ctx,
					`SELECT state, first_alert_at, supervisor_due_at
					   FROM emergency_doctor_sos_cases
					  WHERE id = $1 AND tenant_id = $2
					  FOR UPDATE`,
					caseID,
					hdrs.TenantID,
				).Scan(&caseState, &firstAlertAt, &supervisorDueAt)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, doctorAlertResp{}, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
					}
					return 0, doctorAlertResp{}, err
				}
				if caseState == "CLOSED" {
					return 0, doctorAlertResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "SOS case is closed")
				}

				// Repeat tap shares existing open attempt for the same roster_id without resetting timers.
				var openID, openState string
				var openNum, openVer int
				var openRingBy, openCascadeAt time.Time
				err = tx.QueryRow(
					ctx,
					`SELECT id::text, attempt_number, state, ring_by, cascade_at, attempt_version
					   FROM sos_doctor_attempts
					  WHERE sos_case_id = $1 AND tenant_id = $2 AND roster_id = $3 AND state IN ('ALERTING','RINGING')
					  ORDER BY attempt_number DESC
					  LIMIT 1`,
					caseID, hdrs.TenantID, req.RosterID,
				).Scan(&openID, &openNum, &openState, &openRingBy, &openCascadeAt, &openVer)
				if err == nil && firstAlertAt != nil && supervisorDueAt != nil {
					return http.StatusOK, doctorAlertResp{
						AttemptID:       openID,
						AttemptNumber:   openNum,
						AttemptVersion:  openVer,
						RosterID:        req.RosterID,
						State:           openState,
						Reused:          true,
						RingBy:          openRingBy,
						CascadeAt:       openCascadeAt,
						FirstAlertAt:    *firstAlertAt,
						SupervisorDueAt: *supervisorDueAt,
					}, nil
				} else if err != nil && !errors.Is(err, pgx.ErrNoRows) {
					return 0, doctorAlertResp{}, err
				}

				// Live roster eligibility & version check (409 if busy/stale/expired).
				var rosterVer, availSlots int
				var rosterState, pracUserID string
				var verifiedUntil, heartbeatAt time.Time
				var inShift bool
				err = tx.QueryRow(
					ctx,
					`SELECT cer.version, cer.state, cer.available_slots, cer.verified_until, cer.heartbeat_at,
					        (cer.shift_range @> now()), cer.practitioner_user_id::text
					   FROM clinician_emergency_roster cer
					  WHERE cer.id = $1 AND cer.tenant_id = $2
					  FOR SHARE`,
					req.RosterID,
					hdrs.TenantID,
				).Scan(&rosterVer, &rosterState, &availSlots, &verifiedUntil, &heartbeatAt, &inShift, &pracUserID)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, doctorAlertResp{}, middleware.NewAppError(middleware.CodeNotFound, "Clinician roster entry not found")
					}
					return 0, doctorAlertResp{}, err
				}
				now := time.Now().UTC()
				if rosterVer != req.RosterVersion ||
					rosterState != "ON_DUTY_AVAILABLE" ||
					availSlots <= 0 ||
					!verifiedUntil.After(now) ||
					heartbeatAt.Before(now.Add(-30*time.Second)) ||
					!inShift {
					return 0, doctorAlertResp{}, middleware.NewConflictError("Clinician roster is busy, stale, expired, or version mismatch", &rosterVer)
				}

				var maxAttemptNum int
				if err := tx.QueryRow(
					ctx,
					`SELECT COALESCE(MAX(attempt_number), 0) FROM sos_doctor_attempts WHERE sos_case_id = $1`,
					caseID,
				).Scan(&maxAttemptNum); err != nil {
					return 0, doctorAlertResp{}, err
				}

				nextNum := maxAttemptNum + 1
				attemptID := uuid.NewString()
				var ringBy, cascadeAt time.Time
				err = tx.QueryRow(
					ctx,
					`INSERT INTO sos_doctor_attempts
					  (id, tenant_id, region_code, sos_case_id, attempt_number, roster_id, state, ring_by, cascade_at, attempt_version)
					 VALUES ($1, $2, $3, $4, $5, $6, 'ALERTING', now() + INTERVAL '15 seconds', now() + INTERVAL '20 seconds', 1)
					 RETURNING ring_by, cascade_at`,
					attemptID,
					hdrs.TenantID,
					h.cfg.DataRegion,
					caseID,
					nextNum,
					req.RosterID,
				).Scan(&ringBy, &cascadeAt)
				if err != nil {
					return 0, doctorAlertResp{}, err
				}

				var fa, sda time.Time
				err = tx.QueryRow(
					ctx,
					`UPDATE emergency_doctor_sos_cases
					    SET state = CASE WHEN state = 'OPEN' THEN 'ALERTING' ELSE state END,
					        confirmed_problem_code = COALESCE(confirmed_problem_code, $2),
					        active_attempt_id = $3,
					        first_alert_at = COALESCE(first_alert_at, now()),
					        supervisor_due_at = COALESCE(supervisor_due_at, now() + INTERVAL '60 seconds'),
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $4
					 RETURNING first_alert_at, supervisor_due_at`,
					caseID,
					req.ProblemCode,
					attemptID,
					hdrs.TenantID,
				).Scan(&fa, &sda)
				if err != nil {
					return 0, doctorAlertResp{}, err
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, caseID, "sos.doctor.alerted.v1", int64(nextNum), attemptID, hdrs.CorrelationID); err != nil {
					return 0, doctorAlertResp{}, err
				}

				return http.StatusCreated, doctorAlertResp{
					AttemptID:       attemptID,
					AttemptNumber:   nextNum,
					AttemptVersion:  1,
					RosterID:        req.RosterID,
					State:           "ALERTING",
					Reused:          false,
					RingBy:          ringBy,
					CascadeAt:       cascadeAt,
					FirstAlertAt:    fa,
					SupervisorDueAt: sda,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	h.wsHub.BroadcastEvent("sos_case:"+caseID, hdrs.TenantID, "sos.doctor.alerted.v1", body.AttemptID, nil)
	h.wsHub.BroadcastEvent("clinician:"+req.RosterID, hdrs.TenantID, "sos.doctor.alerted.v1", body.AttemptID, nil)
	middleware.WriteJSON(w, status, body)
}

type DoctorResponseRequest struct {
	AttemptID      string `json:"attempt_id"`
	AttemptVersion int    `json:"attempt_version"`
	Action         string `json:"action"` // ACCEPT | DECLINE | JOIN
}

// DoctorResponse handles atomic CAS ACCEPT, immediate DECLINE cascade, and ephemeral LiveKit JOIN.
func (h *Handler) DoctorResponse(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "CLINICIAN" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "CLINICIAN role required"))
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

	var req DoctorResponseRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if _, err := uuid.Parse(req.AttemptID); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "attempt_id must be a UUID"))
		return
	}
	if req.AttemptVersion <= 0 {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "attempt_version must be positive"))
		return
	}
	if req.Action != "ACCEPT" && req.Action != "DECLINE" && req.Action != "JOIN" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "action must be ACCEPT, DECLINE, or JOIN"))
		return
	}

	type doctorRespBody struct {
		CaseID             string     `json:"case_id"`
		AttemptID          string     `json:"attempt_id"`
		AttemptVersion     int        `json:"attempt_version"`
		Action             string     `json:"action"`
		CaseState          string     `json:"case_state"`
		LeadRoleID         *string    `json:"lead_role_id,omitempty"`
		RoomRef            *string    `json:"room_ref,omitempty"`
		ContactMode        string     `json:"contact_mode,omitempty"`
		SupervisorDueAt    *time.Time `json:"supervisor_due_at,omitempty"`
		CascadedAttemptID  *string    `json:"cascaded_attempt_id,omitempty"`
		CascadedToRosterID *string    `json:"cascaded_to_roster_id,omitempty"`
		LiveKitURL         string     `json:"livekit_url,omitempty"`
		Token              string     `json:"token,omitempty"`
		ExpiresAt          *time.Time `json:"expires_at,omitempty"`
	}

	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (int, doctorRespBody, bool, error) {
		// JOIN mints ephemeral LiveKit token outside idempotency_records!
		if req.Action == "JOIN" {
			var caseState string
			var leadRoleID, roomRef *string
			err := tx.QueryRow(
				ctx,
				`SELECT state, lead_role_id::text, room_ref
				   FROM emergency_doctor_sos_cases
				  WHERE id = $1 AND tenant_id = $2
				  FOR UPDATE`,
				caseID, hdrs.TenantID,
			).Scan(&caseState, &leadRoleID, &roomRef)
			if err != nil {
				if errors.Is(err, pgx.ErrNoRows) {
					return 0, doctorRespBody{}, false, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
				}
				return 0, doctorRespBody{}, false, err
			}
			if caseState == "CLOSED" {
				return 0, doctorRespBody{}, false, middleware.NewAppError(middleware.CodeCaseClosed, "SOS case is closed")
			}

			var pracRoleID, pracUserID string
			err = tx.QueryRow(
				ctx,
				`SELECT cer.practitioner_role_id::text, cer.practitioner_user_id::text
				   FROM sos_doctor_attempts a
				   JOIN clinician_emergency_roster cer ON cer.id = a.roster_id
				  WHERE a.id = $1 AND a.sos_case_id = $2 AND a.tenant_id = $3`,
				req.AttemptID, caseID, hdrs.TenantID,
			).Scan(&pracRoleID, &pracUserID)
			if err != nil {
				return 0, doctorRespBody{}, false, middleware.NewAppError(middleware.CodeNotFound, "Attempt not found")
			}
			if pracUserID != claims.Sub || leadRoleID == nil || *leadRoleID != pracRoleID {
				return 0, doctorRespBody{}, false, middleware.NewAppError(middleware.CodeForbidden, "Only the accepted lead clinician may join the case room")
			}

			computedRoom := "sos-" + caseID[:8]
			if roomRef != nil && *roomRef != "" {
				computedRoom = *roomRef
			}
			_, err = tx.Exec(
				ctx,
				`UPDATE emergency_doctor_sos_cases
				    SET room_ref = $2,
				        state = 'VIDEO',
				        contact_mode = 'VIDEO',
				        version = version + 1
				  WHERE id = $1 AND tenant_id = $3`,
				caseID, computedRoom, hdrs.TenantID,
			)
			if err != nil {
				return 0, doctorRespBody{}, false, err
			}

			return http.StatusOK, doctorRespBody{
				CaseID:         caseID,
				AttemptID:      req.AttemptID,
				AttemptVersion: req.AttemptVersion,
				Action:         "JOIN",
				CaseState:      "VIDEO",
				LeadRoleID:     leadRoleID,
				RoomRef:        &computedRoom,
				ContactMode:    "VIDEO",
			}, false, nil
		}

		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "SOS_DOCTOR_RESPONSE:"+caseID+":"+req.AttemptID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, doctorRespBody, error) {
				// Lock case first in deterministic order (case -> attempt -> roster) to prevent deadlocks under high concurrency.
				var caseState string
				var leadRoleID *string
				var supervisorDueAt *time.Time
				err := tx.QueryRow(
					ctx,
					`SELECT state, lead_role_id::text, supervisor_due_at
					   FROM emergency_doctor_sos_cases
					  WHERE id = $1 AND tenant_id = $2
					  FOR UPDATE`,
					caseID, hdrs.TenantID,
				).Scan(&caseState, &leadRoleID, &supervisorDueAt)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, doctorRespBody{}, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
					}
					return 0, doctorRespBody{}, err
				}
				if caseState == "CLOSED" {
					return 0, doctorRespBody{}, middleware.NewAppError(middleware.CodeCaseClosed, "SOS case is closed")
				}

				// Verify attempt exists and belongs to the calling clinician.
				var rosterID, pracUserID, curAttemptState string
				var curAttemptVer int
				err = tx.QueryRow(
					ctx,
					`SELECT a.roster_id::text, cer.practitioner_user_id::text, a.state, a.attempt_version
					   FROM sos_doctor_attempts a
					   JOIN clinician_emergency_roster cer ON cer.id = a.roster_id
					  WHERE a.id = $1 AND a.sos_case_id = $2 AND a.tenant_id = $3
					  FOR UPDATE OF a`,
					req.AttemptID, caseID, hdrs.TenantID,
				).Scan(&rosterID, &pracUserID, &curAttemptState, &curAttemptVer)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, doctorRespBody{}, middleware.NewAppError(middleware.CodeNotFound, "Doctor attempt not found")
					}
					return 0, doctorRespBody{}, err
				}
				if pracUserID != claims.Sub {
					return 0, doctorRespBody{}, middleware.NewAppError(middleware.CodeForbidden, "Attempt belongs to a different clinician")
				}

				if req.Action == "ACCEPT" {
					if leadRoleID != nil {
						return 0, doctorRespBody{}, middleware.NewConflictError("Case already claimed by another clinician lead", &curAttemptVer)
					}
					if curAttemptVer != req.AttemptVersion || (curAttemptState != "ALERTING" && curAttemptState != "RINGING") {
						return 0, doctorRespBody{}, middleware.NewConflictError(fmt.Sprintf("Attempt in %s state or stale version", curAttemptState), &curAttemptVer)
					}

					// Atomic CAS on attempt
					var newAttemptVer int
					err = tx.QueryRow(
						ctx,
						`UPDATE sos_doctor_attempts
						    SET state = 'ACCEPTED',
						        attempt_version = attempt_version + 1,
						        version = version + 1
						  WHERE id = $1 AND sos_case_id = $2 AND tenant_id = $3
						    AND attempt_version = $4 AND state IN ('ALERTING','RINGING')
						  RETURNING attempt_version`,
						req.AttemptID, caseID, hdrs.TenantID, req.AttemptVersion,
					).Scan(&newAttemptVer)
					if err != nil {
						return 0, doctorRespBody{}, middleware.NewConflictError("Lost attempt claim CAS", &curAttemptVer)
					}

					// Atomic CAS decrement on clinician roster
					var pracRoleID string
					err = tx.QueryRow(
						ctx,
						`UPDATE clinician_emergency_roster
						    SET available_slots = available_slots - 1,
						        state = CASE WHEN available_slots - 1 = 0 THEN 'IN_SOS_TRIAGE' ELSE state END,
						        revision = revision + 1,
						        version = version + 1
						  WHERE id = $1 AND tenant_id = $2 AND practitioner_user_id = $3
						    AND verified_until > now()
						    AND available_slots > 0
						    AND state = 'ON_DUTY_AVAILABLE'
						  RETURNING practitioner_role_id::text`,
						rosterID, hdrs.TenantID, claims.Sub,
					).Scan(&pracRoleID)
					if err != nil {
						return 0, doctorRespBody{}, middleware.NewConflictError("Clinician roster unavailable or expired", &curAttemptVer)
					}

					// Atomic CAS on case lead_role_id
					roomRef := "sos-" + caseID[:8]
					err = tx.QueryRow(
						ctx,
						`UPDATE emergency_doctor_sos_cases
						    SET state = 'ACCEPTED',
						        lead_role_id = $2,
						        active_attempt_id = $3,
						        room_ref = COALESCE(room_ref, $4),
						        version = version + 1
						  WHERE id = $1 AND tenant_id = $5 AND lead_role_id IS NULL AND state <> 'CLOSED'
						  RETURNING room_ref`,
						caseID, pracRoleID, req.AttemptID, roomRef, hdrs.TenantID,
					).Scan(&roomRef)
					if err != nil {
						return 0, doctorRespBody{}, middleware.NewConflictError("Case lead already assigned", &curAttemptVer)
					}

					// Mark all other open attempts on this case CLAIMED_ELSEWHERE
					_, _ = tx.Exec(
						ctx,
						`UPDATE sos_doctor_attempts
						    SET state = 'CLAIMED_ELSEWHERE',
						        attempt_version = attempt_version + 1,
						        version = version + 1
						  WHERE sos_case_id = $1 AND tenant_id = $2 AND id <> $3 AND state IN ('ALERTING','RINGING')`,
						caseID, hdrs.TenantID, req.AttemptID,
					)

					if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, caseID, "sos.triage.started.v1", int64(newAttemptVer), caseID, hdrs.CorrelationID); err != nil {
						return 0, doctorRespBody{}, err
					}

					return http.StatusOK, doctorRespBody{
						CaseID:          caseID,
						AttemptID:       req.AttemptID,
						AttemptVersion:  newAttemptVer,
						Action:          "ACCEPT",
						CaseState:       "ACCEPTED",
						LeadRoleID:      &pracRoleID,
						RoomRef:         &roomRef,
						SupervisorDueAt: supervisorDueAt,
					}, nil
				}

				// Action == DECLINE (T4B-21: immediate cascade, preserves original supervisor_due_at)
				if curAttemptVer != req.AttemptVersion || (curAttemptState != "ALERTING" && curAttemptState != "RINGING") {
					return 0, doctorRespBody{}, middleware.NewConflictError("Stale or already processed attempt decline", &curAttemptVer)
				}

				var newAttemptVer int
				err = tx.QueryRow(
					ctx,
					`UPDATE sos_doctor_attempts
					    SET state = 'DECLINED',
					        attempt_version = attempt_version + 1,
					        version = version + 1
					  WHERE id = $1 AND sos_case_id = $2 AND tenant_id = $3
					    AND attempt_version = $4 AND state IN ('ALERTING','RINGING')
					  RETURNING attempt_version`,
					req.AttemptID, caseID, hdrs.TenantID, req.AttemptVersion,
				).Scan(&newAttemptVer)
				if err != nil {
					return 0, doctorRespBody{}, middleware.NewConflictError("Attempt already declined or updated", &curAttemptVer)
				}

				// Transition case to CASCADED while preserving original supervisor_due_at.
				if leadRoleID == nil {
					_, err = tx.Exec(
						ctx,
						`UPDATE emergency_doctor_sos_cases
						    SET state = 'CASCADED',
						        version = version + 1
						  WHERE id = $1 AND tenant_id = $2 AND lead_role_id IS NULL AND state <> 'CLOSED'`,
						caseID, hdrs.TenantID,
					)
					if err != nil {
						return 0, doctorRespBody{}, err
					}
				}

				// Immediately offer next eligible on-duty specialist not yet attempted on this case.
				var nextRosterID string
				var cascadedAttemptID *string
				var cascadedToRosterID *string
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
					hdrs.TenantID, caseID,
				).Scan(&nextRosterID)
				if err == nil && nextRosterID != "" {
					var maxNum int
					_ = tx.QueryRow(ctx, `SELECT COALESCE(MAX(attempt_number), 0) FROM sos_doctor_attempts WHERE sos_case_id = $1`, caseID).Scan(&maxNum)
					nextAttemptID := uuid.NewString()
					_, insErr := tx.Exec(
						ctx,
						`INSERT INTO sos_doctor_attempts
						  (id, tenant_id, region_code, sos_case_id, attempt_number, roster_id, state, ring_by, cascade_at, attempt_version)
						 VALUES ($1, $2, $3, $4, $5, $6, 'ALERTING', now() + INTERVAL '15 seconds', now() + INTERVAL '20 seconds', 1)`,
						nextAttemptID, hdrs.TenantID, h.cfg.DataRegion, caseID, maxNum+1, nextRosterID,
					)
					if insErr == nil {
						_, _ = tx.Exec(
							ctx,
							`UPDATE emergency_doctor_sos_cases SET active_attempt_id = $2 WHERE id = $1 AND lead_role_id IS NULL`,
							caseID, nextAttemptID,
						)
						cascadedAttemptID = &nextAttemptID
						cascadedToRosterID = &nextRosterID
					}
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, caseID, "sos.doctor.cascaded.v1", int64(newAttemptVer), req.AttemptID, hdrs.CorrelationID); err != nil {
					return 0, doctorRespBody{}, err
				}

				return http.StatusOK, doctorRespBody{
					CaseID:             caseID,
					AttemptID:          req.AttemptID,
					AttemptVersion:     newAttemptVer,
					Action:             "DECLINE",
					CaseState:          "CASCADED",
					SupervisorDueAt:    supervisorDueAt,
					CascadedAttemptID:  cascadedAttemptID,
					CascadedToRosterID: cascadedToRosterID,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if req.Action == "JOIN" && body.RoomRef != nil {
		// Mint fresh 5-minute LiveKit token outside idempotency_records!
		lkToken, tokErr := mintLiveKitToken(h.cfg.LiveKitAPIKey, h.cfg.LiveKitAPISecret, *body.RoomRef, claims.Sub, 5*time.Minute)
		if tokErr != nil {
			middleware.WriteError(w, hdrs.CorrelationID, tokErr)
			return
		}
		exp := time.Now().UTC().Add(5 * time.Minute)
		body.LiveKitURL = h.cfg.LiveKitURL
		body.Token = lkToken
		body.ExpiresAt = &exp
	}

	if req.Action == "ACCEPT" {
		h.wsHub.BroadcastEvent("sos_case:"+caseID, hdrs.TenantID, "sos.triage.started.v1", caseID, nil)
	} else if req.Action == "DECLINE" {
		h.wsHub.BroadcastEvent("sos_case:"+caseID, hdrs.TenantID, "sos.doctor.cascaded.v1", caseID, nil)
		if body.CascadedToRosterID != nil && body.CascadedAttemptID != nil {
			h.wsHub.BroadcastEvent("clinician:"+*body.CascadedToRosterID, hdrs.TenantID, "sos.doctor.alerted.v1", *body.CascadedAttemptID, nil)
		}
	}

	middleware.WriteJSON(w, status, body)
}

type MediaCheckRequest struct {
	Channel             string  `json:"channel"` // VIDEO | AUDIO
	Status              string  `json:"status"`  // OK | FAILED
	ConsecutiveFailures int     `json:"consecutive_failures,omitempty"`
	AudioOutageSeconds  int     `json:"audio_outage_seconds,omitempty"`
	GapReason           *string `json:"gap_reason,omitempty"`
}

// MediaCheck handles video->audio (2 fails) and audio->PSTN masked bridge (5s fail) or DESK_TAKEOVER if no callback (T4B-02, T4B-17).
func (h *Handler) MediaCheck(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req MediaCheckRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if req.Channel != "VIDEO" && req.Channel != "AUDIO" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "channel must be VIDEO or AUDIO"))
		return
	}
	if req.Status != "OK" && req.Status != "FAILED" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "status must be OK or FAILED"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		_, actorRole, err := h.authorizeCallerOrStaff(ctx, tx, r, claims, caseID, hdrs.TenantID, true)
		if err != nil {
			return nil, err
		}

		var caseState, contactMode string
		var leadRoleID *string
		var callbackEnc []byte
		err = tx.QueryRow(
			ctx,
			`SELECT state, contact_mode, lead_role_id::text, callback_phone_enc
			   FROM emergency_doctor_sos_cases
			  WHERE id = $1 AND tenant_id = $2
			  FOR UPDATE`,
			caseID, hdrs.TenantID,
		).Scan(&caseState, &contactMode, &leadRoleID, &callbackEnc)
		if err != nil {
			return nil, err
		}
		if caseState == "CLOSED" {
			return nil, middleware.NewAppError(middleware.CodeCaseClosed, "SOS case is closed")
		}

		var actorPtr *string
		if actorID != "" {
			actorPtr = &actorID
		}

		if req.Status == "OK" {
			_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_CHECK_OK", "ALLOW", hdrs.CorrelationID)
			return map[string]any{
				"case_id":                  caseID,
				"state":                    caseState,
				"contact_mode":             contactMode,
				"lead_preserved":           leadRoleID != nil,
				"direct_emergency_numbers": []string{"112", "108"},
			}, nil
		}

		if req.Channel == "VIDEO" {
			_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_CHECK_VIDEO_FAIL", "ALLOW", hdrs.CorrelationID)
			var failCount int
			_ = tx.QueryRow(
				ctx,
				`SELECT COUNT(*)
				   FROM access_events
				  WHERE tenant_id = $1 AND resource_type = 'SOS_MEDIA' AND resource_id = $2
				    AND action = 'MEDIA_CHECK_VIDEO_FAIL'
				    AND occurred_at > now() - INTERVAL '5 minutes'`,
				hdrs.TenantID, caseID,
			).Scan(&failCount)
			if req.ConsecutiveFailures > failCount {
				failCount = req.ConsecutiveFailures
			}
			if failCount >= 2 {
				_, err = tx.Exec(
					ctx,
					`UPDATE emergency_doctor_sos_cases
					    SET contact_mode = 'AUDIO',
					        state = CASE WHEN state IN ('OPEN','ALERTING','RINGING','CASCADED','ACCEPTED','VIDEO') THEN 'AUDIO' ELSE state END,
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2`,
					caseID, hdrs.TenantID,
				)
				if err != nil {
					return nil, err
				}
				_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_GAP_AUDIO_DEGRADED", "ALLOW", hdrs.CorrelationID)
				return map[string]any{
					"case_id":                  caseID,
					"state":                    "AUDIO",
					"contact_mode":             "AUDIO",
					"video_failures":           failCount,
					"lead_preserved":           leadRoleID != nil,
					"gap_documented":           true,
					"direct_emergency_numbers": []string{"112", "108"},
				}, nil
			}
			return map[string]any{
				"case_id":                  caseID,
				"state":                    caseState,
				"contact_mode":             contactMode,
				"video_failures":           failCount,
				"lead_preserved":           leadRoleID != nil,
				"direct_emergency_numbers": []string{"112", "108"},
			}, nil
		}

		// Channel == AUDIO & FAILED
		_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_CHECK_AUDIO_FAIL", "ALLOW", hdrs.CorrelationID)
		var audioFailCount int
		_ = tx.QueryRow(
			ctx,
			`SELECT COUNT(*)
			   FROM access_events
			  WHERE tenant_id = $1 AND resource_type = 'SOS_MEDIA' AND resource_id = $2
			    AND action = 'MEDIA_CHECK_AUDIO_FAIL'
			    AND occurred_at > now() - INTERVAL '5 minutes'`,
			hdrs.TenantID, caseID,
		).Scan(&audioFailCount)

		if req.AudioOutageSeconds >= 5 || audioFailCount >= 2 {
			if len(callbackEnc) > 0 {
				partyARef := "case:" + caseID
				partyBRef := "desk:" + caseID
				if leadRoleID != nil {
					partyBRef = "lead:" + *leadRoleID
				}
				bridgeID, bErr := h.telephony.OpenMaskedBridge(ctx, caseID, partyARef, partyBRef)
				if bErr != nil {
					return nil, bErr
				}
				_, err = tx.Exec(
					ctx,
					`UPDATE emergency_doctor_sos_cases
					    SET contact_mode = 'PSTN_BRIDGE',
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2`,
					caseID, hdrs.TenantID,
				)
				if err != nil {
					return nil, err
				}
				_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_GAP_PSTN_BRIDGE", "ALLOW", hdrs.CorrelationID)
				_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, actorPtr, "SOS_MEDIA_GAP_PSTN", "ALLOW", caseID)
				return map[string]any{
					"case_id":                  caseID,
					"state":                    caseState,
					"contact_mode":             "PSTN_BRIDGE",
					"bridge_id":                bridgeID,
					"lead_preserved":           leadRoleID != nil,
					"gap_documented":           true,
					"direct_emergency_numbers": []string{"112", "108"},
				}, nil
			}

			// T4B-17: Unreachable caller (no callback available) -> keep case open, alert staffed desk, keep transport live.
			_, err = tx.Exec(
				ctx,
				`UPDATE emergency_doctor_sos_cases
				    SET contact_mode = 'DESK_TAKEOVER',
				        is_supervised = true,
				        state = CASE WHEN state <> 'HANDOVER' THEN 'SUPERVISED' ELSE state END,
				        version = version + 1
				  WHERE id = $1 AND tenant_id = $2`,
				caseID, hdrs.TenantID,
			)
			if err != nil {
				return nil, err
			}
			_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, actorPtr, actorRole, nil, nil, "SOS_MEDIA", caseID, "MEDIA_GAP_NO_CALLBACK_DESK_TAKEOVER", "ALLOW", hdrs.CorrelationID)
			_ = events.RecordICTAudit(ctx, tx, hdrs.TenantID, hdrs.CorrelationID, actorPtr, "SOS_DESK_TAKEOVER_NO_CALLBACK", "ALLOW", caseID)
			return map[string]any{
				"case_id":                  caseID,
				"state":                    "SUPERVISED",
				"contact_mode":             "DESK_TAKEOVER",
				"case_preserved_open":      true,
				"desk_alerted":             true,
				"gap_documented":           true,
				"direct_emergency_numbers": []string{"112", "108"},
			}, nil
		}

		return map[string]any{
			"case_id":                  caseID,
			"state":                    caseState,
			"contact_mode":             contactMode,
			"audio_failures":           audioFailCount,
			"direct_emergency_numbers": []string{"112", "108"},
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

// StartHandover sets handover_ref and starts the +30s ER acknowledgement escalation timer.
func (h *Handler) StartHandover(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "CLINICIAN" && claims.Role != "HOSPITAL_STAFF" && claims.Role != "FIELD_PARTNER" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "Clinician, hospital staff, or paramedic role required"))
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

	type handoverReq struct {
		HandoverRef *string `json:"handover_ref,omitempty"`
	}
	var req handoverReq
	if r.ContentLength > 0 {
		if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, err)
			return
		}
	}

	handoverID := uuid.NewString()
	if req.HandoverRef != nil {
		if _, err := uuid.Parse(*req.HandoverRef); err != nil {
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "handover_ref must be UUID"))
			return
		}
		handoverID = *req.HandoverRef
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var curState string
		err := tx.QueryRow(ctx, `SELECT state FROM emergency_doctor_sos_cases WHERE id = $1 AND tenant_id = $2 FOR UPDATE`, caseID, hdrs.TenantID).Scan(&curState)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
			}
			return nil, err
		}
		if curState == "CLOSED" {
			return nil, middleware.NewAppError(middleware.CodeCaseClosed, "SOS case is closed")
		}

		var ackDue time.Time
		var hRef string
		err = tx.QueryRow(
			ctx,
			`UPDATE emergency_doctor_sos_cases
			    SET state = 'HANDOVER',
			        handover_ref = COALESCE(handover_ref, $2),
			        handover_ack_due_at = COALESCE(handover_ack_due_at, now() + INTERVAL '30 seconds'),
			        version = version + 1
			  WHERE id = $1 AND tenant_id = $3
			  RETURNING handover_ref::text, handover_ack_due_at`,
			caseID, handoverID, hdrs.TenantID,
		).Scan(&hRef, &ackDue)
		if err != nil {
			return nil, err
		}
		return map[string]any{
			"case_id":             caseID,
			"state":               "HANDOVER",
			"handover_ref":        hRef,
			"handover_ack_due_at": ackDue,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

// AckHandover records ER acknowledgement (stops +30s ER escalation timer).
func (h *Handler) AckHandover(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
	claims, err := middleware.ExtractRequiredClaims(r, h.cfg.JWTAccessSecret)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}
	if claims.Role != "HOSPITAL_STAFF" && claims.Role != "CLINICIAN" {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeForbidden, "Hospital staff or clinician required"))
		return
	}
	hdrs, err := middleware.ParseMutatingHeaders(r)
	if err != nil {
		middleware.WriteError(w, "", err)
		return
	}

	out, err := db.WithTenantTx(r.Context(), h.pool, hdrs.TenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var ackAt time.Time
		err := tx.QueryRow(
			ctx,
			`UPDATE emergency_doctor_sos_cases
			    SET er_acknowledged_at = COALESCE(er_acknowledged_at, now()),
			        version = version + 1
			  WHERE id = $1 AND tenant_id = $2 AND state <> 'CLOSED'
			  RETURNING er_acknowledged_at`,
			caseID, hdrs.TenantID,
		).Scan(&ackAt)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "Active SOS case not found")
			}
			return nil, err
		}
		return map[string]any{
			"case_id":            caseID,
			"acknowledged":       true,
			"er_acknowledged_at": ackAt,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

type ConsentShareRequest struct {
	Mode               string   `json:"mode"` // REQUEST | GRANT | REVOKE
	Categories         []string `json:"categories,omitempty"`
	PractitionerRoleID *string  `json:"practitioner_role_id,omitempty"`
	EncounterID        *string  `json:"encounter_id,omitempty"`
	Scopes             []string `json:"scopes,omitempty"`
	ExpiresAt          *string  `json:"expires_at,omitempty"`
	GrantID            *string  `json:"grant_id,omitempty"`
}

// ConsentShare handles lead-only REQUEST, named-recipient GRANT (blocking BOOK-only proxy overreach), and immediate REVOKE_CLEAR.
func (h *Handler) ConsentShare(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req ConsentShareRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if req.Mode != "REQUEST" && req.Mode != "GRANT" && req.Mode != "REVOKE" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "mode must be REQUEST, GRANT, or REVOKE"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}

	type consentShareResp struct {
		Mode             string     `json:"mode"`
		CaseID           string     `json:"case_id"`
		GrantID          *string    `json:"grant_id,omitempty"`
		GrantVersion     *int       `json:"grant_version,omitempty"`
		SubjectMemberID  *string    `json:"subject_member_id,omitempty"`
		GranteeRoleID    *string    `json:"grantee_role_id,omitempty"`
		LeadRoleID       *string    `json:"lead_role_id,omitempty"`
		Categories       []string   `json:"categories,omitempty"`
		RevokedAt        *time.Time `json:"revoked_at,omitempty"`
		WSStreamsCleared int        `json:"ws_streams_cleared,omitempty"`
	}

	var revokedSubjectID string
	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (int, consentShareResp, bool, error) {
		var caseState string
		var leadRoleID, patientMemberID *string
		var receiptHash string
		err := tx.QueryRow(
			ctx,
			`SELECT state, lead_role_id::text, patient_member_id::text, case_receipt_hash
			   FROM emergency_doctor_sos_cases
			  WHERE id = $1 AND tenant_id = $2
			  FOR UPDATE`,
			caseID, hdrs.TenantID,
		).Scan(&caseState, &leadRoleID, &patientMemberID, &receiptHash)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
			}
			return 0, consentShareResp{}, false, err
		}

		if req.Mode == "REQUEST" {
			if claims == nil || claims.Role != "CLINICIAN" {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeForbidden, "Lead clinician authentication required")
			}
			if len(req.Categories) == 0 {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "categories must be non-empty")
			}
			var clinicianRoleID string
			err := tx.QueryRow(
				ctx,
				`SELECT practitioner_role_id::text FROM clinician_emergency_roster WHERE practitioner_user_id = $1 AND tenant_id = $2 LIMIT 1`,
				claims.Sub, hdrs.TenantID,
			).Scan(&clinicianRoleID)
			if err != nil || leadRoleID == nil || *leadRoleID != clinicianRoleID {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeForbidden, "Only the accepted case lead clinician can request emergency Twin sharing")
			}

			_ = events.RecordAccessEvent(ctx, tx, hdrs.TenantID, &claims.Sub, claims.Role, patientMemberID, nil, "SOS_CONSENT", caseID, "REQUEST_SHARE", "ALLOW", hdrs.CorrelationID)
			return http.StatusAccepted, consentShareResp{
				Mode:       "REQUEST",
				CaseID:     caseID,
				LeadRoleID: leadRoleID,
				Categories: req.Categories,
			}, false, nil
		}

		// Verify patient / EMERGENCY_SHARE owner authorization (blocks BOOK-only proxies T4B-19!)
		authorizeShareOwner := func(memberID *string) (string, string, error) {
			receipt := strings.TrimSpace(r.Header.Get("X-Case-Receipt"))
			if claims == nil {
				if receipt != "" && middleware.VerifyCaseReceiptConstantTime(receipt, receiptHash) && memberID != nil {
					return "receipt:" + caseID, *memberID, nil
				}
				return "", "", middleware.NewAppError(middleware.CodeUnauthorized, "Authentication or valid X-Case-Receipt required")
			}
			// If authenticated, strictly verify patient/primary-owner OR active EMERGENCY_SHARE scope (BOOK-only -> 403!).
			if memberID != nil {
				var isOwnerOrEmergency bool
				err := tx.QueryRow(
					ctx,
					`SELECT (
					   fm.user_id = $2
					   OR f.primary_user_id = $2
					   OR EXISTS (
					     SELECT 1 FROM consent_grants cg
					      WHERE cg.tenant_id = $3
					        AND cg.subject_member_id = fm.id
					        AND cg.grantee_actor_id = $2
					        AND cg.revoked_at IS NULL
					        AND cg.starts_at <= now()
					        AND cg.expires_at > now()
					        AND 'EMERGENCY_SHARE' = ANY(cg.scopes)
					   )
					 )
					   FROM family_members fm
					   JOIN families f ON f.id = fm.family_id
					  WHERE fm.id = $1 AND fm.tenant_id = $3`,
					*memberID, claims.Sub, hdrs.TenantID,
				).Scan(&isOwnerOrEmergency)
				if err != nil || !isOwnerOrEmergency {
					return "", "", middleware.NewAppError(middleware.CodeForbidden, "EMERGENCY_SHARE or primary patient ownership required; booking-only proxy cannot manage Twin consent")
				}
				return claims.Sub, *memberID, nil
			}
			var ownMemberID string
			err := tx.QueryRow(
				ctx,
				`SELECT fm.id::text
				   FROM family_members fm
				   JOIN families f ON f.id = fm.family_id
				  WHERE fm.tenant_id = $1 AND (fm.user_id = $2 OR f.primary_user_id = $2)
				  ORDER BY (fm.relationship = 'SELF') DESC, fm.created_at ASC
				  LIMIT 1`,
				hdrs.TenantID, claims.Sub,
			).Scan(&ownMemberID)
			if err != nil {
				return "", "", middleware.NewAppError(middleware.CodeForbidden, "No family member owned by actor for Twin consent")
			}
			return claims.Sub, ownMemberID, nil
		}

		if req.Mode == "GRANT" {
			if req.PractitionerRoleID == nil || req.EncounterID == nil || len(req.Scopes) == 0 || req.ExpiresAt == nil {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "GRANT requires practitioner_role_id, encounter_id, scopes, and expires_at")
			}
			if _, err := uuid.Parse(*req.PractitionerRoleID); err != nil {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "practitioner_role_id must be UUID")
			}
			if _, err := uuid.Parse(*req.EncounterID); err != nil {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "encounter_id must be UUID")
			}
			expTime, err := time.Parse(time.RFC3339, *req.ExpiresAt)
			if err != nil || !expTime.After(time.Now().UTC()) {
				return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "expires_at must be a future RFC3339 timestamp")
			}

			actorScope, subjectMemberID, authErr := authorizeShareOwner(patientMemberID)
			if authErr != nil {
				return 0, consentShareResp{}, false, authErr
			}

			// T4B-22: If a different backup doctor already accepted as lead, DO NOT activate grant for backup; prompt for the new named recipient!
			if leadRoleID != nil && *leadRoleID != *req.PractitionerRoleID {
				appErr := middleware.NewConflictError("Lead clinician changed after retarget; prompt patient for the new named recipient", nil)
				appErr.Extra = map[string]any{
					"requires_reprompt":   true,
					"active_lead_role_id": *leadRoleID,
					"staged_grantee_role": *req.PractitionerRoleID,
				}
				return 0, consentShareResp{}, false, appErr
			}

			return middleware.RunWithIdempotency(
				ctx, tx, hdrs.TenantID, actorScope, "SOS_CONSENT_GRANT:"+caseID, hdrs.IdempotencyKey, req,
				func(ctx context.Context) (int, consentShareResp, error) {
					var granteeUserID string
					err := tx.QueryRow(
						ctx,
						`SELECT practitioner_user_id::text
						   FROM clinician_emergency_roster
						  WHERE practitioner_role_id = $1 AND tenant_id = $2
						  LIMIT 1`,
						*req.PractitionerRoleID, hdrs.TenantID,
					).Scan(&granteeUserID)
					if err != nil {
						return 0, consentShareResp{}, middleware.NewAppError(middleware.CodeNotFound, "Named practitioner_role_id not found in roster")
					}

					grantID := uuid.NewString()
					canonBytes, _ := json.Marshal(map[string]any{
						"grant_id":             grantID,
						"case_id":              caseID,
						"subject_member_id":    subjectMemberID,
						"practitioner_role_id": *req.PractitionerRoleID,
						"encounter_id":         *req.EncounterID,
						"scopes":               req.Scopes,
						"expires_at":           expTime.UTC().Format(time.RFC3339Nano),
					})
					digest := sha256.Sum256(canonBytes)
					env, err := h.pqc.SignTx(ctx, digest[:])
					if err != nil {
						return 0, consentShareResp{}, err
					}
					sigID := uuid.NewString()
					_, err = tx.Exec(
						ctx,
						`INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
						 VALUES ($1, $2, 'SOS_CONSENT_GRANT', $3, $4, $5, $6, $7)`,
						sigID, hdrs.TenantID, grantID, env.Algorithm, env.KeyVersion, hex.EncodeToString(digest[:]), env.SignatureB64,
					)
					if err != nil {
						return 0, consentShareResp{}, err
					}

					_, err = tx.Exec(
						ctx,
						`INSERT INTO consent_grants
						  (id, tenant_id, subject_member_id, grantee_actor_id, grantee_role_id, case_id, encounter_id,
						   purpose, scopes, expires_at, nominee_status, notice_version, sig_algorithm, signature_ref)
						 VALUES ($1, $2, $3, $4, $5, $6, $7, 'EMERGENCY_SOS_TRIAGE', $8, $9, 'NONE', 'v1.0-sos', $10, $11)`,
						grantID, hdrs.TenantID, subjectMemberID, granteeUserID, *req.PractitionerRoleID, caseID, *req.EncounterID,
						req.Scopes, expTime.UTC(), env.Algorithm, sigID,
					)
					if err != nil {
						return 0, consentShareResp{}, err
					}

					// Link patient_member_id onto case if previously unset.
					if patientMemberID == nil {
						_, _ = tx.Exec(
							ctx,
							`UPDATE emergency_doctor_sos_cases SET patient_member_id = $2 WHERE id = $1 AND patient_member_id IS NULL`,
							caseID, subjectMemberID,
						)
					}

					if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, grantID, "consent.granted.v1", 1, grantID, hdrs.CorrelationID); err != nil {
						return 0, consentShareResp{}, err
					}

					ver := 1
					return http.StatusCreated, consentShareResp{
						Mode:            "GRANT",
						CaseID:          caseID,
						GrantID:         &grantID,
						GrantVersion:    &ver,
						SubjectMemberID: &subjectMemberID,
						GranteeRoleID:   req.PractitionerRoleID,
					}, nil
				},
			)
		}

		// Mode == REVOKE
		if req.GrantID == nil {
			return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "REVOKE requires grant_id")
		}
		if _, err := uuid.Parse(*req.GrantID); err != nil {
			return 0, consentShareResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "grant_id must be UUID")
		}
		actorScope, _, authErr := authorizeShareOwner(patientMemberID)
		if authErr != nil {
			return 0, consentShareResp{}, false, authErr
		}

		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, actorScope, "SOS_CONSENT_REVOKE:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, consentShareResp, error) {
				var subjID string
				var grantVer int
				var revokedAt time.Time
				err := tx.QueryRow(
					ctx,
					`UPDATE consent_grants
					    SET revoked_at = COALESCE(revoked_at, now()),
					        grant_version = grant_version + 1,
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $2 AND case_id = $3
					  RETURNING subject_member_id::text, grant_version, revoked_at`,
					*req.GrantID, hdrs.TenantID, caseID,
				).Scan(&subjID, &grantVer, &revokedAt)
				if err != nil {
					if errors.Is(err, pgx.ErrNoRows) {
						return 0, consentShareResp{}, middleware.NewAppError(middleware.CodeNotFound, "Consent grant not found for SOS case")
					}
					return 0, consentShareResp{}, err
				}
				revokedSubjectID = subjID

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, *req.GrantID, "consent.revoked.v1", int64(grantVer), *req.GrantID, hdrs.CorrelationID); err != nil {
					return 0, consentShareResp{}, err
				}

				return http.StatusOK, consentShareResp{
					Mode:            "REVOKE",
					CaseID:          caseID,
					GrantID:         req.GrantID,
					GrantVersion:    &grantVer,
					SubjectMemberID: &subjID,
					RevokedAt:       &revokedAt,
				}, nil
			},
		)
	})
	if err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	if req.Mode == "REVOKE" {
		// INV-08: Immediately emit REVOKE_CLEAR & close active clinical WS streams while keeping ambulance dispatch active!
		cleared := h.wsHub.RevokeMemberStreams(hdrs.TenantID, revokedSubjectID, caseID)
		body.WSStreamsCleared = cleared
	}
	middleware.WriteJSON(w, status, body)
}

// GetClinicalEvidence enforces live consent_grants evaluation on every read (INV-08, T4B-04, T4B-09, T4B-22).
func (h *Handler) GetClinicalEvidence(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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

	out, err := db.WithTenantTx(r.Context(), h.pool, tenantID, claims.Sub, func(ctx context.Context, tx pgx.Tx) (map[string]any, error) {
		var patientMemberID *string
		err := tx.QueryRow(
			ctx,
			`SELECT patient_member_id::text
			   FROM emergency_doctor_sos_cases
			  WHERE id = $1 AND tenant_id = $2`,
			caseID, tenantID,
		).Scan(&patientMemberID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return nil, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
			}
			return nil, err
		}
		if patientMemberID == nil {
			_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, nil, nil, "SOS_CLINICAL_EVIDENCE", caseID, "READ", "DENY", corrID)
			return nil, middleware.NewAppError(middleware.CodeForbidden, "No patient Twin linked or shared on this SOS case")
		}

		// Live grant evaluation strictly matching grantee_role_id + grantee_actor_id + revoked_at IS NULL + expires_at > now().
		var grantID string
		var scopes []string
		if claims.Role == "CLINICIAN" {
			var clinicianRoleID string
			if err := tx.QueryRow(
				ctx,
				`SELECT practitioner_role_id::text FROM clinician_emergency_roster WHERE practitioner_user_id = $1 AND tenant_id = $2 LIMIT 1`,
				claims.Sub, tenantID,
			).Scan(&clinicianRoleID); err != nil {
				_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, patientMemberID, nil, "SOS_CLINICAL_EVIDENCE", caseID, "READ", "DENY", corrID)
				return nil, middleware.NewAppError(middleware.CodeForbidden, "Clinician role not registered in emergency roster")
			}

			err = tx.QueryRow(
				ctx,
				`SELECT id::text, scopes
				   FROM consent_grants
				  WHERE tenant_id = $1
				    AND subject_member_id = $2
				    AND case_id = $3
				    AND grantee_role_id = $4
				    AND (grantee_actor_id IS NULL OR grantee_actor_id = $5)
				    AND revoked_at IS NULL
				    AND starts_at <= now()
				    AND expires_at > now()
				    AND ('EMERGENCY_SHARE' = ANY(scopes) OR 'VIEW' = ANY(scopes))
				    AND nominee_status IN ('NONE', 'ACTIVE')
				  ORDER BY grant_version DESC, created_at DESC
				  LIMIT 1`,
				tenantID, *patientMemberID, caseID, clinicianRoleID, claims.Sub,
			).Scan(&grantID, &scopes)
			if err != nil {
				_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, patientMemberID, nil, "SOS_CLINICAL_EVIDENCE", caseID, "READ", "DENY", corrID)
				appErr := middleware.NewAppError(middleware.CodeForbidden, "Active named-recipient consent grant missing, revoked, or expired")
				appErr.Extra = map[string]any{"requires_reprompt": true}
				return nil, appErr
			}
		} else {
			var isOwner bool
			_ = tx.QueryRow(
				ctx,
				`SELECT (fm.user_id = $2 OR f.primary_user_id = $2)
				   FROM family_members fm JOIN families f ON f.id = fm.family_id
				  WHERE fm.id = $1 AND fm.tenant_id = $3`,
				*patientMemberID, claims.Sub, tenantID,
			).Scan(&isOwner)
			if !isOwner {
				_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, patientMemberID, nil, "SOS_CLINICAL_EVIDENCE", caseID, "READ", "DENY", corrID)
				return nil, middleware.NewAppError(middleware.CodeForbidden, "Active consent required")
			}
		}

		var grantPtr *string
		if grantID != "" {
			grantPtr = &grantID
		}
		_ = events.RecordAccessEvent(ctx, tx, tenantID, &claims.Sub, claims.Role, patientMemberID, grantPtr, "SOS_CLINICAL_EVIDENCE", caseID, "READ", "ALLOW", corrID)

		var fullName string
		_ = tx.QueryRow(ctx, `SELECT full_name FROM family_members WHERE id = $1`, *patientMemberID).Scan(&fullName)
		var bloodGroup *string
		var allergies, highAlertMeds, implants []string
		_ = tx.QueryRow(
			ctx,
			`SELECT blood_group, severe_allergies, high_alert_meds, implants
			   FROM emergency_qr_cards
			  WHERE member_id = $1 AND revoked_at IS NULL`,
			*patientMemberID,
		).Scan(&bloodGroup, &allergies, &highAlertMeds, &implants)

		return map[string]any{
			"case_id":           caseID,
			"subject_member_id": *patientMemberID,
			"grant_id":          grantID,
			"scopes":            scopes,
			"member_name":       fullName,
			"blood_group":       bloodGroup,
			"severe_allergies":  allergies,
			"high_alert_meds":   highAlertMeds,
			"implants":          implants,
		}, nil
	})
	if err != nil {
		middleware.WriteError(w, corrID, err)
		return
	}
	middleware.WriteJSON(w, http.StatusOK, out)
}

type SosAmbulanceRequest struct {
	ActorKind             string         `json:"actor_kind"` // CALLER | CLINICIAN
	Pickup                *GeoPointInput `json:"pickup,omitempty"`
	Landmark              *string        `json:"landmark,omitempty"`
	PreferredHospitalID   *string        `json:"preferred_hospital_id,omitempty"`
	Revision              *int           `json:"revision,omitempty"`
	PriorRevision         *int           `json:"prior_revision,omitempty"`
	FleetClass            *string        `json:"fleet_class,omitempty"`
	Equipment             []string       `json:"equipment,omitempty"`
	Acuity                *string        `json:"acuity,omitempty"`
	Notes                 *string        `json:"notes,omitempty"`
	DestinationHospitalID *string        `json:"destination_hospital_id,omitempty"`
	UnitCode              *string        `json:"unit_code,omitempty"`
	SignatureRef          *string        `json:"signature_ref,omitempty"`
	SignedAt              *string        `json:"signed_at,omitempty"`
}

// BuildAnnotationCanonicalDigest computes the deterministic SHA-256 digest verified by ML-DSA-65 (INV-03, INV-11, T4B-18).
func BuildAnnotationCanonicalDigest(
	caseID string,
	revision int,
	priorRevision int,
	fleetClass string,
	equipment []string,
	acuity string,
	notes string,
	destHospitalID string,
	unitCode string,
	signedAt string,
) []byte {
	eqCopy := append([]string(nil), equipment...)
	if eqCopy == nil {
		eqCopy = []string{}
	}
	payload := struct {
		CaseID                string   `json:"case_id"`
		Revision              int      `json:"revision"`
		PriorRevision         int      `json:"prior_revision"`
		FleetClass            string   `json:"fleet_class"`
		Equipment             []string `json:"equipment"`
		Acuity                string   `json:"acuity"`
		Notes                 string   `json:"notes"`
		DestinationHospitalID string   `json:"destination_hospital_id"`
		UnitCode              string   `json:"unit_code"`
		SignedAt              string   `json:"signed_at"`
	}{
		CaseID:                caseID,
		Revision:              revision,
		PriorRevision:         priorRevision,
		FleetClass:            fleetClass,
		Equipment:             eqCopy,
		Acuity:                acuity,
		Notes:                 notes,
		DestinationHospitalID: destHospitalID,
		UnitCode:              unitCode,
		SignedAt:              signedAt,
	}
	raw, _ := json.Marshal(payload)
	sum := sha256.Sum256(raw)
	return sum[:]
}

var (
	fleetOrder = map[string]int{
		"WHEELCHAIR": 0,
		"BLS":        1,
		"ALS":        2,
		"ICU":        3,
		"CARDIAC":    3,
		"NICU_PICU":  3,
		"AIR":        4,
	}
	acuityOrder = map[string]int{
		"LOW":           1,
		"MINOR":         1,
		"ROUTINE":       1,
		"MODERATE":      2,
		"URGENT":        2,
		"HIGH":          3,
		"EMERGENT":      3,
		"CRITICAL":      4,
		"RESUSCITATION": 4,
		"CODE_RED":      4,
	}
)

// ValidateNoSilentDowngrade enforces INV-03 non-downgrade across fleet_class, distinct CARDIAC/NICU_PICU sets, equipment, and acuity.
func ValidateNoSilentDowngrade(priorFleet, newFleet string, priorEq, newEq []string, priorAcuity, newAcuity string) error {
	if priorFleet != "" {
		// CARDIAC and NICU_PICU are strictly distinct specialty capability sets.
		if priorFleet == "CARDIAC" && newFleet != "CARDIAC" && newFleet != "AIR" {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, "Cannot silently downgrade or convert CARDIAC capability set")
		}
		if priorFleet == "NICU_PICU" && newFleet != "NICU_PICU" && newFleet != "AIR" {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, "Cannot silently downgrade or convert NICU_PICU capability set")
		}
		if fleetOrder[newFleet] < fleetOrder[priorFleet] {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Cannot silently downgrade fleet_class from %s to %s", priorFleet, newFleet))
		}
	}

	newEqSet := make(map[string]bool, len(newEq))
	for _, eq := range newEq {
		newEqSet[strings.ToUpper(strings.TrimSpace(eq))] = true
	}
	for _, peq := range priorEq {
		norm := strings.ToUpper(strings.TrimSpace(peq))
		if norm != "" && !newEqSet[norm] {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Cannot silently drop unresolved equipment requirement %q", peq))
		}
	}

	if priorAcuity != "" {
		pRank, ok1 := acuityOrder[strings.ToUpper(strings.TrimSpace(priorAcuity))]
		nRank, ok2 := acuityOrder[strings.ToUpper(strings.TrimSpace(newAcuity))]
		if ok1 && ok2 && nRank < pRank {
			return middleware.NewAppError(middleware.CodeDomainRuleViolation, fmt.Sprintf("Cannot silently downgrade clinical acuity from %s to %s", priorAcuity, newAcuity))
		}
	}
	return nil
}

// RequestOrAnnotateAmbulance serializes CALLER and CLINICIAN intents into one dispatch per (tenant_id, sos_case_id) (INV-02, INV-03).
func (h *Handler) RequestOrAnnotateAmbulance(w http.ResponseWriter, r *http.Request) {
	caseID := chi.URLParam(r, "case_id")
	if _, err := uuid.Parse(caseID); err != nil {
		middleware.WriteError(w, "", middleware.NewAppError(middleware.CodeValidationError, "Invalid case_id"))
		return
	}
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
	if claims != nil && claims.TenantID != hdrs.TenantID {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeForbidden, "Tenant scope mismatch"))
		return
	}

	var req SosAmbulanceRequest
	if _, err := middleware.DecodeStrictJSON(r, &req); err != nil {
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}
	if req.ActorKind != "CALLER" && req.ActorKind != "CLINICIAN" {
		middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeValidationError, "actor_kind must be CALLER or CLINICIAN"))
		return
	}

	actorID := ""
	if claims != nil {
		actorID = claims.Sub
	}

	type ambulanceResp struct {
		DispatchID               string    `json:"dispatch_id"`
		CaseID                   string    `json:"case_id"`
		State                    string    `json:"state"`
		LatestAnnotationRevision int       `json:"latest_annotation_revision"`
		AnnotationID             *string   `json:"annotation_id,omitempty"`
		FleetClass               *string   `json:"fleet_class,omitempty"`
		CrewEscalationDueAt      time.Time `json:"crew_escalation_due_at"`
		DirectEmergencyNumbers   []string  `json:"direct_emergency_numbers"`
	}

	var errSigInvalid = errors.New("invalid_mldsa65_signature")

	var destHospitalBroadcast string
	status, body, _, err := db.WithTenantIdemTx(r.Context(), h.pool, hdrs.TenantID, actorID, func(ctx context.Context, tx pgx.Tx) (int, ambulanceResp, bool, error) {
		var caseState string
		var leadRoleID *string
		err := tx.QueryRow(
			ctx,
			`SELECT state, lead_role_id::text
			   FROM emergency_doctor_sos_cases
			  WHERE id = $1 AND tenant_id = $2
			  FOR UPDATE`,
			caseID, hdrs.TenantID,
		).Scan(&caseState, &leadRoleID)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeNotFound, "SOS case not found")
			}
			return 0, ambulanceResp{}, false, err
		}
		if caseState == "CLOSED" {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeCaseClosed, "Terminal CLOSED case rejects ambulance retries")
		}

		if req.ActorKind == "CALLER" {
			if err := validateGeoPoint(req.Pickup); err != nil {
				return 0, ambulanceResp{}, false, err
			}
			actorScope, _, authErr := h.authorizeCallerOrStaff(ctx, tx, r, claims, caseID, hdrs.TenantID, true)
			if authErr != nil {
				return 0, ambulanceResp{}, false, authErr
			}

			return middleware.RunWithIdempotency(
				ctx, tx, hdrs.TenantID, actorScope, "SOS_AMBULANCE_CALLER:"+caseID, hdrs.IdempotencyKey, req,
				func(ctx context.Context) (int, ambulanceResp, error) {
					_, err := tx.Exec(
						ctx,
						`INSERT INTO annotated_ambulance_dispatches
						  (tenant_id, region_code, sos_case_id, state, latest_annotation_revision, crew_escalation_due_at)
						 VALUES ($1, $2, $3, 'REQUESTED', 0, now() + INTERVAL '60 seconds')
						 ON CONFLICT (tenant_id, sos_case_id) DO NOTHING`,
						hdrs.TenantID, h.cfg.DataRegion, caseID,
					)
					if err != nil {
						return 0, ambulanceResp{}, err
					}

					var dispatchID, dState string
					var latestRev int
					var escDue time.Time
					err = tx.QueryRow(
						ctx,
						`SELECT id::text, state, latest_annotation_revision, crew_escalation_due_at
						   FROM annotated_ambulance_dispatches
						  WHERE tenant_id = $1 AND sos_case_id = $2
						  FOR UPDATE`,
						hdrs.TenantID, caseID,
					).Scan(&dispatchID, &dState, &latestRev, &escDue)
					if err != nil {
						return 0, ambulanceResp{}, err
					}
					if dState == "CLOSED" {
						return 0, ambulanceResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Dispatch already closed")
					}

					if req.Pickup != nil || req.Landmark != nil {
						var latPtr, lonPtr, accPtr *float64
						if req.Pickup != nil {
							lat := req.Pickup.Lat
							lon := req.Pickup.Lon
							latPtr = &lat
							lonPtr = &lon
							accPtr = req.Pickup.AccuracyM
						}
						_, _ = tx.Exec(
							ctx,
							`UPDATE emergency_doctor_sos_cases
							    SET pickup_point = COALESCE(pickup_point,
							          CASE WHEN $2::float8 IS NOT NULL AND $3::float8 IS NOT NULL
							               THEN ST_SetSRID(ST_MakePoint($3::float8, $2::float8), 4326)::geography
							               ELSE NULL END),
							        gps_accuracy_m = COALESCE(gps_accuracy_m, $4),
							        landmark = COALESCE(landmark, $5)
							  WHERE id = $1 AND tenant_id = $6`,
							caseID, latPtr, lonPtr, accPtr, req.Landmark, hdrs.TenantID,
						)
					}

					return http.StatusOK, ambulanceResp{
						DispatchID:               dispatchID,
						CaseID:                   caseID,
						State:                    dState,
						LatestAnnotationRevision: latestRev,
						CrewEscalationDueAt:      escDue,
						DirectEmergencyNumbers:   []string{"112", "108"},
					}, nil
				},
			)
		}

		// ActorKind == CLINICIAN
		if claims == nil || claims.Role != "CLINICIAN" {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeForbidden, "CLINICIAN authentication required")
		}
		if req.Revision == nil || req.PriorRevision == nil || req.FleetClass == nil || req.Acuity == nil ||
			req.Notes == nil || req.DestinationHospitalID == nil || req.UnitCode == nil || req.SignatureRef == nil || req.SignedAt == nil {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "Missing required CLINICIAN annotation fields")
		}
		if *req.Revision != *req.PriorRevision+1 || *req.Revision <= 0 || *req.PriorRevision < 0 {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeDomainRuleViolation, "revision must equal prior_revision + 1")
		}
		if !validFleetClass[*req.FleetClass] {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeDomainRuleViolation, "Invalid or excluded fleet_class (MORTUARY prohibited)")
		}
		if _, err := uuid.Parse(*req.DestinationHospitalID); err != nil {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "destination_hospital_id must be UUID")
		}
		signedAt, err := time.Parse(time.RFC3339, *req.SignedAt)
		if err != nil {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeValidationError, "signed_at must be RFC3339")
		}
		if len(*req.SignatureRef) < 8 {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeDomainRuleViolation, "Invalid ML-DSA-65 signature_ref")
		}

		var authorRoleID string
		err = tx.QueryRow(
			ctx,
			`SELECT practitioner_role_id::text FROM clinician_emergency_roster WHERE practitioner_user_id = $1 AND tenant_id = $2 LIMIT 1`,
			claims.Sub, hdrs.TenantID,
		).Scan(&authorRoleID)
		if err != nil {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeForbidden, "Clinician role not registered")
		}
		if leadRoleID != nil && *leadRoleID != authorRoleID {
			return 0, ambulanceResp{}, false, middleware.NewAppError(middleware.CodeForbidden, "Only the case lead clinician can annotate ambulance dispatch")
		}

		// Verify ML-DSA-65 signature BEFORE accepting revision (T4B-18).
		digest := BuildAnnotationCanonicalDigest(
			caseID, *req.Revision, *req.PriorRevision, *req.FleetClass,
			req.Equipment, *req.Acuity, *req.Notes, *req.DestinationHospitalID, *req.UnitCode, *req.SignedAt,
		)
		digestHex := hex.EncodeToString(digest)

		sigOK, sigStorageRef, sigErr := h.verifyAnnotationPQCSignature(ctx, tx, hdrs.TenantID, *req.SignatureRef, digest, digestHex)
		if sigErr != nil {
			return 0, ambulanceResp{}, false, sigErr
		}
		if !sigOK {
			return 0, ambulanceResp{}, false, errSigInvalid
		}

		return middleware.RunWithIdempotency(
			ctx, tx, hdrs.TenantID, claims.Sub, "SOS_AMBULANCE_CLINICIAN:"+caseID, hdrs.IdempotencyKey, req,
			func(ctx context.Context) (int, ambulanceResp, error) {
				_, err := tx.Exec(
					ctx,
					`INSERT INTO annotated_ambulance_dispatches
					  (tenant_id, region_code, sos_case_id, state, latest_annotation_revision, crew_escalation_due_at)
					 VALUES ($1, $2, $3, 'REQUESTED', 0, now() + INTERVAL '60 seconds')
					 ON CONFLICT (tenant_id, sos_case_id) DO NOTHING`,
					hdrs.TenantID, h.cfg.DataRegion, caseID,
				)
				if err != nil {
					return 0, ambulanceResp{}, err
				}

				var dispatchID, dState string
				var latestRev int
				var activePlanID *string
				var escDue time.Time
				err = tx.QueryRow(
					ctx,
					`SELECT id::text, state, active_plan_id::text, latest_annotation_revision, crew_escalation_due_at
					   FROM annotated_ambulance_dispatches
					  WHERE tenant_id = $1 AND sos_case_id = $2
					  FOR UPDATE`,
					hdrs.TenantID, caseID,
				).Scan(&dispatchID, &dState, &activePlanID, &latestRev, &escDue)
				if err != nil {
					return 0, ambulanceResp{}, err
				}
				if dState == "CLOSED" {
					return 0, ambulanceResp{}, middleware.NewAppError(middleware.CodeCaseClosed, "Dispatch already closed")
				}
				if latestRev != *req.PriorRevision {
					return 0, ambulanceResp{}, middleware.NewConflictError("Stale prior_revision for ambulance clinical annotation", &latestRev)
				}

				if latestRev > 0 {
					var priorFleet, priorAcuity string
					var priorEq []string
					err = tx.QueryRow(
						ctx,
						`SELECT fleet_class, equipment_required, acuity_code
						   FROM ambulance_clinical_annotations
						  WHERE dispatch_id = $1 AND revision = $2`,
						dispatchID, latestRev,
					).Scan(&priorFleet, &priorEq, &priorAcuity)
					if err != nil {
						return 0, ambulanceResp{}, err
					}
					if err := ValidateNoSilentDowngrade(priorFleet, *req.FleetClass, priorEq, req.Equipment, priorAcuity, *req.Acuity); err != nil {
						return 0, ambulanceResp{}, err
					}
				}

				notesCipher, err := h.pqc.EncryptPayload(ctx, []byte(*req.Notes), "annotation:"+dispatchID)
				if err != nil {
					return 0, ambulanceResp{}, err
				}

				eqList := req.Equipment
				if eqList == nil {
					eqList = []string{}
				}
				annotationID := uuid.NewString()
				_, err = tx.Exec(
					ctx,
					`INSERT INTO ambulance_clinical_annotations
					  (id, tenant_id, region_code, dispatch_id, revision, prior_revision, author_role_id,
					   fleet_class, equipment_required, acuity_code, notes_ciphertext, destination_hospital_id,
					   unit_code, signed_at, ml_dsa_signature_ref)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
					annotationID, hdrs.TenantID, h.cfg.DataRegion, dispatchID, *req.Revision, *req.PriorRevision, authorRoleID,
					*req.FleetClass, eqList, *req.Acuity, notesCipher, *req.DestinationHospitalID,
					*req.UnitCode, signedAt.UTC(), sigStorageRef,
				)
				if err != nil {
					return 0, ambulanceResp{}, err
				}

				newState := dState
				if activePlanID != nil {
					newState = "REPLAN"
				}
				_, err = tx.Exec(
					ctx,
					`UPDATE annotated_ambulance_dispatches
					    SET latest_annotation_revision = $2,
					        state = $3,
					        version = version + 1
					  WHERE id = $1 AND tenant_id = $4`,
					dispatchID, *req.Revision, newState, hdrs.TenantID,
				)
				if err != nil {
					return 0, ambulanceResp{}, err
				}

				if err := events.AppendOutboxEvent(ctx, tx, hdrs.TenantID, dispatchID, "sos.ambulance.annotated.v1", int64(*req.Revision), annotationID, hdrs.CorrelationID); err != nil {
					return 0, ambulanceResp{}, err
				}
				destHospitalBroadcast = *req.DestinationHospitalID

				return http.StatusCreated, ambulanceResp{
					DispatchID:               dispatchID,
					CaseID:                   caseID,
					State:                    newState,
					LatestAnnotationRevision: *req.Revision,
					AnnotationID:             &annotationID,
					FleetClass:               req.FleetClass,
					CrewEscalationDueAt:      escDue,
					DirectEmergencyNumbers:   []string{"112", "108"},
				}, nil
			},
		)
	})
	if err != nil {
		if errors.Is(err, errSigInvalid) {
			_, _ = db.WithSystemTx(r.Context(), h.pool, func(sCtx context.Context, sTx pgx.Tx) (struct{}, error) {
				_ = events.RecordICTAudit(sCtx, sTx, hdrs.TenantID, hdrs.CorrelationID, &claims.Sub, "CLINICIAN_ANNOTATION_SIG_INVALID_READBACK_REQUIRED", "DENY", caseID)
				return struct{}{}, nil
			})
			middleware.WriteError(w, hdrs.CorrelationID, middleware.NewAppError(middleware.CodeDomainRuleViolation, "ML-DSA-65 signature verification failed; prior plan preserved and escalated for documented clinician readback"))
			return
		}
		middleware.WriteError(w, hdrs.CorrelationID, err)
		return
	}

	h.wsHub.BroadcastEvent("ambulance_dispatch:"+body.DispatchID, hdrs.TenantID, "sos.ambulance.annotated.v1", body.DispatchID, map[string]any{
		"latest_annotation_revision": body.LatestAnnotationRevision,
		"state":                      body.State,
	})
	if destHospitalBroadcast != "" {
		h.wsHub.BroadcastEvent("hospital_fleet:"+destHospitalBroadcast, hdrs.TenantID, "sos.ambulance.annotated.v1", body.DispatchID, nil)
	}
	middleware.WriteJSON(w, status, body)
}

func (h *Handler) verifyAnnotationPQCSignature(
	ctx context.Context,
	tx pgx.Tx,
	tenantID string,
	sigRef string,
	digest []byte,
	digestHex string,
) (bool, string, error) {
	if _, err := uuid.Parse(sigRef); err == nil {
		var alg, keyVer, storedDigest, sigB64 string
		err := tx.QueryRow(
			ctx,
			`SELECT algorithm_id, key_version, digest_sha256, signature_b64
			   FROM pqc_signatures
			  WHERE id = $1 AND tenant_id = $2`,
			sigRef, tenantID,
		).Scan(&alg, &keyVer, &storedDigest, &sigB64)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				return false, "", nil
			}
			return false, "", err
		}
		if storedDigest != digestHex {
			return false, "", nil
		}
		ok, vErr := h.pqc.VerifyTx(ctx, digest, ports.PQCSignatureEnvelope{
			Algorithm:    alg,
			KeyVersion:   keyVer,
			SignatureB64: sigB64,
		})
		return ok, sigRef, vErr
	}

	if strings.HasPrefix(sigRef, "ML-DSA-65:") {
		rest := strings.TrimPrefix(sigRef, "ML-DSA-65:")
		keyVer := "pqc-kms-v1"
		sigB64 := rest
		if parts := strings.SplitN(rest, ":", 2); len(parts) == 2 {
			keyVer = parts[0]
			sigB64 = parts[1]
		}
		ok, vErr := h.pqc.VerifyTx(ctx, digest, ports.PQCSignatureEnvelope{
			Algorithm:    "ML-DSA-65",
			KeyVersion:   keyVer,
			SignatureB64: sigB64,
		})
		if vErr != nil || !ok {
			return false, "", vErr
		}
		sigID := uuid.NewString()
		_, err := tx.Exec(
			ctx,
			`INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
			 VALUES ($1, $2, 'AMBULANCE_ANNOTATION', $1, 'ML-DSA-65', $3, $4, $5)`,
			sigID, tenantID, keyVer, digestHex, sigB64,
		)
		if err != nil {
			return false, "", err
		}
		return true, sigID, nil
	}

	return false, "", nil
}

func mintLiveKitToken(apiKey, apiSecret, room, identity string, ttl time.Duration) (string, error) {
	now := time.Now().Unix()
	headerBytes, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	payloadBytes, err := json.Marshal(map[string]any{
		"iss": apiKey,
		"sub": identity,
		"nbf": now,
		"exp": now + int64(ttl.Seconds()),
		"video": map[string]any{
			"roomJoin": true,
			"room":     room,
		},
	})
	if err != nil {
		return "", err
	}
	h := base64.RawURLEncoding.EncodeToString(headerBytes)
	p := base64.RawURLEncoding.EncodeToString(payloadBytes)
	data := h + "." + p
	mac := hmac.New(sha256.New, []byte(apiSecret))
	mac.Write([]byte(data))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return data + "." + sig, nil
}
