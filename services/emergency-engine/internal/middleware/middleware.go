package middleware

import (
	"bufio"
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const DefaultPilotTenantID = "11111111-1111-4111-8111-111111111111"

// ErrorCode mirrors @aarogyatwin/contracts ErrorCodeSchema.
type ErrorCode string

const (
	CodeValidationError            ErrorCode = "VALIDATION_ERROR"
	CodeUnknownFields              ErrorCode = "UNKNOWN_FIELDS"
	CodeCommercialRankingForbidden ErrorCode = "COMMERCIAL_RANKING_FORBIDDEN"
	CodeUnauthorized               ErrorCode = "UNAUTHORIZED"
	CodeForbidden                  ErrorCode = "FORBIDDEN"
	CodeNotFound                   ErrorCode = "NOT_FOUND"
	CodeVersionConflict            ErrorCode = "VERSION_CONFLICT"
	CodeKeyReuse                   ErrorCode = "KEY_REUSE"
	CodeResourceLocked             ErrorCode = "RESOURCE_LOCKED"
	CodeCaseClosed                 ErrorCode = "CASE_CLOSED"
	CodeTokenExpired               ErrorCode = "TOKEN_EXPIRED"
	CodeDomainRuleViolation        ErrorCode = "DOMAIN_RULE_VIOLATION"
	CodeRateLimited                ErrorCode = "RATE_LIMITED"
	CodeServiceUnavailable         ErrorCode = "SERVICE_UNAVAILABLE"
)

type FieldError struct {
	Field   string `json:"field"`
	RuleID  string `json:"rule_id"`
	Message string `json:"message"`
}

type AppError struct {
	StatusCode     int
	Code           ErrorCode
	Retryable      bool
	CurrentVersion *int
	FieldErrors    []FieldError
	Message        string
	Extra          map[string]any
}

func (e *AppError) Error() string {
	if e.Message != "" {
		return e.Message
	}
	return string(e.Code)
}

func HTTPStatusForCode(code ErrorCode) int {
	switch code {
	case CodeValidationError, CodeUnknownFields, CodeCommercialRankingForbidden:
		return http.StatusBadRequest
	case CodeUnauthorized:
		return http.StatusUnauthorized
	case CodeForbidden:
		return http.StatusForbidden
	case CodeNotFound:
		return http.StatusNotFound
	case CodeVersionConflict, CodeKeyReuse, CodeResourceLocked:
		return http.StatusConflict
	case CodeCaseClosed, CodeTokenExpired:
		return http.StatusGone
	case CodeDomainRuleViolation:
		return http.StatusUnprocessableEntity
	case CodeRateLimited:
		return http.StatusTooManyRequests
	case CodeServiceUnavailable:
		return http.StatusServiceUnavailable
	default:
		return http.StatusInternalServerError
	}
}

func NewAppError(code ErrorCode, message string) *AppError {
	status := HTTPStatusForCode(code)
	retryable := status == http.StatusConflict || status == http.StatusTooManyRequests || status == http.StatusServiceUnavailable
	return &AppError{
		StatusCode: status,
		Code:       code,
		Retryable:  retryable,
		Message:    message,
	}
}

func NewConflictError(message string, currentVersion *int) *AppError {
	err := NewAppError(CodeVersionConflict, message)
	err.CurrentVersion = currentVersion
	return err
}

func WriteJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func WriteError(w http.ResponseWriter, correlationID string, err error) {
	if correlationID == "" {
		correlationID = uuid.NewString()
	}
	var appErr *AppError
	if errors.As(err, &appErr) {
		body := map[string]any{
			"code":           appErr.Code,
			"retryable":      appErr.Retryable,
			"correlation_id": correlationID,
		}
		if appErr.CurrentVersion != nil {
			body["current_version"] = *appErr.CurrentVersion
		}
		if len(appErr.FieldErrors) > 0 {
			body["field_errors"] = appErr.FieldErrors
		}
		if appErr.Message != "" {
			body["message"] = appErr.Message
		}
		for k, v := range appErr.Extra {
			body[k] = v
		}
		WriteJSON(w, appErr.StatusCode, body)
		return
	}
	WriteJSON(w, http.StatusInternalServerError, map[string]any{
		"code":           "INTERNAL_ERROR",
		"retryable":      false,
		"correlation_id": correlationID,
		"message":        "Internal emergency engine error",
	})
}

// AuthClaims matches core-api JWT HS256 payload schema.
type AuthClaims struct {
	Sub          string   `json:"sub"`
	TenantID     string   `json:"tenantId"`
	Role         string   `json:"role"`
	SubRole      string   `json:"subRole"`
	OrgID        *string  `json:"orgId"`
	MFAVerified  bool     `json:"mfaVerified"`
	StepUpScopes []string `json:"stepUpScopes"`
	Exp          int64    `json:"exp"`
	JTI          string   `json:"jti"`
}

func SignAccessToken(secret string, claims AuthClaims, ttl time.Duration) (string, error) {
	headerBytes, _ := json.Marshal(map[string]string{"alg": "HS256", "typ": "JWT"})
	claims.Exp = time.Now().Add(ttl).Unix()
	if claims.JTI == "" {
		claims.JTI = uuid.NewString()
	}
	if claims.StepUpScopes == nil {
		claims.StepUpScopes = []string{}
	}
	payloadBytes, err := json.Marshal(claims)
	if err != nil {
		return "", err
	}
	h := base64.RawURLEncoding.EncodeToString(headerBytes)
	p := base64.RawURLEncoding.EncodeToString(payloadBytes)
	data := h + "." + p
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(data))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return data + "." + sig, nil
}

