package integration

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/aarogyatwin/emergency-engine/internal/config"
	"github.com/aarogyatwin/emergency-engine/internal/db"
	"github.com/aarogyatwin/emergency-engine/internal/middleware"
	"github.com/aarogyatwin/emergency-engine/internal/ports"
	"github.com/aarogyatwin/emergency-engine/internal/server"
	"github.com/aarogyatwin/emergency-engine/internal/sos"
	"github.com/google/uuid"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	tenantID          = "11111111-1111-4111-8111-111111111111"
	userPatient       = "20000000-0000-4000-8000-000000000001"
	userCaregiver     = "20000000-0000-4000-8000-000000000002"
	userClinician1    = "20000000-0000-4000-8000-000000000003"
	userClinician2    = "20000000-0000-4000-8000-000000000004"
	userHospBed       = "20000000-0000-4000-8000-000000000005"
	userHospFleet     = "20000000-0000-4000-8000-000000000006"
	userHospBlood     = "20000000-0000-4000-8000-000000000007"
	userDriver        = "20000000-0000-4000-8000-000000000013"
	userParamedic1    = "20000000-0000-4000-8000-000000000014"
	userParamedic2    = "20000000-0000-4000-8000-000000000015"
	userGovOp1        = "20000000-0000-4000-8000-000000000018"
	memberSelf        = "31000000-0000-4000-8000-000000000001"
	memberMother      = "31000000-0000-4000-8000-000000000002"
	facHospital1      = "40000000-0000-4000-8000-000000000001"
	facHospital2      = "40000000-0000-4000-8000-000000000002"
	practRole1        = "50000000-0000-4000-8000-000000000001"
	practRole2        = "50000000-0000-4000-8000-000000000002"
	roster1           = "51000000-0000-4000-8000-000000000001"
	roster2           = "51000000-0000-4000-8000-000000000002"
	bedICU1           = "61000000-0000-4000-8000-000000000001"
	bedICU2           = "61000000-0000-4000-8000-000000000002"
	bedWard1          = "61000000-0000-4000-8000-000000000003"
	vehicleBLS1       = "62000000-0000-4000-8000-000000000001"
	vehicleALS1       = "62000000-0000-4000-8000-000000000002"
	vehicleICUPartner = "62000000-0000-4000-8000-000000000003"
	vehicleMortuary   = "62000000-0000-4000-8000-000000000004"
	crewOwned1        = "63000000-0000-4000-8000-000000000001"
	crewOwned2        = "63000000-0000-4000-8000-000000000002"
	crewPartner1      = "63000000-0000-4000-8000-000000000003"
)

type stubDonorCounter struct {
	mu    sync.Mutex
	count int
}

func (s *stubDonorCounter) SetCount(n int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.count = n
}

func (s *stubDonorCounter) EligibleDonorsInRadius(_ context.Context, _, _, _ string, _ int) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.count, nil
}

type testEnv struct {
	pool      *pgxpool.Pool
	cfg       config.Config
	srv       *server.Server
	httpSrv   *httptest.Server
	maps      *ports.MockMapsAdapter
	telephony *ports.MockTelephonyAdapter
	pqc       *ports.CirclPQCAdapter
	donors    *stubDonorCounter
}

func setupTestEnv(t *testing.T) *testEnv {
	t.Helper()
	ctx := context.Background()
	cfg := config.Load()
	pool, err := db.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		t.Fatalf("connect pgxpool: %v", err)
	}

	pqc, err := ports.NewCirclPQCAdapter(cfg.PQCDeterministicSeed, cfg.KMSLocalMasterKeyHex, "pqc-kms-v1")
	if err != nil {
		t.Fatalf("init pqc: %v", err)
	}
	mapsAdapter := ports.NewMockMapsAdapter("mock_mappls_corridor")
	telAdapter := ports.NewMockTelephonyAdapter("mock_exotel")
	donorCounter := &stubDonorCounter{count: 5}

	srv := server.New(server.Dependencies{
		Pool:         pool,
		Config:       cfg,
		Maps:         mapsAdapter,
		Telephony:    telAdapter,
		PQC:          pqc,
		DonorCounter: donorCounter,
	})
	httpSrv := httptest.NewServer(srv.Router)

	env := &testEnv{
		pool:      pool,
		cfg:       cfg,
		srv:       srv,
		httpSrv:   httpSrv,
		maps:      mapsAdapter,
		telephony: telAdapter,
		pqc:       pqc,
		donors:    donorCounter,
	}
	env.resetPilotFixtures(t)
	t.Cleanup(func() {
		env.resetPilotFixtures(t)
		srv.WSHub.CloseAll()
		httpSrv.Close()
		pool.Close()
	})
	return env
}

func (e *testEnv) resetPilotFixtures(t *testing.T) {
	t.Helper()
	ctx := context.Background()
	_, err := db.WithSystemTx(ctx, e.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		// Retire open SOS/dispatch/plan rows without deleting immutable ambulance_clinical_annotations,
		// and clean mutable bed/blood/consent/idempotency records.
		stmts := []struct {
			sql  string
			args []any
		}{
			{`UPDATE hospital_fleet_plans SET state = 'COMPLETED', version = version + 1 WHERE tenant_id = $1 AND state IN ('ASSIGNED','TAKEOVER_PENDING','REPLAN')`, []any{tenantID}},
			{`UPDATE annotated_ambulance_dispatches SET state = 'CLOSED', version = version + 1 WHERE tenant_id = $1 AND state <> 'CLOSED'`, []any{tenantID}},
			{`UPDATE sos_doctor_attempts SET state = 'EXPIRED', attempt_version = attempt_version + 1, version = version + 1 WHERE tenant_id = $1 AND state IN ('ALERTING','RINGING')`, []any{tenantID}},
			{`UPDATE emergency_doctor_sos_cases SET state = 'CLOSED', closed_at = COALESCE(closed_at, now()), version = version + 1 WHERE tenant_id = $1 AND state <> 'CLOSED'`, []any{tenantID}},
			{`DELETE FROM hospital_bed_holds WHERE tenant_id = $1`, []any{tenantID}},
			{`DELETE FROM hms_adt_events WHERE tenant_id = $1`, []any{tenantID}},
			{`DELETE FROM blood_commitments WHERE tenant_id = $1`, []any{tenantID}},
			{`DELETE FROM blood_sos_cases WHERE tenant_id = $1`, []any{tenantID}},
			{`DELETE FROM consent_grants WHERE tenant_id = $1 AND purpose IN ('EMERGENCY_SOS_TRIAGE','PROXY_BOOKING_TEST')`, []any{tenantID}},
			{`DELETE FROM pqc_signatures WHERE tenant_id = $1 AND payload_kind IN ('SOS_CONSENT_GRANT','AMBULANCE_ANNOTATION')`, []any{tenantID}},
			{`DELETE FROM idempotency_records WHERE tenant_id = $1 AND (operation LIKE 'SOS_%' OR operation LIKE 'CREATE_%' OR operation LIKE 'BED_%' OR operation LIKE 'HOSPITAL_%' OR operation LIKE 'VERIFY_BLOOD%' OR operation LIKE 'COMMIT_BLOOD%' OR operation LIKE 'WITHDRAW_BLOOD%' OR operation LIKE 'CLOSE_BLOOD%')`, []any{tenantID}},
			{`UPDATE clinician_emergency_roster
			     SET state = 'ON_DUTY_AVAILABLE', available_slots = 1, heartbeat_at = now(),
			         version = 1, revision = 1,
			         verified_until = now() + INTERVAL '180 days',
			         shift_range = tstzrange(now() - INTERVAL '2 hours', now() + INTERVAL '10 hours', '[)')
			   WHERE id IN ($1, $2)`, []any{roster1, roster2}},
			{`UPDATE hospital_fleet_vehicles SET is_active = true WHERE id IN ($1, $2, $3, $4)`, []any{vehicleBLS1, vehicleALS1, vehicleICUPartner, vehicleMortuary}},
			{`UPDATE hospital_beds SET operational_status = 'AVAILABLE', is_staffed = true, hms_source_seq = 0, version = 1 WHERE id IN ($1, $2, $3)`, []any{bedICU1, bedICU2, bedWard1}},
			{`UPDATE provider_facilities
			     SET readiness_flags = '{"CT_SCAN":true,"TRAUMA_ICU":true,"CATH_LAB":true,"CCU":true,"STROKE_UNIT":true,"PICU":true,"NICU":true,"OT_24X7":true}'::jsonb
			   WHERE id = $1`, []any{facHospital1}},
			{`UPDATE provider_facilities
			     SET readiness_flags = '{"CT_SCAN":true,"TRAUMA_ICU":true,"BURN_ICU":true,"NICU":true,"OT_24X7":true}'::jsonb
			   WHERE id = $1`, []any{facHospital2}},
		}
		for _, s := range stmts {
			if _, err := tx.Exec(ctx, s.sql, s.args...); err != nil {
				return struct{}{}, fmt.Errorf("reset statement failed (%s): %w", s.sql[:40], err)
			}
		}
		return struct{}{}, nil
	})
	if err != nil {
		t.Fatalf("reset pilot fixtures: %v", err)
	}
}

