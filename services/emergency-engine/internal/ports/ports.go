package ports

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"strings"
	"sync"
	"time"

	"github.com/cloudflare/circl/sign/mldsa/mldsa65"
	"github.com/google/uuid"
)

// INV-12 Typed External Adapter Ports — zero vendor coupling in domain code.

var ErrMapsUnavailable = errors.New("maps routing adapter unavailable")

type GeoCoordinates struct {
	Lat       float64  `json:"lat"`
	Lon       float64  `json:"lon"`
	AccuracyM *float64 `json:"accuracy_m,omitempty"`
}

type RouteETAResult struct {
	DistanceM int       `json:"distance_m"`
	ETAS      int       `json:"eta_s"`
	Source    string    `json:"source"`
	AsOf      time.Time `json:"as_of"`
}

// MapsRoutingPort isolates geocoding and ETA routing providers (Mappls / Google Maps).
type MapsRoutingPort interface {
	Geocode(ctx context.Context, landmark, locale string) (*GeoCoordinates, error)
	RouteETA(ctx context.Context, origin, dest GeoCoordinates) (*RouteETAResult, error)
}

// TelephonyBridgePort isolates masked PSTN rings and dual-party callback bridges (Exotel / Twilio).
type TelephonyBridgePort interface {
	TriggerMaskedRing(ctx context.Context, caseID, attemptID, targetRef string) (string, error)
	OpenMaskedBridge(ctx context.Context, caseID, partyARef, partyBRef string) (string, error)
	TerminateBridge(ctx context.Context, bridgeID string) error
}

// PQCSignatureEnvelope holds FIPS 204 ML-DSA-65 signature metadata.
type PQCSignatureEnvelope struct {
	Algorithm    string `json:"algorithm"`
	KeyVersion   string `json:"key_version"`
	SignatureB64 string `json:"signature_b64"`
}

// PQCKeySignerPort isolates post-quantum transaction signing and AES-256-GCM DEK wrapping.
type PQCKeySignerPort interface {
	SignTx(ctx context.Context, canonicalDigest []byte) (PQCSignatureEnvelope, error)
	VerifyTx(ctx context.Context, canonicalDigest []byte, envelope PQCSignatureEnvelope) (bool, error)
	WrapRecordDEK(ctx context.Context, plainDek []byte, contextAad string) (string, error)
	UnwrapRecordDEK(ctx context.Context, wrappedDek string, contextAad string) ([]byte, error)
	EncryptPayload(ctx context.Context, plaintext []byte, aad string) ([]byte, error)
	DecryptPayload(ctx context.Context, ciphertext []byte, aad string) ([]byte, error)
}

// CirclPQCAdapter implements PQCKeySignerPort using cloudflare/circl ML-DSA-65 (FIPS 204) and AES-256-GCM.
type CirclPQCAdapter struct {
	pk         *mldsa65.PublicKey
	sk         *mldsa65.PrivateKey
	masterKey  []byte
	keyVersion string
}

const defaultDevHex = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"

// NewCirclPQCAdapter deterministically derives an ML-DSA-65 keypair and configures AES-256-GCM wrapping.
func NewCirclPQCAdapter(seedHex, masterKeyHex, keyVersion string) (*CirclPQCAdapter, error) {
	if seedHex == "" {
		seedHex = defaultDevHex
	}
	if masterKeyHex == "" {
		masterKeyHex = defaultDevHex
	}
	if keyVersion == "" {
		keyVersion = "pqc-kms-v1"
	}

	txHash := sha256.Sum256([]byte("ml-dsa-65:" + seedHex))
	var seed [mldsa65.SeedSize]byte
	copy(seed[:], txHash[:])
	pk, sk := mldsa65.NewKeyFromSeed(&seed)

	padded := masterKeyHex
	if len(padded) < 64 {
		padded = padded + strings.Repeat("0", 64-len(padded))
	}
	masterKey, err := hex.DecodeString(padded[:64])
	if err != nil {
		return nil, fmt.Errorf("decode master key hex: %w", err)
	}

	return &CirclPQCAdapter{
		pk:         pk,
		sk:         sk,
		masterKey:  masterKey,
		keyVersion: keyVersion,
	}, nil
}

func (a *CirclPQCAdapter) SignTx(_ context.Context, canonicalDigest []byte) (PQCSignatureEnvelope, error) {
	sig := make([]byte, mldsa65.SignatureSize)
	if err := mldsa65.SignTo(a.sk, canonicalDigest, nil, false, sig); err != nil {
		return PQCSignatureEnvelope{}, fmt.Errorf("mldsa65 sign: %w", err)
	}
	return PQCSignatureEnvelope{
		Algorithm:    "ML-DSA-65",
		KeyVersion:   a.keyVersion,
		SignatureB64: base64.StdEncoding.EncodeToString(sig),
	}, nil
}