func VerifyAccessToken(secret, token string) (*AuthClaims, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[0] == "" || parts[1] == "" || parts[2] == "" {
		return nil, NewAppError(CodeUnauthorized, "Invalid token format")
	}

	headerRaw, err := base64.RawURLEncoding.DecodeString(parts[0])
	if err != nil {
		return nil, NewAppError(CodeUnauthorized, "Invalid token header")
	}
	var hdr struct {
		Alg string `json:"alg"`
	}
	if err := json.Unmarshal(headerRaw, &hdr); err != nil || hdr.Alg != "HS256" {
		return nil, NewAppError(CodeUnauthorized, "Unsupported token algorithm")
	}

	data := parts[0] + "." + parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(data))
	expectedSig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	if subtle.ConstantTimeCompare([]byte(parts[2]), []byte(expectedSig)) != 1 {
		return nil, NewAppError(CodeUnauthorized, "Invalid token signature")
	}

	payloadRaw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return nil, NewAppError(CodeUnauthorized, "Invalid token payload")
	}
	var claims AuthClaims
	if err := json.Unmarshal(payloadRaw, &claims); err != nil {
		return nil, NewAppError(CodeUnauthorized, "Malformed token claims")
	}
	if claims.Exp <= time.Now().Unix() {
		return nil, NewAppError(CodeUnauthorized, "Access token expired")
	}
	if _, err := uuid.Parse(claims.Sub); err != nil {
		return nil, NewAppError(CodeUnauthorized, "Invalid subject claim")
	}
	if _, err := uuid.Parse(claims.TenantID); err != nil {
		return nil, NewAppError(CodeUnauthorized, "Invalid tenant claim")
	}
	return &claims, nil
}

func ExtractOptionalClaims(r *http.Request, secret string) (*AuthClaims, error) {
	authHeader := r.Header.Get("Authorization")
	if authHeader == "" {
		return nil, nil
	}
	if !strings.HasPrefix(authHeader, "Bearer ") {
		return nil, NewAppError(CodeUnauthorized, "Invalid authorization scheme")
	}
	token := strings.TrimSpace(strings.TrimPrefix(authHeader, "Bearer "))
	if token == "" {
		return nil, NewAppError(CodeUnauthorized, "Empty bearer token")
	}
	return VerifyAccessToken(secret, token)
}

func ExtractRequiredClaims(r *http.Request, secret string) (*AuthClaims, error) {
	claims, err := ExtractOptionalClaims(r, secret)
	if err != nil {
		return nil, err
	}
	if claims == nil {
		return nil, NewAppError(CodeUnauthorized, "Missing bearer authorization")
	}
	return claims, nil
}

type MutatingHeaders struct {
	IdempotencyKey string
	CorrelationID  string
	TenantID       string
}

func ParseMutatingHeaders(r *http.Request) (MutatingHeaders, error) {
	idem := strings.TrimSpace(r.Header.Get("Idempotency-Key"))
	corr := strings.TrimSpace(r.Header.Get("X-Correlation-Id"))
	tenant := strings.TrimSpace(r.Header.Get("X-Tenant-Id"))

	var fes []FieldError
	if _, err := uuid.Parse(idem); err != nil {
		fes = append(fes, FieldError{Field: "idempotency-key", RuleID: "REQUIRED_HEADER", Message: "Must be a valid UUID"})
	}
	if _, err := uuid.Parse(corr); err != nil {
		fes = append(fes, FieldError{Field: "x-correlation-id", RuleID: "REQUIRED_HEADER", Message: "Must be a valid UUID"})
	}
	if _, err := uuid.Parse(tenant); err != nil {
		fes = append(fes, FieldError{Field: "x-tenant-id", RuleID: "REQUIRED_HEADER", Message: "Must be a valid UUID"})
	}
	if len(fes) > 0 {
		err := NewAppError(CodeValidationError, "Missing or invalid required mutating headers (Idempotency-Key, X-Correlation-Id, X-Tenant-Id)")
		err.FieldErrors = fes
		return MutatingHeaders{}, err
	}
	return MutatingHeaders{
		IdempotencyKey: idem,
		CorrelationID:  corr,
		TenantID:       tenant,
	}, nil
}