func (e *testEnv) signToken(t *testing.T, sub, role, subRole string, orgID *string, mfa bool) string {
	t.Helper()
	tok, err := middleware.SignAccessToken(e.cfg.JWTAccessSecret, middleware.AuthClaims{
		Sub:         sub,
		TenantID:    tenantID,
		Role:        role,
		SubRole:     subRole,
		OrgID:       orgID,
		MFAVerified: mfa,
	}, time.Hour)
	if err != nil {
		t.Fatalf("sign token: %v", err)
	}
	return tok
}

func (e *testEnv) doReq(t *testing.T, method, path, token, receipt string, body any) (int, map[string]any) {
	t.Helper()
	return e.doReqWithIdem(t, method, path, token, receipt, uuid.NewString(), body)
}

func (e *testEnv) doReqWithIdem(t *testing.T, method, path, token, receipt, idemKey string, body any) (int, map[string]any) {
	t.Helper()
	var reader io.Reader
	if body != nil {
		raw, err := json.Marshal(body)
		if err != nil {
			t.Fatalf("marshal request: %v", err)
		}
		reader = bytes.NewReader(raw)
	}
	req, err := http.NewRequest(method, e.httpSrv.URL+path, reader)
	if err != nil {
		t.Fatalf("new request: %v", err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if idemKey != "" {
		req.Header.Set("Idempotency-Key", idemKey)
	}
	req.Header.Set("X-Correlation-Id", uuid.NewString())
	req.Header.Set("X-Tenant-Id", tenantID)
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if receipt != "" {
		req.Header.Set("X-Case-Receipt", receipt)
	}

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("do request %s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	rawResp, _ := io.ReadAll(resp.Body)
	var out map[string]any
	if len(bytes.TrimSpace(rawResp)) > 0 {
		_ = json.Unmarshal(rawResp, &out)
	}
	return resp.StatusCode, out
}

func (e *testEnv) createAnonymousSOS(t *testing.T, withCallback bool) (string, string) {
	t.Helper()
	payload := map[string]any{
		"client_incident_nonce":  uuid.NewString(),
		"pickup":                 map[string]any{"lat": 17.390, "lon": 78.480, "accuracy_m": 12.0},
		"landmark":               "Banjara Hills Road 12",
		"confirmed_problem_code": "chest_pain",
	}
	if withCallback {
		payload["callback_phone"] = "+919848009911"
	}
	code, res := e.doReq(t, "POST", "/v2/sos", "", "", payload)
	if code != http.StatusCreated {
		t.Fatalf("createAnonymousSOS expected 201, got %d: %v", code, res)
	}
	return res["case_id"].(string), res["case_receipt"].(string)
}

func (e *testEnv) signAnnotation(
	t *testing.T,
	caseID string,
	rev, priorRev int,
	fleetClass string,
	equipment []string,
	acuity, notes, destHospID, unitCode, signedAt string,
) string {
	t.Helper()
	digest := sos.BuildAnnotationCanonicalDigest(caseID, rev, priorRev, fleetClass, equipment, acuity, notes, destHospID, unitCode, signedAt)
	env, err := e.pqc.SignTx(context.Background(), digest)
	if err != nil {
		t.Fatalf("sign annotation: %v", err)
	}
	return fmt.Sprintf("ML-DSA-65:%s:%s", env.KeyVersion, env.SignatureB64)
}

func TestLoop4B_AC20_T4B11_T4B13_T4B08_ZeroCommercialSearchAndFallbacks(t *testing.T) {
	env := setupTestEnv(t)

	// AC-20 / T4B-11: Reject commercial/ad/sponsor/fee/commission/insurer fields with 400.
	commercialKeys := []string{"ad_boost", "sponsor_weight", "fee_priority", "commission", "insurer_panel"}
	for _, k := range commercialKeys {
		code, res := env.doReq(t, "POST", "/v2/sos/doctors/search", "", "", map[string]any{
			"locale":       "en",
			"radius_m":     25000,
			"origin":       map[string]any{"lat": 17.39, "lon": 78.48},
			"problem_code": "chest_pain",
			k:              10,
		})
		if code != http.StatusBadRequest {
			t.Fatalf("expected 400 for commercial key %s, got %d: %v", k, code, res)
		}
	}

	// T4B-13: Missing origin and failed geocode -> DESK mode with empty cards & ETA unavailable.
	env.maps.SetFailGeocode(true)
	code, res := env.doReq(t, "POST", "/v2/sos/doctors/search", "", "", map[string]any{
		"locale":       "en",
		"radius_m":     25000,
		"landmark":     "Banjara Hills",
		"problem_code": "chest_pain",
	})
	env.maps.SetFailGeocode(false)
	if code != http.StatusOK || res["mode"] != "DESK" || res["distance_known"] != false || res["eta_status"] != "ETA unavailable" {
		t.Fatalf("expected DESK fallback on missing/failed origin, got %d: %v", code, res)
	}

	// T4B-13: Maps routing failure -> falls back to straight-line PostGIS distance + ETA unavailable.
	env.maps.SetFailRouting(true)
	code, res = env.doReq(t, "POST", "/v2/sos/doctors/search", "", "", map[string]any{
		"locale":       "en",
		"radius_m":     25000,
		"origin":       map[string]any{"lat": 17.39, "lon": 78.48},
		"problem_code": "chest_pain",
	})
	env.maps.SetFailRouting(false)
	if code != http.StatusOK || res["mode"] != "SPECIALIST" || res["eta_status"] != "ETA unavailable" {
		t.Fatalf("expected SPECIALIST straight-line fallback when routing fails, got %d: %v", code, res)
	}
	cards := res["cards"].([]any)
	if len(cards) == 0 {
		t.Fatalf("expected at least 1 eligible cardiologist card on straight-line fallback")
	}
	firstCard := cards[0].(map[string]any)
	if firstCard["route_eta_s"] != nil || firstCard["eta_status"] != "ETA unavailable" || int(firstCard["distance_m"].(float64)) <= 0 {
		t.Fatalf("expected nil route_eta_s and straight-line distance_m > 0, got %v", firstCard)
	}

	// T4B-08: Ambiguous/contradictory confirmed_text -> GENERAL_ER with editable chips & ambulance preserved.
	code, res = env.doReq(t, "POST", "/v2/sos/doctors/search", "", "", map[string]any{
		"locale":         "en",
		"radius_m":       25000,
		"origin":         map[string]any{"lat": 17.39, "lon": 78.48},
		"confirmed_text": "chest pain heart attack and head injury bleeding stroke",
	})
	if code != http.StatusOK || res["mode"] != "GENERAL_ER" || res["requires_human_review"] != true || res["can_request_ambulance"] != true {
		t.Fatalf("expected GENERAL_ER with human review & ambulance action, got %d: %v", code, res)
	}
	if len(res["editable_chips"].([]any)) == 0 {
		t.Fatalf("expected editable_chips for ambiguous text")
	}

	// T4B-11: Stale/expired roster row excluded from search and returns 409 when targeted directly.
	_, err := db.WithSystemTx(context.Background(), env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE clinician_emergency_roster SET verified_until = now() - INTERVAL '1 minute' WHERE id = $1`, roster1)
		return struct{}{}, err
	})
	if err != nil {
		t.Fatalf("expire roster: %v", err)
	}

	code, res = env.doReq(t, "POST", "/v2/sos/doctors/search", "", "", map[string]any{
		"locale":       "en",
		"radius_m":     25000,
		"origin":       map[string]any{"lat": 17.39, "lon": 78.48},
		"problem_code": "chest_pain",
	})
	if code != http.StatusOK || len(res["cards"].([]any)) != 0 {
		t.Fatalf("expired roster entry must be excluded from search, got %v", res)
	}

	caseID, receipt := env.createAnonymousSOS(t, false)
	code, res = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", "", receipt, map[string]any{
		"roster_id":      roster1,
		"roster_version": 1,
		"problem_code":   "chest_pain",
	})
	if code != http.StatusConflict {
		t.Fatalf("targeting expired/stale roster must return 409, got %d: %v", code, res)
	}
}

func TestLoop4B_T4B01_T4B21_TimersCascadeAndSupervisorDeadline(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	caseID, receipt := env.createAnonymousSOS(t, true)
	hosp1 := facHospital1
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)

	// Alert specialist 1
	code, alertRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", "", receipt, map[string]any{
		"roster_id":      roster1,
		"roster_version": 1,
		"problem_code":   "chest_pain",
	})
	if code != http.StatusCreated {
		t.Fatalf("doctor-alert expected 201, got %d: %v", code, alertRes)
	}
	attempt1ID := alertRes["attempt_id"].(string)
	origSupDue := alertRes["supervisor_due_at"].(string)

	// Repeat tap shares existing open attempt without resetting timers.
	code, repeatRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", "", receipt, map[string]any{
		"roster_id":      roster1,
		"roster_version": 1,
		"problem_code":   "chest_pain",
	})
	if code != http.StatusOK || repeatRes["attempt_id"] != attempt1ID || repeatRes["reused"] != true {
		t.Fatalf("repeat tap should reuse open attempt, got %d: %v", code, repeatRes)
	}

	// T4B-01: Backdate ring_by past 15s (cascade_at still in future) -> masked ring triggered.
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE sos_doctor_attempts SET ring_by = now() - INTERVAL '2 seconds' WHERE id = $1`, attempt1ID)
		return struct{}{}, err
	})
	counts, err := env.srv.TimerWorker.SweepAll(ctx)
	if err != nil || counts.MaskedRings != 1 {
		t.Fatalf("expected 1 masked ring, got %+v err=%v", counts, err)
	}

	// T4B-21: Explicit DECLINE on attempt 1 immediately cascades to roster2 and preserves original supervisor_due_at.
	idemDecline := uuid.NewString()
	code, decRes := env.doReqWithIdem(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", idemDecline, map[string]any{
		"attempt_id":      attempt1ID,
		"attempt_version": 2, // incremented by ring sweep
		"action":          "DECLINE",
	})
	if code != http.StatusOK || decRes["case_state"] != "CASCADED" || decRes["cascaded_to_roster_id"] != roster2 {
		t.Fatalf("expected immediate cascade to roster2, got %d: %v", code, decRes)
	}
	if decRes["supervisor_due_at"] != origSupDue {
		t.Fatalf("supervisor_due_at must persist across decline/cascade: got %v want %v", decRes["supervisor_due_at"], origSupDue)
	}

	// Retry DECLINE ack with same Idempotency-Key -> replays cleanly without double cascade; different key -> 409.
	code, replayDec := env.doReqWithIdem(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", idemDecline, map[string]any{
		"attempt_id":      attempt1ID,
		"attempt_version": 2,
		"action":          "DECLINE",
	})
	if code != http.StatusOK || replayDec["cascaded_attempt_id"] != decRes["cascaded_attempt_id"] {
		t.Fatalf("decline ack replay must not re-cascade, got %d: %v", code, replayDec)
	}
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", map[string]any{
		"attempt_id":      attempt1ID,
		"attempt_version": 2,
		"action":          "DECLINE",
	})
	if code != http.StatusConflict {
		t.Fatalf("stale decline retry with new key expected 409, got %d", code)
	}

	// T4B-01: Backdate cascade_at and supervisor_due_at -> cascades attempt2 and marks case SUPERVISED at 60s.
	attempt2ID := decRes["cascaded_attempt_id"].(string)
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, _ = tx.Exec(ctx, `UPDATE sos_doctor_attempts SET cascade_at = now() - INTERVAL '2 seconds' WHERE id = $1`, attempt2ID)
		_, _ = tx.Exec(ctx, `UPDATE emergency_doctor_sos_cases SET supervisor_due_at = now() - INTERVAL '2 seconds' WHERE id = $1`, caseID)
		return struct{}{}, nil
	})
	counts, err = env.srv.TimerWorker.SweepAll(ctx)
	if err != nil || counts.Cascades != 1 || counts.SupervisorEscalated != 1 {
		t.Fatalf("expected cascade=1 and supervisor=1, got %+v err=%v", counts, err)
	}

	code, statusRes := env.doReq(t, "GET", "/v2/sos/cases/"+caseID, "", receipt, nil)
	if code != http.StatusOK || statusRes["state"] != "SUPERVISED" || statusRes["is_supervised"] != true {
		t.Fatalf("expected SUPERVISED case after 60s deadline, got %d: %v", code, statusRes)
	}
}