func (a *CirclPQCAdapter) VerifyTx(_ context.Context, canonicalDigest []byte, envelope PQCSignatureEnvelope) (bool, error) {
	if envelope.Algorithm != "ML-DSA-65" || envelope.SignatureB64 == "" {
		return false, nil
	}
	sig, err := base64.StdEncoding.DecodeString(envelope.SignatureB64)
	if err != nil {
		sig, err = base64.RawStdEncoding.DecodeString(envelope.SignatureB64)
		if err != nil {
			return false, nil
		}
	}
	if len(sig) != mldsa65.SignatureSize {
		return false, nil
	}
	return mldsa65.Verify(a.pk, canonicalDigest, nil, sig), nil
}

type wrappedDekJSON struct {
	V   string `json:"v"`
	Alg string `json:"alg"`
	IV  string `json:"iv"`
	CT  string `json:"ct"`
}

func (a *CirclPQCAdapter) WrapRecordDEK(_ context.Context, plainDek []byte, contextAad string) (string, error) {
	block, err := aes.NewCipher(a.masterKey)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	iv := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, iv); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nil, iv, plainDek, []byte(contextAad))
	raw, err := json.Marshal(wrappedDekJSON{
		V:   a.keyVersion,
		Alg: "AES-256-GCM",
		IV:  base64.StdEncoding.EncodeToString(iv),
		CT:  base64.StdEncoding.EncodeToString(sealed),
	})
	if err != nil {
		return "", err
	}
	return string(raw), nil
}