func ParseCorrelationAndTenant(r *http.Request, fallbackTenant string) (string, string) {
	corr := strings.TrimSpace(r.Header.Get("X-Correlation-Id"))
	if _, err := uuid.Parse(corr); err != nil {
		corr = uuid.NewString()
	}
	tenant := strings.TrimSpace(r.Header.Get("X-Tenant-Id"))
	if _, err := uuid.Parse(tenant); err != nil {
		if fallbackTenant != "" {
			tenant = fallbackTenant
		} else {
			tenant = DefaultPilotTenantID
		}
	}
	return corr, tenant
}

// DecodeStrictJSON reads body with DisallowUnknownFields() and rejects trailing garbage or unknown keys (INV-01).
func DecodeStrictJSON(r *http.Request, dst any) ([]byte, error) {
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		return nil, NewAppError(CodeValidationError, "Failed reading request body")
	}
	if len(bytes.TrimSpace(raw)) == 0 {
		return nil, NewAppError(CodeValidationError, "Empty JSON request body")
	}

	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(dst); err != nil {
		msg := err.Error()
		if strings.Contains(msg, "unknown field") {
			return raw, NewAppError(CodeUnknownFields, msg)
		}
		return raw, NewAppError(CodeValidationError, "Invalid JSON payload")
	}
	if dec.More() {
		return raw, NewAppError(CodeValidationError, "Unexpected trailing JSON data")
	}
	var trailing any
	if err := dec.Decode(&trailing); err != io.EOF {
		return raw, NewAppError(CodeValidationError, "Unexpected trailing JSON tokens")
	}
	return raw, nil
}

// RejectCommercialKeys checks raw JSON recursively for forbidden commercial/ad/sponsor/fee/insurer ranking keys (INV-01).
func RejectCommercialKeys(raw []byte) error {
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil
	}
	if badKey := findCommercialKey(parsed); badKey != "" {
		appErr := NewAppError(CodeCommercialRankingForbidden, fmt.Sprintf("Commercial ranking key %q is forbidden in SOS search (INV-01)", badKey))
		appErr.FieldErrors = []FieldError{{
			Field:   badKey,
			RuleID:  "INV_01_NO_COMMERCIAL_RANKING",
			Message: "Commercial, sponsorship, ad, fee, commission, or insurer-panel fields are rejected",
		}}
		return appErr
	}
	return nil
}

var commercialSubstrings = []string{
	"ad_boost", "adboost", "ad_weight", "ad_rank", "sponsored", "sponsor",
	"commission", "fee", "price", "tariff", "insurer", "tpa", "panel",
	"promo", "bid", "paid_tier", "boost", "commercial",
}

func findCommercialKey(val any) string {
	switch v := val.(type) {
	case map[string]any:
		for k, child := range v {
			lk := strings.ToLower(k)
			for _, sub := range commercialSubstrings {
				if strings.Contains(lk, sub) {
					return k
				}
			}
			if found := findCommercialKey(child); found != "" {
				return found
			}
		}
	case []any:
		for _, item := range v {
			if found := findCommercialKey(item); found != "" {
				return found
			}
		}
	}
	return ""
}

func SHA256Hex(b []byte) string {
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:])
}

// VerifyCaseReceiptConstantTime verifies X-Case-Receipt against stored CHAR(64) SHA-256 hex digest.
func VerifyCaseReceiptConstantTime(receipt, storedHash string) bool {
	if receipt == "" || len(storedHash) != 64 {
		return false
	}
	candidate := SHA256Hex([]byte(receipt))
	return subtle.ConstantTimeCompare([]byte(candidate), []byte(storedHash)) == 1
}