func TestLoop4B_T4B12_Concurrent100AcceptRaceAndLateOriginal(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	caseID, receipt := env.createAnonymousSOS(t, false)
	hosp1, hosp2 := facHospital1, facHospital2
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)
	clin2Tok := env.signToken(t, userClinician2, "CLINICIAN", "NONE", &hosp2, true)

	// Alert clinician 1, expire at +20s -> cascades to clinician 2.
	code, a1 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", "", receipt, map[string]any{
		"roster_id":      roster1,
		"roster_version": 1,
	})
	if code != http.StatusCreated {
		t.Fatalf("alert1 failed: %d", code)
	}
	attempt1ID := a1["attempt_id"].(string)

	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE sos_doctor_attempts SET cascade_at = now() - INTERVAL '1 second' WHERE id = $1`, attempt1ID)
		return struct{}{}, err
	})
	if _, err := env.srv.TimerWorker.SweepDoctorCascade(ctx); err != nil {
		t.Fatalf("cascade sweep: %v", err)
	}

	// Late original clinician tries to ACCEPT expired attempt1 -> 409.
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", map[string]any{
		"attempt_id":      attempt1ID,
		"attempt_version": 1,
		"action":          "ACCEPT",
	})
	if code != http.StatusConflict {
		t.Fatalf("late acceptance on expired attempt must return 409, got %d", code)
	}

	// Fetch active cascaded attempt2 for clinician 2.
	var attempt2ID string
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		return struct{}{}, tx.QueryRow(ctx, `SELECT active_attempt_id::text FROM emergency_doctor_sos_cases WHERE id = $1`, caseID).Scan(&attempt2ID)
	})

	// 100-goroutine concurrent ACCEPT race on clinician 2 -> strictly 1 winner (200), 99 losers (409).
	var wins atomic.Int32
	var conflicts atomic.Int32
	var wg sync.WaitGroup
	startGate := make(chan struct{})
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			<-startGate
			c, _ := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin2Tok, "", map[string]any{
				"attempt_id":      attempt2ID,
				"attempt_version": 1,
				"action":          "ACCEPT",
			})
			switch c {
			case http.StatusOK:
				wins.Add(1)
			case http.StatusConflict:
				conflicts.Add(1)
			}
		}()
	}
	close(startGate)
	wg.Wait()

	if wins.Load() != 1 || conflicts.Load() != 99 {
		t.Fatalf("expected 1 ACCEPT winner and 99 409 conflicts, got wins=%d conflicts=%d", wins.Load(), conflicts.Load())
	}

	// JOIN mints fresh LiveKit token and never caches token in idempotency_records.
	code, joinRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin2Tok, "", map[string]any{
		"attempt_id":      attempt2ID,
		"attempt_version": 2,
		"action":          "JOIN",
	})
	if code != http.StatusOK || joinRes["token"] == "" || joinRes["room_ref"] == "" {
		t.Fatalf("expected LiveKit JOIN token, got %d: %v", code, joinRes)
	}
}

func TestLoop4B_T4B02_T4B17_MediaDegradationHandoverAndUnreachableCaller(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()
	hosp1 := facHospital1
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)
	hospStaffTok := env.signToken(t, userHospBed, "HOSPITAL_STAFF", "ADMISSIONS", &hosp1, true)

	// T4B-02: Case WITH callback_phone -> 2 failed video checks -> AUDIO -> 5s audio fail -> PSTN_BRIDGE.
	caseID, receipt := env.createAnonymousSOS(t, true)
	_, a1 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", "", receipt, map[string]any{
		"roster_id": roster1, "roster_version": 1,
	})
	_, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", map[string]any{
		"attempt_id": a1["attempt_id"], "attempt_version": 1, "action": "ACCEPT",
	})

	// 1st failed video check -> still not AUDIO
	code, mc1 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/media-check", clin1Tok, "", map[string]any{
		"channel": "VIDEO", "status": "FAILED",
	})
	if code != http.StatusOK || mc1["contact_mode"] == "AUDIO" {
		t.Fatalf("single video fail should not degrade immediately, got %d: %v", code, mc1)
	}
	// 2nd failed video check -> AUDIO (preserving lead)
	code, mc2 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/media-check", clin1Tok, "", map[string]any{
		"channel": "VIDEO", "status": "FAILED",
	})
	if code != http.StatusOK || mc2["contact_mode"] != "AUDIO" || mc2["lead_preserved"] != true {
		t.Fatalf("2 failed video checks must degrade to AUDIO preserving lead, got %d: %v", code, mc2)
	}
	// 5s audio failure -> PSTN_BRIDGE via TelephonyBridgePort.OpenMaskedBridge
	code, mc3 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/media-check", clin1Tok, "", map[string]any{
		"channel": "AUDIO", "status": "FAILED", "audio_outage_seconds": 5,
	})
	if code != http.StatusOK || mc3["contact_mode"] != "PSTN_BRIDGE" || mc3["bridge_id"] == "" {
		t.Fatalf("5s audio fail must open PSTN_BRIDGE, got %d: %v", code, mc3)
	}

	// Handover +30s ER ack timer escalation vs acknowledgement
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/handover", clin1Tok, "", map[string]any{})
	if code != http.StatusOK {
		t.Fatalf("handover failed: %d", code)
	}
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE emergency_doctor_sos_cases SET handover_ack_due_at = now() - INTERVAL '1 second' WHERE id = $1`, caseID)
		return struct{}{}, err
	})
	cnt, err := env.srv.TimerWorker.SweepHandoverAck(ctx)
	if err != nil || cnt != 1 {
		t.Fatalf("expected 1 handover escalation at +30s, got %d err=%v", cnt, err)
	}
	code, ackRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/er-ack", hospStaffTok, "", map[string]any{})
	if code != http.StatusOK || ackRes["acknowledged"] != true {
		t.Fatalf("ER ack failed: %d %v", code, ackRes)
	}

	// T4B-17: Unreachable caller (NO callback_phone) -> audio fail -> DESK_TAKEOVER, keeps case open + ambulance alive.
	case2, receipt2 := env.createAnonymousSOS(t, false)
	_, _ = env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/ambulance", "", receipt2, map[string]any{
		"actor_kind": "CALLER",
		"landmark":   "Charminar Gate",
	})
	code, mc4 := env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/media-check", "", receipt2, map[string]any{
		"channel": "AUDIO", "status": "FAILED", "audio_outage_seconds": 5,
	})
	if code != http.StatusOK || mc4["contact_mode"] != "DESK_TAKEOVER" || mc4["case_preserved_open"] != true {
		t.Fatalf("expected DESK_TAKEOVER preserving open case when no callback exists, got %d: %v", code, mc4)
	}
}