func (a *CirclPQCAdapter) UnwrapRecordDEK(_ context.Context, wrappedDek string, contextAad string) ([]byte, error) {
	var parsed wrappedDekJSON
	if err := json.Unmarshal([]byte(wrappedDek), &parsed); err != nil {
		return nil, err
	}
	iv, err := base64.StdEncoding.DecodeString(parsed.IV)
	if err != nil {
		return nil, err
	}
	ct, err := base64.StdEncoding.DecodeString(parsed.CT)
	if err != nil {
		return nil, err
	}
	block, err := aes.NewCipher(a.masterKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	return gcm.Open(nil, iv, ct, []byte(contextAad))
}

func (a *CirclPQCAdapter) EncryptPayload(_ context.Context, plaintext []byte, aad string) ([]byte, error) {
	block, err := aes.NewCipher(a.masterKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, []byte(aad)), nil
}

func (a *CirclPQCAdapter) DecryptPayload(_ context.Context, ciphertext []byte, aad string) ([]byte, error) {
	block, err := aes.NewCipher(a.masterKey)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ns := gcm.NonceSize()
	if len(ciphertext) < ns {
		return nil, errors.New("ciphertext too short")
	}
	return gcm.Open(nil, ciphertext[:ns], ciphertext[ns:], []byte(aad))
}

// MockMapsAdapter implements MapsRoutingPort with controllable failure flags for T4B-13 testing.
type MockMapsAdapter struct {
	mu          sync.RWMutex
	failGeocode bool
	failRouting bool
	sourceName  string
}

func NewMockMapsAdapter(sourceName string) *MockMapsAdapter {
	if sourceName == "" {
		sourceName = "mock_mappls_corridor"
	}
	return &MockMapsAdapter{sourceName: sourceName}
}

func (m *MockMapsAdapter) SetFailGeocode(v bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.failGeocode = v
}

func (m *MockMapsAdapter) SetFailRouting(v bool) {
	m.mu.Lock()
	defer m.mu.Unlock()
	m.failRouting = v
}

var pilotLandmarks = map[string]GeoCoordinates{
	"banjara hills": {Lat: 17.4156, Lon: 78.4347},
	"jubilee hills": {Lat: 17.4319, Lon: 78.4071},
	"charminar":     {Lat: 17.3616, Lon: 78.4747},
	"secunderabad":  {Lat: 17.4399, Lon: 78.4983},
	"hitech city":   {Lat: 17.4435, Lon: 78.3772},
}

func (m *MockMapsAdapter) Geocode(_ context.Context, landmark, _ string) (*GeoCoordinates, error) {
	m.mu.RLock()
	fail := m.failGeocode
	m.mu.RUnlock()
	if fail {
		return nil, ErrMapsUnavailable
	}
	lower := strings.ToLower(landmark)
	for k, c := range pilotLandmarks {
		if strings.Contains(lower, k) {
			cp := c
			return &cp, nil
		}
	}
	return &GeoCoordinates{Lat: 17.385, Lon: 78.4867}, nil
}

func (m *MockMapsAdapter) RouteETA(_ context.Context, origin, dest GeoCoordinates) (*RouteETAResult, error) {
	m.mu.RLock()
	fail := m.failRouting
	src := m.sourceName
	m.mu.RUnlock()
	if fail {
		return nil, ErrMapsUnavailable
	}
	straight := HaversineMeters(origin, dest)
	roadMeters := int(math.Round(float64(straight) * 1.25))
	eta := int(math.Round(float64(roadMeters) / 8.33))
	if eta < 60 {
		eta = 60
	}
	return &RouteETAResult{
		DistanceM: roadMeters,
		ETAS:      eta,
		Source:    src,
		AsOf:      time.Now().UTC(),
	}, nil
}

// HaversineMeters computes straight-line Earth distance in meters.
func HaversineMeters(a, b GeoCoordinates) int {
	toRad := func(deg float64) float64 { return deg * math.Pi / 180.0 }
	const R = 6371000.0
	dLat := toRad(b.Lat - a.Lat)
	dLon := toRad(b.Lon - a.Lon)
	s1 := math.Sin(dLat / 2)
	s2 := math.Sin(dLon / 2)
	h := s1*s1 + math.Cos(toRad(a.Lat))*math.Cos(toRad(b.Lat))*s2*s2
	return int(math.Round(2 * R * math.Asin(math.Sqrt(h))))
}

// RecordedBridgeAction captures anonymized call/bridge lifecycle actions without PII (INV-09).
type RecordedBridgeAction struct {
	Kind       string    `json:"kind"`
	CaseID     string    `json:"case_id,omitempty"`
	AttemptID  string    `json:"attempt_id,omitempty"`
	CallSid    string    `json:"call_sid,omitempty"`
	BridgeID   string    `json:"bridge_id,omitempty"`
	OccurredAt time.Time `json:"occurred_at"`
}

// MockTelephonyAdapter implements TelephonyBridgePort and records calls/bridges & terminations.
type MockTelephonyAdapter struct {
	mu            sync.Mutex
	providerName  string
	activeBridges map[string]string // bridgeID -> caseID
	history       []RecordedBridgeAction
}

func NewMockTelephonyAdapter(providerName string) *MockTelephonyAdapter {
	if providerName == "" {
		providerName = "mock_exotel"
	}
	return &MockTelephonyAdapter{
		providerName:  providerName,
		activeBridges: make(map[string]string),
	}
}

func (t *MockTelephonyAdapter) TriggerMaskedRing(_ context.Context, caseID, attemptID, _ string) (string, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	callSid := fmt.Sprintf("%s_ring_%s", t.providerName, uuid.NewString())
	t.history = append(t.history, RecordedBridgeAction{
		Kind:       "RING",
		CaseID:     caseID,
		AttemptID:  attemptID,
		CallSid:    callSid,
		OccurredAt: time.Now().UTC(),
	})
	return callSid, nil
}

func (t *MockTelephonyAdapter) OpenMaskedBridge(_ context.Context, caseID, _, _ string) (string, error) {
	t.mu.Lock()
	defer t.mu.Unlock()
	bridgeID := fmt.Sprintf("%s_br_%s", t.providerName, uuid.NewString())
	t.activeBridges[bridgeID] = caseID
	t.history = append(t.history, RecordedBridgeAction{
		Kind:       "BRIDGE_OPEN",
		CaseID:     caseID,
		BridgeID:   bridgeID,
		OccurredAt: time.Now().UTC(),
	})
	return bridgeID, nil
}

func (t *MockTelephonyAdapter) TerminateBridge(_ context.Context, bridgeID string) error {
	t.mu.Lock()
	defer t.mu.Unlock()
	caseID := t.activeBridges[bridgeID]
	delete(t.activeBridges, bridgeID)
	t.history = append(t.history, RecordedBridgeAction{
		Kind:       "BRIDGE_TERMINATE",
		CaseID:     caseID,
		BridgeID:   bridgeID,
		OccurredAt: time.Now().UTC(),
	})
	return nil
}

// ActiveBridgeIDsForCase returns active masked bridge IDs associated with a case.
func (t *MockTelephonyAdapter) ActiveBridgeIDsForCase(caseID string) []string {
	t.mu.Lock()
	defer t.mu.Unlock()
	var ids []string
	for bridgeID, cid := range t.activeBridges {
		if cid == caseID {
			ids = append(ids, bridgeID)
		}
	}
	return ids
}

// ActiveBridgeCount returns the number of open bridges.
func (t *MockTelephonyAdapter) ActiveBridgeCount() int {
	t.mu.Lock()
	defer t.mu.Unlock()
	return len(t.activeBridges)
}

// History returns a race-safe snapshot of recorded telephony bridge events.
func (t *MockTelephonyAdapter) History() []RecordedBridgeAction {
	t.mu.Lock()
	defer t.mu.Unlock()
	out := make([]RecordedBridgeAction, len(t.history))
	copy(out, t.history)
	return out
}
