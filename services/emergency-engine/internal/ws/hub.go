package ws

import (
	"context"
	"net/http"
	"strconv"
	"sync"
	"sync/atomic"

	"github.com/aarogyatwin/emergency-engine/internal/db"
	"github.com/aarogyatwin/emergency-engine/internal/middleware"
	"github.com/gorilla/websocket"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type subscription struct {
	conn            *websocket.Conn
	writeMu         sync.Mutex
	closed          bool
	tenantID        string
	actorID         string
	role            string
	subjectMemberID string
	caseID          string
	channel         string
	cursor          int64
}

func (s *subscription) sendJSON(v any) error {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.closed {
		return websocket.ErrCloseSent
	}
	return s.conn.WriteJSON(v)
}

func (s *subscription) closeWithReason(code int, reason string) {
	s.writeMu.Lock()
	defer s.writeMu.Unlock()
	if s.closed {
		return
	}
	s.closed = true
	_ = s.conn.WriteMessage(websocket.CloseMessage, websocket.FormatCloseMessage(code, reason))
	_ = s.conn.Close()
}

// Hub manages WebSocket subscriptions with live PostgreSQL consent_grants enforcement (INV-08).
type Hub struct {
	pool         *pgxpool.Pool
	jwtSecret    string
	upgrader     websocket.Upgrader
	mu           sync.RWMutex
	subs         map[*subscription]struct{}
	globalCursor atomic.Int64
}

func NewHub(pool *pgxpool.Pool, jwtSecret string) *Hub {
	h := &Hub{
		pool:      pool,
		jwtSecret: jwtSecret,
		upgrader: websocket.Upgrader{
			CheckOrigin: func(_ *http.Request) bool { return true },
		},
		subs: make(map[*subscription]struct{}),
	}
	h.globalCursor.Store(1)
	return h
}

// CheckLiveConsentGrant validates consent_grants live against PostgreSQL (INV-08).
func CheckLiveConsentGrant(
	ctx context.Context,
	pool *pgxpool.Pool,
	tenantID string,
	actorID string,
	role string,
	subjectMemberID string,
	caseID string,
	requiredScope string,
) (bool, error) {
	if pool == nil || subjectMemberID == "" {
		return false, nil
	}
	return db.WithTenantTx(ctx, pool, tenantID, actorID, func(ctx context.Context, tx pgx.Tx) (bool, error) {
		var userID *string
		var primaryUserID string
		err := tx.QueryRow(
			ctx,
			`SELECT fm.user_id::text, f.primary_user_id::text
			   FROM family_members fm
			   JOIN families f ON f.id = fm.family_id
			  WHERE fm.id = $1 AND fm.tenant_id = $2`,
			subjectMemberID,
			tenantID,
		).Scan(&userID, &primaryUserID)
		if err != nil {
			return false, nil
		}
		if (role == "PATIENT" || role == "FAMILY_CAREGIVER") && ((userID != nil && *userID == actorID) || primaryUserID == actorID) {
			return true, nil
		}

		if caseID != "" && role == "CLINICIAN" {
			var clinicianRoleID string
			err := tx.QueryRow(
				ctx,
				`SELECT practitioner_role_id::text
				   FROM clinician_emergency_roster
				  WHERE practitioner_user_id = $1 AND tenant_id = $2
				  LIMIT 1`,
				actorID,
				tenantID,
			).Scan(&clinicianRoleID)
			if err != nil {
				return false, nil
			}
			var grantID string
			err = tx.QueryRow(
				ctx,
				`SELECT id::text
				   FROM consent_grants
				  WHERE tenant_id = $1
				    AND subject_member_id = $2
				    AND case_id = $3
				    AND grantee_role_id = $4
				    AND (grantee_actor_id IS NULL OR grantee_actor_id = $5)
				    AND revoked_at IS NULL
				    AND starts_at <= now()
				    AND expires_at > now()
				    AND ($6 = ANY(scopes) OR 'EMERGENCY_SHARE' = ANY(scopes))
				    AND nominee_status IN ('NONE', 'ACTIVE')
				  ORDER BY grant_version DESC, created_at DESC
				  LIMIT 1`,
				tenantID,
				subjectMemberID,
				caseID,
				clinicianRoleID,
				actorID,
				requiredScope,
			).Scan(&grantID)
			return err == nil, nil
		}

		var grantID string
		err = tx.QueryRow(
			ctx,
			`SELECT id::text
			   FROM consent_grants
			  WHERE tenant_id = $1
			    AND subject_member_id = $2
			    AND grantee_actor_id = $3
			    AND revoked_at IS NULL
			    AND starts_at <= now()
			    AND expires_at > now()
			    AND ($4 = ANY(scopes) OR 'EMERGENCY_SHARE' = ANY(scopes))
			    AND nominee_status IN ('NONE', 'ACTIVE')
			  ORDER BY grant_version DESC, created_at DESC
			  LIMIT 1`,
			tenantID,
			subjectMemberID,
			actorID,
			requiredScope,
		).Scan(&grantID)
		return err == nil, nil
	})
}

func (h *Hub) HandleWS(w http.ResponseWriter, r *http.Request) {
	conn, err := h.upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	q := r.URL.Query()
	token := q.Get("token")
	channel := q.Get("channel")
	subjectMemberID := q.Get("subject_member_id")
	caseID := q.Get("case_id")
	lastCursor, _ := strconv.ParseInt(q.Get("last_cursor"), 10, 64)

	sub := &subscription{
		conn:            conn,
		channel:         channel,
		subjectMemberID: subjectMemberID,
		caseID:          caseID,
		cursor:          lastCursor,
	}

	if token == "" || channel == "" {
		_ = sub.sendJSON(map[string]any{"type": "ERROR", "code": "UNAUTHORIZED"})
		sub.closeWithReason(websocket.ClosePolicyViolation, "Missing token or channel")
		return
	}

	claims, err := middleware.VerifyAccessToken(h.jwtSecret, token)
	if err != nil {
		_ = sub.sendJSON(map[string]any{"type": "ERROR", "code": "UNAUTHORIZED"})
		sub.closeWithReason(websocket.ClosePolicyViolation, "Invalid token")
		return
	}
	sub.tenantID = claims.TenantID
	sub.actorID = claims.Sub
	sub.role = claims.Role

	if subjectMemberID != "" {
		ok, err := CheckLiveConsentGrant(r.Context(), h.pool, claims.TenantID, claims.Sub, claims.Role, subjectMemberID, caseID, "VIEW")
		if err != nil || !ok {
			_ = sub.sendJSON(map[string]any{
				"type":              "REVOKE_CLEAR",
				"code":              "FORBIDDEN",
				"subject_member_id": subjectMemberID,
				"case_id":           caseID,
			})
			sub.closeWithReason(websocket.ClosePolicyViolation, "Consent revoked or denied")
			return
		}
	}

	h.mu.Lock()
	h.subs[sub] = struct{}{}
	h.mu.Unlock()

	cur := h.globalCursor.Load()
	_ = sub.sendJSON(map[string]any{
		"type":              "CONNECTED",
		"channel":           sub.channel,
		"current_cursor":    cur,
		"requires_snapshot": sub.cursor > 0 && sub.cursor < cur,
	})

	// Read loop detects client disconnect cleanly.
	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}

	h.mu.Lock()
	delete(h.subs, sub)
	h.mu.Unlock()
	sub.closeWithReason(websocket.CloseNormalClosure, "Client closed")
}