// RunWithIdempotency enforces PostgreSQL-backed idempotency_records and strips ephemeral credentials before storage.
func RunWithIdempotency[T any](
	ctx context.Context,
	tx pgx.Tx,
	tenantID string,
	actorScope string,
	operation string,
	idempotencyKey string,
	canonicalReq any,
	execute func(ctx context.Context) (int, T, error),
) (int, T, bool, error) {
	var zero T
	reqBytes, err := json.Marshal(canonicalReq)
	if err != nil {
		return 0, zero, false, err
	}
	reqHash := SHA256Hex(reqBytes)

	var existingHash string
	var existingStatus int
	var existingRespBytes []byte
	err = tx.QueryRow(
		ctx,
		`SELECT request_sha256, http_status, response_jsonb
		   FROM idempotency_records
		  WHERE tenant_id = $1
		    AND actor_scope = $2
		    AND operation = $3
		    AND idempotency_key = $4
		    AND expires_at > now()`,
		tenantID,
		actorScope,
		operation,
		idempotencyKey,
	).Scan(&existingHash, &existingStatus, &existingRespBytes)
	if err == nil {
		if existingHash != reqHash {
			return 0, zero, false, NewAppError(CodeKeyReuse, "Idempotency-Key reused with different request payload")
		}
		var replayed T
		if uErr := json.Unmarshal(existingRespBytes, &replayed); uErr != nil {
			return 0, zero, false, uErr
		}
		return existingStatus, replayed, true, nil
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return 0, zero, false, err
	}

	status, body, err := execute(ctx)
	if err != nil {
		return 0, zero, false, err
	}

	rawBody, err := json.Marshal(body)
	if err != nil {
		return 0, zero, false, err
	}
	sanitized := stripEphemeralKeys(rawBody)

	_, err = tx.Exec(
		ctx,
		`INSERT INTO idempotency_records
		  (tenant_id, actor_scope, operation, idempotency_key, request_sha256, http_status, response_jsonb, expires_at)
		 VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, now() + INTERVAL '48 hours')
		 ON CONFLICT (tenant_id, actor_scope, operation, idempotency_key) DO NOTHING`,
		tenantID,
		actorScope,
		operation,
		idempotencyKey,
		reqHash,
		status,
		string(sanitized),
	)
	if err != nil {
		return 0, zero, false, err
	}
	return status, body, false, nil
}

func stripEphemeralKeys(raw []byte) []byte {
	var parsed any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return raw
	}
	cleaned := stripRecursive(parsed)
	out, err := json.Marshal(cleaned)
	if err != nil {
		return raw
	}
	return out
}

func stripRecursive(val any) any {
	switch v := val.(type) {
	case map[string]any:
		out := make(map[string]any, len(v))
		for k, child := range v {
			lk := strings.ToLower(k)
			if lk == "token" || lk == "livekit_token" || lk == "ephemeral_token" || lk == "secret" {
				continue
			}
			out[k] = stripRecursive(child)
		}
		return out
	case []any:
		out := make([]any, len(v))
		for i, item := range v {
			out[i] = stripRecursive(item)
		}
		return out
	default:
		return val
	}
}

var redactedLogAttrKeys = map[string]bool{
	"pan": true, "card": true, "cvv": true, "cvc": true,
	"phone": true, "email": true, "notes": true, "description": true,
	"transcript": true, "verbatim": true, "lat": true, "lon": true,
	"token": true, "secret": true, "password": true, "receipt": true,
}

func sanitizeSlogAttr(_ []string, a slog.Attr) slog.Attr {
	norm := strings.ToLower(strings.ReplaceAll(strings.ReplaceAll(a.Key, "_", ""), "-", ""))
	for blocked := range redactedLogAttrKeys {
		if strings.Contains(norm, blocked) {
			return slog.String(a.Key, "[REDACTED]")
		}
	}
	return a
}

// NewPIISafeLogger constructs a JSON slog logger that enforces INV-09 redaction.
func NewPIISafeLogger() *slog.Logger {
	handler := slog.NewJSONHandler(os.Stdout, &slog.HandlerOptions{
		Level:       slog.LevelInfo,
		ReplaceAttr: sanitizeSlogAttr,
	})
	return slog.New(handler)
}

type statusCaptureWriter struct {
	http.ResponseWriter
	status int
}

func (w *statusCaptureWriter) WriteHeader(code int) {
	w.status = code
	w.ResponseWriter.WriteHeader(code)
}

func (w *statusCaptureWriter) Hijack() (net.Conn, *bufio.ReadWriter, error) {
	hj, ok := w.ResponseWriter.(http.Hijacker)
	if !ok {
		return nil, nil, errors.New("underlying ResponseWriter does not implement http.Hijacker")
	}
	w.status = http.StatusSwitchingProtocols
	return hj.Hijack()
}

func (w *statusCaptureWriter) Flush() {
	if fl, ok := w.ResponseWriter.(http.Flusher); ok {
		fl.Flush()
	}
}

func (w *statusCaptureWriter) Unwrap() http.ResponseWriter {
	return w.ResponseWriter
}

// RequestLogger emits structured non-PII HTTP audit logs (INV-09).
func RequestLogger(logger *slog.Logger) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			start := time.Now()
			corrID, tenantID := ParseCorrelationAndTenant(r, "")
			cw := &statusCaptureWriter{ResponseWriter: w, status: http.StatusOK}
			next.ServeHTTP(cw, r)
			logger.Info("http_request",
				slog.String("method", r.Method),
				slog.String("path", r.URL.Path),
				slog.Int("status", cw.status),
				slog.Int64("duration_ms", time.Since(start).Milliseconds()),
				slog.String("correlation_id", corrID),
				slog.String("tenant_id", tenantID),
			)
		})
	}
}