func TestLoop4B_T4B03_AC05_T4B05_100GoroutineAmbulanceRaceAnd60sCrewEscalation(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	// AC-05 / T4B-05: Bystander without account, ABHA, QR, or bed starts SOS + ambulance dispatch.
	caseID, receipt := env.createAnonymousSOS(t, false)
	hosp1 := facHospital1
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)

	nowStr := time.Now().UTC().Format(time.RFC3339)
	sigRef := env.signAnnotation(t, caseID, 1, 0, "ALS", []string{"OXYGEN", "DEFIB"}, "CRITICAL", "Roadside cardiac suspect", facHospital1, "CCU", nowStr)

	// T4B-03: Race 100 concurrent CALLER and CLINICIAN requests against the same case.
	var callerOK, clinicianOK atomic.Int32
	dispatchIDs := make([]string, 100)
	var mu sync.Mutex
	var wg sync.WaitGroup
	gate := make(chan struct{})
	for i := 0; i < 100; i++ {
		wg.Add(1)
		go func(idx int) {
			defer wg.Done()
			<-gate
			if idx%2 == 0 {
				c, res := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", "", receipt, map[string]any{
					"actor_kind": "CALLER",
					"landmark":   "Jubilee Hills Checkpost",
				})
				if c == http.StatusOK || c == http.StatusCreated {
					callerOK.Add(1)
					mu.Lock()
					dispatchIDs[idx] = res["dispatch_id"].(string)
					mu.Unlock()
				}
			} else {
				c, res := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
					"actor_kind":              "CLINICIAN",
					"revision":                1,
					"prior_revision":          0,
					"fleet_class":             "ALS",
					"equipment":               []string{"OXYGEN", "DEFIB"},
					"acuity":                  "CRITICAL",
					"notes":                   "Roadside cardiac suspect",
					"destination_hospital_id": facHospital1,
					"unit_code":               "CCU",
					"signature_ref":           sigRef,
					"signed_at":               nowStr,
				})
				if c == http.StatusCreated {
					clinicianOK.Add(1)
					mu.Lock()
					dispatchIDs[idx] = res["dispatch_id"].(string)
					mu.Unlock()
				}
			}
		}(i)
	}
	close(gate)
	wg.Wait()

	if callerOK.Load() != 50 || clinicianOK.Load() != 1 {
		t.Fatalf("expected 50 caller idempotent joins and strictly 1 clinician rev-1 win, got caller=%d clinician=%d", callerOK.Load(), clinicianOK.Load())
	}

	var uniqueDispatch string
	var rowCount int
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_ = tx.QueryRow(ctx, `SELECT COUNT(*), MIN(id::text) FROM annotated_ambulance_dispatches WHERE tenant_id = $1 AND sos_case_id = $2`, tenantID, caseID).Scan(&rowCount, &uniqueDispatch)
		return struct{}{}, nil
	})
	if rowCount != 1 {
		t.Fatalf("expected strictly 1 serialized dispatch row, got %d", rowCount)
	}
	for _, did := range dispatchIDs {
		if did != "" && did != uniqueDispatch {
			t.Fatalf("all winners must share single dispatch_id %s, got %s", uniqueDispatch, did)
		}
	}

	// AC-05 / T4B-05: 60s without crew acceptance alerts shift lead and surfaces 112/108.
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE annotated_ambulance_dispatches SET crew_escalation_due_at = now() - INTERVAL '1 second' WHERE id = $1`, uniqueDispatch)
		return struct{}{}, err
	})
	escCount, err := env.srv.TimerWorker.SweepAmbulanceCrewEscalation(ctx)
	if err != nil || escCount != 1 {
		t.Fatalf("expected 1 60s crew escalation, got %d err=%v", escCount, err)
	}

	// Terminal CLOSED case rejects ambulance retries with 410.
	code, _ := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/close", "", receipt, nil)
	if code != http.StatusOK {
		t.Fatalf("close SOS case failed: %d", code)
	}
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", "", receipt, map[string]any{"actor_kind": "CALLER"})
	if code != http.StatusGone {
		t.Fatalf("expected 410 on ambulance retry after CLOSED, got %d", code)
	}
}

func TestLoop4B_T4B04_T4B09_T4B19_T4B22_INV08_LiveConsentAndWSRevokeClear(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	hosp1, hosp2 := facHospital1, facHospital2
	patientTok := env.signToken(t, userPatient, "PATIENT", "NONE", nil, false)
	caregiverTok := env.signToken(t, userCaregiver, "FAMILY_CAREGIVER", "NONE", nil, false)
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)
	clin2Tok := env.signToken(t, userClinician2, "CLINICIAN", "NONE", &hosp2, true)

	// Create SOS case linked to MEMBER_MOTHER (primary owner = USER_PATIENT).
	code, sosRes := env.doReq(t, "POST", "/v2/sos", patientTok, "", map[string]any{
		"client_incident_nonce": uuid.NewString(),
		"patient_member_id":     memberMother,
		"landmark":              "Banjara Hills",
	})
	if code != http.StatusCreated {
		t.Fatalf("create SOS failed: %d %v", code, sosRes)
	}
	caseID := sosRes["case_id"].(string)
	receipt := sosRes["case_receipt"].(string)

	// Alert & accept clinician 1.
	_, a1 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-alert", patientTok, "", map[string]any{"roster_id": roster1, "roster_version": 1})
	_, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/doctor-response", clin1Tok, "", map[string]any{"attempt_id": a1["attempt_id"], "attempt_version": 1, "action": "ACCEPT"})

	// T4B-04: Before grant, clinician clinical evidence read returns 403, yet clinician CAN still request ambulance!
	code, _ = env.doReq(t, "GET", "/v2/sos/cases/"+caseID+"/clinical", clin1Tok, "", nil)
	if code != http.StatusForbidden {
		t.Fatalf("T4B-04 expected 403 when consent not granted, got %d", code)
	}

	// Start active ambulance transport on the case (must survive consent revocation!).
	nowStr := time.Now().UTC().Format(time.RFC3339)
	sig := env.signAnnotation(t, caseID, 1, 0, "BLS", []string{"OXYGEN"}, "URGENT", "Stable transport", facHospital1, "ER", nowStr)
	code, ambRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 1, "prior_revision": 0,
		"fleet_class": "BLS", "equipment": []string{"OXYGEN"}, "acuity": "URGENT",
		"notes": "Stable transport", "destination_hospital_id": facHospital1,
		"unit_code": "ER", "signature_ref": sig, "signed_at": nowStr,
	})
	if code != http.StatusCreated {
		t.Fatalf("ambulance request must not block on Twin consent, got %d: %v", code, ambRes)
	}

	// T4B-19: Caregiver with BOOK-only consent tries consent-share GRANT -> 403; anonymous transport remains accessible!
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(
			ctx,
			`INSERT INTO consent_grants
			  (tenant_id, subject_member_id, grantee_actor_id, purpose, scopes, expires_at, nominee_status, notice_version, sig_algorithm, signature_ref)
			 VALUES ($1, $2, $3, 'PROXY_BOOKING_TEST', ARRAY['BOOK'], now() + INTERVAL '1 hour', 'NONE', 'v1', 'ML-DSA-65', 'test-book-only')`,
			tenantID, memberMother, userCaregiver,
		)
		return struct{}{}, err
	})
	expStr := time.Now().UTC().Add(2 * time.Hour).Format(time.RFC3339)
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/consent-share", caregiverTok, "", map[string]any{
		"mode":                 "GRANT",
		"practitioner_role_id": practRole1,
		"encounter_id":         uuid.NewString(),
		"scopes":               []string{"VIEW", "EMERGENCY_SHARE"},
		"expires_at":           expStr,
	})
	if code != http.StatusForbidden {
		t.Fatalf("T4B-19 booking-only proxy must be denied 403 on Twin consent-share, got %d", code)
	}
	// Anonymous caller transport check remains accessible
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", "", receipt, map[string]any{"actor_kind": "CALLER"})
	if code != http.StatusOK {
		t.Fatalf("anonymous transport must remain accessible, got %d", code)
	}

	// Patient grants consent bound strictly to practRole1.
	code, grantRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/consent-share", patientTok, "", map[string]any{
		"mode":                 "GRANT",
		"practitioner_role_id": practRole1,
		"encounter_id":         uuid.NewString(),
		"scopes":               []string{"VIEW", "EMERGENCY_SHARE"},
		"expires_at":           expStr,
	})
	if code != http.StatusCreated {
		t.Fatalf("patient consent grant expected 201, got %d: %v", code, grantRes)
	}
	grantID := grantRes["grant_id"].(string)

	// Clinician 1 can now read clinical evidence (200), while backup Clinician 2 (practRole2) gets 403!
	code, _ = env.doReq(t, "GET", "/v2/sos/cases/"+caseID+"/clinical", clin1Tok, "", nil)
	if code != http.StatusOK {
		t.Fatalf("expected 200 for named recipient clinician 1, got %d", code)
	}
	code, c2Read := env.doReq(t, "GET", "/v2/sos/cases/"+caseID+"/clinical", clin2Tok, "", nil)
	if code != http.StatusForbidden || c2Read["requires_reprompt"] != true {
		t.Fatalf("T4B-22 backup clinician must NOT read grant bound to practRole1, got %d: %v", code, c2Read)
	}

	// T4B-09: Connect Clinician 1 WebSocket with subject_member_id & case_id, then REVOKE grant -> immediate REVOKE_CLEAR + 403 + transport intact.
	wsURL := strings.Replace(env.httpSrv.URL, "http://", "ws://", 1) +
		fmt.Sprintf("/v2/ws?token=%s&channel=sos_case:%s&subject_member_id=%s&case_id=%s", clin1Tok, caseID, memberMother, caseID)
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial: %v", err)
	}
	var connFrame map[string]any
	if err := conn.ReadJSON(&connFrame); err != nil || connFrame["type"] != "CONNECTED" {
		t.Fatalf("expected CONNECTED ws frame, got %v err=%v", connFrame, err)
	}

	code, revRes := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/consent-share", patientTok, "", map[string]any{
		"mode":     "REVOKE",
		"grant_id": grantID,
	})
	if code != http.StatusOK || int(revRes["ws_streams_cleared"].(float64)) < 1 {
		t.Fatalf("expected REVOKE to clear active WS stream, got %d: %v", code, revRes)
	}

	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var revFrame map[string]any
	if err := conn.ReadJSON(&revFrame); err != nil || revFrame["type"] != "REVOKE_CLEAR" {
		t.Fatalf("expected immediate REVOKE_CLEAR frame on active WS, got %v err=%v", revFrame, err)
	}
	_ = conn.Close()

	// Next protected HTTP read immediately returns 403.
	code, _ = env.doReq(t, "GET", "/v2/sos/cases/"+caseID+"/clinical", clin1Tok, "", nil)
	if code != http.StatusForbidden {
		t.Fatalf("post-revoke clinical read must return 403, got %d", code)
	}

	// Old WS client reconnect with last_cursor must receive REVOKE_CLEAR & close immediately.
	conn2, _, err := websocket.DefaultDialer.Dial(wsURL+"&last_cursor=1", nil)
	if err != nil {
		t.Fatalf("ws reconnect dial: %v", err)
	}
	_ = conn2.SetReadDeadline(time.Now().Add(2 * time.Second))
	var rejFrame map[string]any
	if err := conn2.ReadJSON(&rejFrame); err != nil || rejFrame["type"] != "REVOKE_CLEAR" {
		t.Fatalf("reconnecting revoked client expected REVOKE_CLEAR, got %v err=%v", rejFrame, err)
	}
	_ = conn2.Close()

	// Active ambulance dispatch MUST remain running!
	code, statusRes := env.doReq(t, "GET", "/v2/sos/cases/"+caseID, patientTok, "", nil)
	if code != http.StatusOK || statusRes["ambulance_state"] == "CLOSED" || statusRes["ambulance_state"] == nil {
		t.Fatalf("active ambulance dispatch must remain live after consent revocation, got %v", statusRes)
	}

	// T4B-22: On a second case where grant is staged for practRole1 BEFORE backup practRole2 accepts,
	// backup CANNOT read the staged grant AND replaying GRANT for practRole1 prompts for practRole2 (409).
	case2, r2 := env.createAnonymousSOS(t, false)
	code, stagedGrant := env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/consent-share", patientTok, "", map[string]any{
		"mode":                 "GRANT",
		"practitioner_role_id": practRole1,
		"encounter_id":         uuid.NewString(),
		"scopes":               []string{"VIEW", "EMERGENCY_SHARE"},
		"expires_at":           expStr,
	})
	if code != http.StatusCreated {
		t.Fatalf("staging grant for practRole1 failed: %d %v", code, stagedGrant)
	}
	_, a2 := env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/doctor-alert", "", r2, map[string]any{"roster_id": roster2, "roster_version": 1})
	_, _ = env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/doctor-response", clin2Tok, "", map[string]any{"attempt_id": a2["attempt_id"], "attempt_version": 1, "action": "ACCEPT"})
	code, backupRead := env.doReq(t, "GET", "/v2/sos/cases/"+case2+"/clinical", clin2Tok, "", nil)
	if code != http.StatusForbidden || backupRead["requires_reprompt"] != true {
		t.Fatalf("T4B-22 backup doctor must not activate staged grant for practRole1, got %d: %v", code, backupRead)
	}
	code, mismatchGrant := env.doReq(t, "POST", "/v2/sos/cases/"+case2+"/consent-share", patientTok, "", map[string]any{
		"mode":                 "GRANT",
		"practitioner_role_id": practRole1,
		"encounter_id":         uuid.NewString(),
		"scopes":               []string{"VIEW", "EMERGENCY_SHARE"},
		"expires_at":           expStr,
	})
	if code != http.StatusConflict || mismatchGrant["requires_reprompt"] != true || mismatchGrant["active_lead_role_id"] != practRole2 {
		t.Fatalf("T4B-22 expected 409 prompting for active backup lead practRole2, got %d: %v", code, mismatchGrant)
	}
}

func TestLoop4B_T4B06_T4B07_T4B14_T4B18_FleetTakeoverSignatureAndCrewIsolation(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	hosp1 := facHospital1
	clin1Tok := env.signToken(t, userClinician1, "CLINICIAN", "NONE", &hosp1, true)
	plannerTok := env.signToken(t, userHospFleet, "HOSPITAL_STAFF", "FLEET_PLANNER", &hosp1, true)
	driverTok := env.signToken(t, userDriver, "FIELD_PARTNER", "DRIVER", &hosp1, false)
	param1Tok := env.signToken(t, userParamedic1, "FIELD_PARTNER", "PARAMEDIC", &hosp1, false)
	param2Tok := env.signToken(t, userParamedic2, "FIELD_PARTNER", "PARAMEDIC", &hosp1, false)

	caseID, _ := env.createAnonymousSOS(t, false)
	nowStr := time.Now().UTC().Format(time.RFC3339)

	// Rev 1: CARDIAC annotation (to verify CARDIAC vs NICU_PICU distinct capability sets and MORTUARY rejection!)
	sigCard := env.signAnnotation(t, caseID, 1, 0, "BLS", []string{"OXYGEN"}, "URGENT", "Initial BLS", facHospital1, "ER", nowStr)

	// T4B-18: Invalid/mismatched ML-DSA-65 digest -> 422 rejected!
	code, _ := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 1, "prior_revision": 0,
		"fleet_class": "BLS", "equipment": []string{"OXYGEN"}, "acuity": "URGENT",
		"notes": "TAMPERED NOTES", "destination_hospital_id": facHospital1,
		"unit_code": "ER", "signature_ref": sigCard, "signed_at": nowStr,
	})
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("T4B-18 expected 422 for tampered ML-DSA-65 digest, got %d", code)
	}

	// Valid Rev 1 BLS annotation succeeds.
	code, amb1 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 1, "prior_revision": 0,
		"fleet_class": "BLS", "equipment": []string{"OXYGEN"}, "acuity": "URGENT",
		"notes": "Initial BLS", "destination_hospital_id": facHospital1,
		"unit_code": "ER", "signature_ref": sigCard, "signed_at": nowStr,
	})
	if code != http.StatusCreated {
		t.Fatalf("valid rev-1 annotation failed: %d %v", code, amb1)
	}
	dispatchID := amb1["dispatch_id"].(string)

	// INV-03: Reject MORTUARY vehicle with 422.
	code, _ = env.doReq(t, "POST", "/v2/hospital/dispatch/"+dispatchID+"/plan", plannerTok, "", map[string]any{
		"plan_version": 1, "annotation_revision": 1,
		"vehicle_id": vehicleMortuary, "crew_id": crewOwned1,
		"receiving_site_id": facHospital1, "unit_code": "ER", "fence_epoch": 1,
	})
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("MORTUARY vehicle must be rejected 422, got %d", code)
	}

	// Assign BLS plan v1 (crewOwned1 = driver + paramedic1).
	code, plan1 := env.doReq(t, "POST", "/v2/hospital/dispatch/"+dispatchID+"/plan", plannerTok, "", map[string]any{
		"plan_version": 1, "annotation_revision": 1,
		"vehicle_id": vehicleBLS1, "crew_id": crewOwned1,
		"receiving_site_id": facHospital1, "unit_code": "ER", "fence_epoch": 1,
	})
	if code != http.StatusCreated || plan1["state"] != "ASSIGNED" {
		t.Fatalf("BLS plan v1 failed: %d %v", code, plan1)
	}

	// T4B-07: BLS already moving -> clinician submits ICU upgrade rev 2.
	sigICU := env.signAnnotation(t, caseID, 2, 1, "ICU", []string{"OXYGEN", "VENTILATOR"}, "CRITICAL", "Upgraded to ICU ventilator", facHospital1, "MICU", nowStr)
	code, amb2 := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 2, "prior_revision": 1,
		"fleet_class": "ICU", "equipment": []string{"OXYGEN", "VENTILATOR"}, "acuity": "CRITICAL",
		"notes": "Upgraded to ICU ventilator", "destination_hospital_id": facHospital1,
		"unit_code": "MICU", "signature_ref": sigICU, "signed_at": nowStr,
	})
	if code != http.StatusCreated || amb2["state"] != "REPLAN" {
		t.Fatalf("ICU upgrade expected REPLAN state, got %d: %v", code, amb2)
	}

	// INV-03: Forbid silent downgrade (ICU -> BLS or dropping VENTILATOR).
	sigDowngrade := env.signAnnotation(t, caseID, 3, 2, "BLS", []string{"OXYGEN"}, "LOW", "Silent downgrade", facHospital1, "ER", nowStr)
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 3, "prior_revision": 2,
		"fleet_class": "BLS", "equipment": []string{"OXYGEN"}, "acuity": "LOW",
		"notes": "Silent downgrade", "destination_hospital_id": facHospital1,
		"unit_code": "ER", "signature_ref": sigDowngrade, "signed_at": nowStr,
	})
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("silent downgrade must return 422, got %d", code)
	}

	// Stale annotation_revision=1 rejected with 409.
	code, _ = env.doReq(t, "POST", "/v2/hospital/dispatch/"+dispatchID+"/plan", plannerTok, "", map[string]any{
		"plan_version": 2, "annotation_revision": 1,
		"vehicle_id": vehicleICUPartner, "crew_id": crewPartner1,
		"receiving_site_id": facHospital1, "unit_code": "MICU", "fence_epoch": 1,
		"takeover_ack_ref": "ACK-TAKEOVER-1",
	})
	if code != http.StatusConflict {
		t.Fatalf("stale annotation_revision expected 409, got %d", code)
	}

	// Missing takeover_ack_ref rejected with 422 while incumbent BLS plan remains ASSIGNED.
	code, _ = env.doReq(t, "POST", "/v2/hospital/dispatch/"+dispatchID+"/plan", plannerTok, "", map[string]any{
		"plan_version": 2, "annotation_revision": 2,
		"vehicle_id": vehicleICUPartner, "crew_id": crewPartner1,
		"receiving_site_id": facHospital1, "unit_code": "MICU", "fence_epoch": 1,
	})
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("takeover without takeover_ack_ref expected 422, got %d", code)
	}

	// T4B-06: Mark all OWNED vehicles inactive/unavailable -> fallback to CONTRACTED partner ICU vehicle preserves destination + executes controlled takeover!
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE hospital_fleet_vehicles SET is_active = false WHERE id IN ($1, $2)`, vehicleBLS1, vehicleALS1)
		return struct{}{}, err
	})
	code, plan2 := env.doReq(t, "POST", "/v2/hospital/dispatch/"+dispatchID+"/plan", plannerTok, "", map[string]any{
		"plan_version": 2, "annotation_revision": 2,
		"vehicle_id": vehicleICUPartner, "crew_id": crewPartner1,
		"receiving_site_id": facHospital1, "unit_code": "MICU", "fence_epoch": 1,
		"takeover_ack_ref": "TAKEOVER-ICU-002",
	})
	if code != http.StatusCreated || plan2["controlled_takeover"] != true || plan2["source_pool"] != "CONTRACTED" || plan2["pool_transitioned"] != "CONTRACTED" {
		t.Fatalf("T4B-06/T4B-07 expected CONTRACTED controlled takeover, got %d: %v", code, plan2)
	}

	// T4B-14: Role isolation check after crew replacement (paramedic1 replaced by paramedic2).
	code, drvRes := env.doReq(t, "GET", "/v2/field/assignment?dispatch_id="+dispatchID, driverTok, "", nil)
	if code != http.StatusOK || drvRes["route_only"] != true || drvRes["latest_annotation"] != nil || drvRes["emergency_card"] != nil {
		t.Fatalf("DRIVER must receive route-only without clinical notes/card, got %d: %v", code, drvRes)
	}
	code, _ = env.doReq(t, "GET", "/v2/field/assignment/emergency-card?dispatch_id="+dispatchID, driverTok, "", nil)
	if code != http.StatusForbidden {
		t.Fatalf("DRIVER emergency-card read must return 403, got %d", code)
	}
	code, _ = env.doReq(t, "GET", "/v2/field/assignment?dispatch_id="+dispatchID, param1Tok, "", nil)
	if code != http.StatusForbidden {
		t.Fatalf("replaced old PARAMEDIC must return 403, got %d", code)
	}
	code, param2Res := env.doReq(t, "GET", "/v2/field/assignment?dispatch_id="+dispatchID, param2Tok, "", nil)
	if code != http.StatusOK || param2Res["route_only"] != false {
		t.Fatalf("active PARAMEDIC expected 200 with annotation, got %d: %v", code, param2Res)
	}
	annMap := param2Res["latest_annotation"].(map[string]any)
	if annMap["notes"] != "Upgraded to ICU ventilator" || annMap["fleet_class"] != "ICU" {
		t.Fatalf("active PARAMEDIC must see decrypted latest signed annotation, got %v", annMap)
	}

	// INV-03: CARDIAC and NICU_PICU are distinct capability sets (cannot switch CARDIAC -> NICU_PICU).
	caseSpec, _ := env.createAnonymousSOS(t, false)
	sigCardiac := env.signAnnotation(t, caseSpec, 1, 0, "CARDIAC", []string{"DEFIB"}, "CRITICAL", "STEMI", facHospital1, "CCU", nowStr)
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseSpec+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 1, "prior_revision": 0,
		"fleet_class": "CARDIAC", "equipment": []string{"DEFIB"}, "acuity": "CRITICAL",
		"notes": "STEMI", "destination_hospital_id": facHospital1,
		"unit_code": "CCU", "signature_ref": sigCardiac, "signed_at": nowStr,
	})
	if code != http.StatusCreated {
		t.Fatalf("CARDIAC rev-1 failed: %d", code)
	}
	sigNicu := env.signAnnotation(t, caseSpec, 2, 1, "NICU_PICU", []string{"DEFIB"}, "CRITICAL", "Switch", facHospital1, "NICU", nowStr)
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+caseSpec+"/ambulance", clin1Tok, "", map[string]any{
		"actor_kind": "CLINICIAN", "revision": 2, "prior_revision": 1,
		"fleet_class": "NICU_PICU", "equipment": []string{"DEFIB"}, "acuity": "CRITICAL",
		"notes": "Switch", "destination_hospital_id": facHospital1,
		"unit_code": "NICU", "signature_ref": sigNicu, "signed_at": nowStr,
	})
	if code != http.StatusUnprocessableEntity {
		t.Fatalf("CARDIAC -> NICU_PICU silent capability swap must be rejected 422, got %d", code)
	}
}