func (h *Hub) PublishChannelFrame(
	ctx context.Context,
	channel string,
	tenantID string,
	subjectMemberID string,
	payloadRef string,
	eventType string,
) {
	seq := h.globalCursor.Add(1)
	targets := h.snapshotByChannel(tenantID, channel)

	for _, sub := range targets {
		if sub.subjectMemberID != "" {
			allowed, err := CheckLiveConsentGrant(ctx, h.pool, sub.tenantID, sub.actorID, sub.role, sub.subjectMemberID, sub.caseID, "VIEW")
			if err != nil || !allowed {
				_ = sub.sendJSON(map[string]any{
					"type":              "REVOKE_CLEAR",
					"cursor":            seq,
					"subject_member_id": sub.subjectMemberID,
					"case_id":           sub.caseID,
				})
				sub.closeWithReason(websocket.ClosePolicyViolation, "Consent revoked")
				h.removeSub(sub)
				continue
			}
		}
		if err := sub.sendJSON(map[string]any{
			"type":        "DELTA",
			"event_type":  eventType,
			"channel":     channel,
			"cursor":      seq,
			"payload_ref": payloadRef,
		}); err != nil {
			h.removeSub(sub)
		}
	}
}

// BroadcastEvent sends an unauthenticated/operational delta (such as ambulance dispatch or blood retraction) without touching clinical consent streams.
func (h *Hub) BroadcastEvent(channel string, tenantID string, eventType string, payloadRef string, extra map[string]any) {
	seq := h.globalCursor.Add(1)
	targets := h.snapshotByChannel(tenantID, channel)
	frame := map[string]any{
		"type":        "DELTA",
		"event_type":  eventType,
		"channel":     channel,
		"cursor":      seq,
		"payload_ref": payloadRef,
	}
	for k, v := range extra {
		frame[k] = v
	}
	for _, sub := range targets {
		if err := sub.sendJSON(frame); err != nil {
			h.removeSub(sub)
		}
	}
}

// RevokeMemberStreams emits REVOKE_CLEAR and terminates clinical WS streams immediately while keeping non-clinical transport streams alive (INV-08).
func (h *Hub) RevokeMemberStreams(tenantID, subjectMemberID, caseID string) int {
	h.mu.RLock()
	var targets []*subscription
	for sub := range h.subs {
		if sub.tenantID != tenantID {
			continue
		}
		if (subjectMemberID != "" && sub.subjectMemberID == subjectMemberID) ||
			(caseID != "" && sub.caseID == caseID && sub.subjectMemberID != "") {
			targets = append(targets, sub)
		}
	}
	h.mu.RUnlock()

	closed := 0
	for _, sub := range targets {
		_ = sub.sendJSON(map[string]any{
			"type":              "REVOKE_CLEAR",
			"subject_member_id": sub.subjectMemberID,
			"case_id":           sub.caseID,
		})
		sub.closeWithReason(websocket.ClosePolicyViolation, "Consent revoked")
		h.removeSub(sub)
		closed++
	}
	return closed
}

// CloseAll closes all active WebSocket connections on graceful shutdown.
func (h *Hub) CloseAll() {
	h.mu.Lock()
	targets := make([]*subscription, 0, len(h.subs))
	for sub := range h.subs {
		targets = append(targets, sub)
		delete(h.subs, sub)
	}
	h.mu.Unlock()

	for _, sub := range targets {
		sub.closeWithReason(websocket.CloseGoingAway, "Server shutdown")
	}
}

func (h *Hub) snapshotByChannel(tenantID, channel string) []*subscription {
	h.mu.RLock()
	defer h.mu.RUnlock()
	var out []*subscription
	for sub := range h.subs {
		if sub.tenantID == tenantID && sub.channel == channel {
			out = append(out, sub)
		}
	}
	return out
}

func (h *Hub) removeSub(sub *subscription) {
	h.mu.Lock()
	delete(h.subs, sub)
	h.mu.Unlock()
}