func TestLoop4B_AC03_T4B10_T4B15_BedsDivertHmsAdtAndFailoverQuarantine(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	hosp1 := facHospital1
	bedMgrTok := env.signToken(t, userHospBed, "HOSPITAL_STAFF", "BED_MANAGER", &hosp1, true)
	plannerTok := env.signToken(t, userHospFleet, "HOSPITAL_STAFF", "FLEET_PLANNER", &hosp1, true)
	govTok := env.signToken(t, userGovOp1, "GOVERNANCE_OPS", "NONE", nil, true)

	// Hold BED_ICU_1.
	code, hold1 := env.doReq(t, "POST", "/v2/beds/"+bedICU1+"/holds", bedMgrTok, "", map[string]any{
		"facility_id": facHospital1, "expected_version": 1,
	})
	if code != http.StatusCreated {
		t.Fatalf("bed hold 1 failed: %d %v", code, hold1)
	}
	hold1ID := hold1["hold_id"].(string)

	// Competing hold on BED_ICU_1 returns 409 with staffed alternatives!
	code, conflictRes := env.doReq(t, "POST", "/v2/beds/"+bedICU1+"/holds", bedMgrTok, "", map[string]any{
		"facility_id": facHospital1, "expected_version": 1,
	})
	if code != http.StatusConflict || len(conflictRes["alternatives"].([]any)) == 0 {
		t.Fatalf("expected 409 with staffed alternatives, got %d: %v", code, conflictRes)
	}

	// T4B-10: DIVERT locks BED_ICU_2 BEFORE releasing hold1 on BED_ICU_1.
	code, divRes := env.doReq(t, "POST", "/v2/beds/"+bedICU2+"/holds", bedMgrTok, "", map[string]any{
		"facility_id":      facHospital1,
		"expected_version": 1,
		"mode":             "DIVERT",
		"prior_hold_id":    hold1ID,
	})
	if code != http.StatusCreated || divRes["prior_bed_released_id"] != bedICU1 {
		t.Fatalf("T4B-10 DIVERT failed: %d %v", code, divRes)
	}
	hold2ID := divRes["hold_id"].(string)

	// HMS ADT conflicting admission on held BED_ICU_2 quarantines bed while preserving hold2ID.
	adtEventID := uuid.NewString()
	adtMsg := fmt.Sprintf("HMS_ADT:%s:%s:%s:%d:%s", adtEventID, facHospital1, bedICU2, 10, "ADMITTED")
	mac := hmac.New(sha256.New, []byte(env.cfg.KMSLocalMasterKeyHex))
	mac.Write([]byte(adtMsg))
	adtSig := "HMAC-SHA256:" + hex.EncodeToString(mac.Sum(nil))
	code, adtRes := env.doReq(t, "POST", "/v2/hms/adt", "", "", map[string]any{
		"event_id": adtEventID, "facility_id": facHospital1, "bed_id": bedICU2,
		"hms_source_seq": 10, "event_type": "ADMITTED", "sender_signature": adtSig,
	})
	if code != http.StatusOK || adtRes["operational_status"] != "QUARANTINED" || adtRes["hold_preserved"] != true {
		t.Fatalf("HMS ADT conflict expected QUARANTINED with preserved hold, got %d: %v", code, adtRes)
	}

	// AC-03 / T4B-15: Regional failover quarantine bumps fence_epoch=5; stale expiry replay (fence_epoch=1) and stale plan event are rejected!
	code, qRes := env.doReq(t, "POST", "/v2/beds/failover-quarantine", govTok, "", map[string]any{
		"facility_id": facHospital1, "fence_epoch": 5, "reason": "PRIMARY_REGION_FAILOVER",
	})
	if code != http.StatusOK || qRes["pool_quarantined"] != true {
		t.Fatalf("failover-quarantine failed: %d %v", code, qRes)
	}

	// Replay stale expiry -> 409, bed remains quarantined, no second hold!
	code, _ = env.doReq(t, "POST", "/v2/beds/holds/"+hold2ID+"/expire", bedMgrTok, "", map[string]any{"fence_epoch": 1})
	if code != http.StatusConflict {
		t.Fatalf("AC-03 stale expiry replay must return 409, got %d", code)
	}

	// Backdate hold2 expires_at and run TimerWorker.SweepBedHoldExpiry -> quarantines instead of freeing!
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE hospital_bed_holds SET expires_at = now() - INTERVAL '1 minute' WHERE id = $1`, hold2ID)
		return struct{}{}, err
	})
	_, qCount, err := env.srv.TimerWorker.SweepBedHoldExpiry(ctx)
	if err != nil || qCount != 1 {
		t.Fatalf("expected sweeper to keep failover hold quarantined, got qCount=%d err=%v", qCount, err)
	}

	// Stale dispatch plan event (fence_epoch=1 < 5) rejected with 409.
	caseID, receipt := env.createAnonymousSOS(t, false)
	_, amb := env.doReq(t, "POST", "/v2/sos/cases/"+caseID+"/ambulance", "", receipt, map[string]any{"actor_kind": "CALLER"})
	code, _ = env.doReq(t, "POST", "/v2/hospital/dispatch/"+amb["dispatch_id"].(string)+"/plan", plannerTok, "", map[string]any{
		"plan_version": 1, "annotation_revision": 0,
		"vehicle_id": vehicleBLS1, "crew_id": crewOwned1,
		"receiving_site_id": facHospital1, "unit_code": "ER", "fence_epoch": 1,
	})
	if code != http.StatusConflict {
		t.Fatalf("T4B-15 stale fence_epoch plan replay must return 409, got %d", code)
	}

	// Admissions signs physical census reconciliation at fence_epoch=6 -> clears quarantine for confirmed free beds.
	reconcile := true
	code, recRes := env.doReq(t, "POST", "/v2/beds/failover-quarantine", bedMgrTok, "", map[string]any{
		"facility_id": facHospital1, "fence_epoch": 6, "reason": "PHYSICAL_CENSUS_SIGNED",
		"reconcile_census": &reconcile, "available_bed_ids": []string{bedICU1},
	})
	if code != http.StatusOK || recRes["census_signed"] != true {
		t.Fatalf("census reconciliation failed: %d %v", code, recRes)
	}
}

func TestLoop4B_AC14_T4B16_BloodRingLifecycleAndCrossCaseIndependence(t *testing.T) {
	env := setupTestEnv(t)
	ctx := context.Background()

	hosp1 := facHospital1
	officerTok := env.signToken(t, userHospBlood, "HOSPITAL_STAFF", "BLOOD_OFFICER", &hosp1, true)
	otherStaffTok := env.signToken(t, userHospBed, "HOSPITAL_STAFF", "BED_MANAGER", &hosp1, true)

	// Start an active SOS doctor case simultaneously (T4B-16) so we prove closing SOS never resets/closes Blood.
	sosCaseID, sosReceipt := env.createAnonymousSOS(t, false)
	_, sosAlert := env.doReq(t, "POST", "/v2/sos/cases/"+sosCaseID+"/doctor-alert", "", sosReceipt, map[string]any{
		"roster_id": roster1, "roster_version": 1,
	})
	origSosSupDue := sosAlert["supervisor_due_at"].(string)

	// Create DRAFT blood case -> zero alerts before verification!
	code, draftRes := env.doReq(t, "POST", "/v2/blood/cases", officerTok, "", map[string]any{
		"facility_id": facHospital1, "component_type": "SDP", "blood_group": "O+", "units_needed": 3, "urgency_mode": "CRITICAL",
	})
	if code != http.StatusCreated || draftRes["status"] != "DRAFT" || int(draftRes["alerts_dispatched"].(float64)) != 0 {
		t.Fatalf("DRAFT blood case must emit zero alerts, got %d: %v", code, draftRes)
	}
	bloodID := draftRes["blood_case_id"].(string)

	// Ring 1 skip check (< 3 eligible donors in 5km -> skips immediately to 10km!).
	env.donors.SetCount(2)
	code, verRes := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/verify", officerTok, "", map[string]any{
		"verified_until": time.Now().UTC().Add(2 * time.Hour).Format(time.RFC3339),
	})
	if code != http.StatusOK || verRes["ring_1_skipped"] != true || int(verRes["current_ring_km"].(float64)) != 10 {
		t.Fatalf("expected Ring 1 skip to 10km when <3 donors, got %d: %v", code, verRes)
	}

	// T4B-16: Close SOS doctor case during active verified blood case -> blood case remains open & SOS sup deadline wasn't reset!
	code, _ = env.doReq(t, "POST", "/v2/sos/cases/"+sosCaseID+"/close", "", sosReceipt, nil)
	if code != http.StatusOK {
		t.Fatalf("close sos case failed: %d", code)
	}
	code, bCheck := env.doReq(t, "GET", "/v2/blood/cases/"+bloodID, officerTok, "", nil)
	if code != http.StatusOK || bCheck["status"] != "BROADCAST" {
		t.Fatalf("T4B-16 closing SOS must leave verified blood case open, got %d: %v", code, bCheck)
	}
	if origSosSupDue == "" {
		t.Fatalf("expected non-empty SOS supervisor_due_at")
	}

	// Concentric ring expansion at +10m -> 15km, +15m -> 20km.
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE blood_sos_cases SET verified_at = now() - INTERVAL '16 minutes' WHERE id = $1`, bloodID)
		return struct{}{}, err
	})
	_, _, expanded, err := env.srv.TimerWorker.SweepBloodRingsAndCommitments(ctx)
	if err != nil || expanded != 1 {
		t.Fatalf("expected ring expansion to 20km, got expanded=%d err=%v", expanded, err)
	}
	_, bCheck = env.doReq(t, "GET", "/v2/blood/cases/"+bloodID, officerTok, "", nil)
	if int(bCheck["current_ring_km"].(float64)) != 20 {
		t.Fatalf("expected 20km ring at +16m, got %v", bCheck)
	}

	// Donor commitment + Blood bank commitment -> donor withdrawal -> partial bank expiry -> counters reconcile once!
	donorActor := uuid.NewString()
	bankActor := uuid.NewString()
	code, dCommit := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/commit", officerTok, "", map[string]any{
		"source_type": "DONOR", "actor_ref_id": donorActor, "units_committed": 1,
		"expires_at": time.Now().UTC().Add(30 * time.Minute).Format(time.RFC3339),
	})
	if code != http.StatusCreated || int(dCommit["units_confirmed"].(float64)) != 1 {
		t.Fatalf("donor commit failed: %d %v", code, dCommit)
	}
	code, bCommit := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/commit", officerTok, "", map[string]any{
		"source_type": "BLOOD_BANK", "actor_ref_id": bankActor, "units_committed": 2,
		"expires_at": time.Now().UTC().Add(30 * time.Minute).Format(time.RFC3339),
	})
	if code != http.StatusCreated || int(bCommit["units_confirmed"].(float64)) != 3 {
		t.Fatalf("bank commit failed: %d %v", code, bCommit)
	}

	// Withdraw donor commitment twice (with different Idempotency-Keys) -> decrements ONCE!
	donorCommitID := dCommit["commitment_id"].(string)
	code, w1 := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/withdraw", officerTok, "", map[string]any{"commitment_id": donorCommitID})
	if code != http.StatusOK || int(w1["units_confirmed"].(float64)) != 2 || w1["already_released"] != false {
		t.Fatalf("first withdraw expected 2 units remaining, got %d: %v", code, w1)
	}
	code, w2 := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/withdraw", officerTok, "", map[string]any{"commitment_id": donorCommitID})
	if code != http.StatusOK || int(w2["units_confirmed"].(float64)) != 2 || w2["already_released"] != true {
		t.Fatalf("duplicate withdraw must not double-decrement, got %d: %v", code, w2)
	}

	// Expire partial bank commitment -> units_confirmed drops to 0 cleanly.
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE blood_commitments SET expires_at = now() - INTERVAL '1 minute' WHERE id = $1`, bCommit["commitment_id"])
		return struct{}{}, err
	})
	expCommits, _, _, err := env.srv.TimerWorker.SweepBloodRingsAndCommitments(ctx)
	if err != nil || expCommits != 1 {
		t.Fatalf("expected 1 expired blood commitment, got %d err=%v", expCommits, err)
	}

	// verified_until expiry pauses alerts & rejects new commitments until officer revalidates (AC-14).
	_, _ = db.WithSystemTx(ctx, env.pool, func(ctx context.Context, tx pgx.Tx) (struct{}, error) {
		_, err := tx.Exec(ctx, `UPDATE blood_sos_cases SET verified_until = now() - INTERVAL '1 minute' WHERE id = $1`, bloodID)
		return struct{}{}, err
	})
	_, pausedCases, _, err := env.srv.TimerWorker.SweepBloodRingsAndCommitments(ctx)
	if err != nil || pausedCases != 1 {
		t.Fatalf("expected 1 paused blood case on verified_until expiry, got %d err=%v", pausedCases, err)
	}
	code, _ = env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/commit", officerTok, "", map[string]any{
		"source_type": "DONOR", "actor_ref_id": uuid.NewString(), "units_committed": 1,
		"expires_at": time.Now().UTC().Add(10 * time.Minute).Format(time.RFC3339),
	})
	if code != http.StatusConflict {
		t.Fatalf("commit on expired verified_until paused case must return 409, got %d", code)
	}
	// Revalidate with fresh verified_until
	code, _ = env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/verify", officerTok, "", map[string]any{
		"verified_until": time.Now().UTC().Add(1 * time.Hour).Format(time.RFC3339),
	})
	if code != http.StatusOK {
		t.Fatalf("blood officer revalidation failed: %d", code)
	}

	// Only BLOOD_OFFICER can close; non-officer gets 403!
	code, _ = env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/close", otherStaffTok, "", nil)
	if code != http.StatusForbidden {
		t.Fatalf("non-BLOOD_OFFICER close must return 403, got %d", code)
	}

	// Connect WS subscriber + open masked telephony bridge -> Close emits <3s retraction & terminates bridge!
	wsURL := strings.Replace(env.httpSrv.URL, "http://", "ws://", 1) +
		fmt.Sprintf("/v2/ws?token=%s&channel=blood_case:%s", officerTok, bloodID)
	conn, _, err := websocket.DefaultDialer.Dial(wsURL, nil)
	if err != nil {
		t.Fatalf("ws dial blood: %v", err)
	}
	var connMsg map[string]any
	_ = conn.ReadJSON(&connMsg)

	bridgeID, _ := env.telephony.OpenMaskedBridge(ctx, bloodID, "bank:"+bankActor, "officer:"+userHospBlood)
	startClose := time.Now()
	code, closeRes := env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/close", officerTok, "", map[string]any{"outcome": "FULFILLED"})
	elapsed := time.Since(startClose)
	if code != http.StatusOK || int(closeRes["bridges_terminated"].(float64)) != 1 || elapsed > 3*time.Second {
		t.Fatalf("AC-14 close expected <3s and 1 terminated bridge, got %d (%v): %v", code, elapsed, closeRes)
	}
	_ = bridgeID
	if len(env.telephony.ActiveBridgeIDsForCase(bloodID)) != 0 {
		t.Fatalf("all masked bridges for closed blood case must be terminated")
	}

	_ = conn.SetReadDeadline(time.Now().Add(2 * time.Second))
	var retractMsg map[string]any
	if err := conn.ReadJSON(&retractMsg); err != nil || retractMsg["event_type"] != "BLOOD_CASE_RETRACTED" {
		t.Fatalf("expected immediate BLOOD_CASE_RETRACTED WS frame, got %v err=%v", retractMsg, err)
	}
	_ = conn.Close()

	// Late confirmation after closure returns 410 without reopening!
	code, _ = env.doReq(t, "POST", "/v2/blood/cases/"+bloodID+"/commit", officerTok, "", map[string]any{
		"source_type": "DONOR", "actor_ref_id": uuid.NewString(), "units_committed": 1,
		"expires_at": time.Now().UTC().Add(10 * time.Minute).Format(time.RFC3339),
	})
	if code != http.StatusGone {
		t.Fatalf("late confirmation after blood case closure must return 410, got %d", code)
	}
}
