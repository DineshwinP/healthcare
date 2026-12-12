---
trigger: always_on
description: Enforce AarogyaTwin v1 invariants (INV-01 through INV-12), zero-mock database integration tests, and Go/Next.js subagent separation.
---

# AarogyaTwin v1 Engineering Invariants & Agent Rules

All code, database migrations, API handlers, event consumers, and tests in this workspace must strictly enforce `INV-01` through `INV-12` and the execution rules below.

## 1. Non-Negotiable Invariants (`INV-01` – `INV-12`)

1. **INV-01 — Zero Commercial Ranking in SOS (`AC-20`):**
   - Doctor, facility, and ER SOS search/ranking (`POST /v2/sos/doctors/search`) must exclude all ad-boost, sponsorship, commission, or insurer-panel weighting fields.
   - Rank exclusively by verified specialty/capability match tier, route ETA, distance (`ST_DWithin` on facility point), and stable IDs. Missing GPS returns `DESK` mode; never log caller free-text descriptions.

2. **INV-02 — Anonymous Transport Independence (`AC-05`):**
   - Ambulance dispatch (`POST /v2/sos/cases/{id}/ambulance`) must succeed without an account, ABHA ID, QR emergency card, or confirmed hospital bed.
   - Transport dispatch and parallel bed search must never block on doctor acceptance or Family Health Twin consent.

3. **INV-03 — Single Serialized Dispatch & CAS (`AC-21`):**
   - Loop 4B specialist `ACCEPT` (`POST /v2/sos/cases/{id}/doctor-response`) must execute an atomic compare-and-swap (CAS) in PostgreSQL so at most one clinical lead owns a case; stale, losing, or superseded claims must return HTTP `409` (`VERSION_CONFLICT`).
   - Caller and clinician transport triggers merge into a single `dispatch_id` per `(tenant_id, sos_case_id)`.
   - Clinician upgrades append a signed annotation revision (`revision = prior_revision + 1`) and must never downgrade unresolved clinical requirements without a new signed revision and planner acknowledgement.

4. **INV-04 — Sole-Writer Pharmacy Inventory Ledger (`AC-07`):**
   - Only the inventory service writes per `(facility, SKU, lot)` in `inventory_ledger`; `pharmacy_stock` is a read-only projection.
   - Enforce `0 <= reserved <= on_hand` and `sale_price <= MRP` (identical tax and pack basis) inside conditional SQL transactions, lock expired/recalled lots on every write and sale, and quarantine shortfalls immediately.

5. **INV-05 — Immutable 10-Min Quote Lock (`AC-02`):**
   - Checkout quotes (`checkout_quote_locks`, `expires_at = created_at + 10 minutes`) are immutable snapshots and may be consumed at most once (`consumed_order_id` unique) upon order commit.
   - Late payment capture against an expired quote or expired hold must close unfulfilled and auto-reverse 100% once.

6. **INV-06 — Rx Version Binding & Escalation (`AC-01`):**
   - Every dispense line binds to the current signed Rx version.
   - Any prescription correction or withdrawal atomically blocks remaining unfulfilled superseded units and future reminders, emits `rx.superseded.v1`, and pages the duty pharmacist if unacknowledged within 5 minutes.

7. **INV-07 — Typed Provenance & `< 0.85` AI Amber Gate (`AC-04`, `AC-06`):**
   - Every derived clinical fact must link a typed provenance reference: `DOCUMENT_BOX` (document, page, normalized box), `SIGNED_RESOURCE` (resource ID, immutable version, signature), or `STRUCTURED_FIELD` (accession/encounter, field path).
   - Any AI extraction with confidence `< 0.85`, ambiguous decimal, missing strength/dose, or unmapped NFI-2026 salt (regardless of confidence) must route to mandatory `AMBER_REVIEW` and never auto-activate an actionable schedule or order.

8. **INV-08 — Live Grant Check on Every Read (`AC-22`):**
   - Re-evaluate active patient `consent_grant` (`grant_version`, `expires_at`, `revoked_at`) server-side on every Twin read, WebSocket event/reconnect, and WADO-RS presigned DICOM URL issuance.
   - Revocation instantly terminates clinical views, streams, and URLs (`403`), while active ambulance transport remains live.

9. **INV-09 — Zero Raw PCI & Zero PII in Logs/Events (`AC-10`):**
   - Accept payment cards only via hosted or gateway-tokenized flows.
   - Never log, persist in telemetry, or publish raw PAN, CVV/CVC, raw coordinates, callback phone numbers, media secrets/tokens, or raw clinical free-text in logs, traces, error responses, receipts, or Kafka event payloads (Kafka envelopes carry opaque `payload_ref` UUIDs only).

10. **INV-10 — Dual Breach Clock & 180-Day India Logs (`AC-09`, `AC-24`):**
    - Retain ICT/security logs inside the Indian region for a rolling 180 days, isolated from clinical payloads.
    - Confirmed reportable security incidents trigger two independent statutory breach clocks: `<= 6 hours` to CERT-In and `<= 72 hours` to DPBI + affected Data Principals (in regional language).
    - Enforce DigiLocker/ABHA guardian verification before minor (`< 18`) onboarding (with zero behavioral tracking/profiling) and two-person ops review for DPDP §14 nominee activation.

11. **INV-11 — Crypto-Agile Hybrid PQC Stack (`AC-23`):**
    - Enforce TLS 1.3 with `X25519 + ML-KEM-768` (FIPS 203) on compatible private links and per-record `AES-256-GCM` wrapped via regional KMS/HSM.
    - Sign operational transactions (grants, e-Rx payloads, Loop 4B clinical annotations) with `ML-DSA-65` (FIPS 204) and long-horizon archival records (lifelong consent receipts, audit checkpoints, legal-hold exports) with stateless `SLH-DSA` (FIPS 205), recording algorithm ID and key version on every envelope. Preserve mandated ABDM Fidelius / NHCX JWE exchange wire formats where required.

12. **INV-12 — Strict External Adapter Isolation (`AC-24`):**
    - Isolate all external vendors and regional rails behind typed adapter ports (`MapsRoutingPort` -> Mappls/Google Maps, `TelephonyBridgePort` -> Exotel/Twilio, `EdgeInferencePort` -> LiteRT-LM/llama.cpp, `PQCKeySignerPort`, plus payment gateways, ABDM, NHCX, HMS/LIS, pharmacy POS) so corridors and vendors swap with zero core domain code edits.

## 2. Database & Integration Testing Rules (Zero-Mock Boundary)

- **NEVER mock PostgreSQL transactions, Row-Level Security (RLS) policies, partial unique indexes, exclusion constraints, or Go `pgx` CAS queries in integration tests.**
- Always run integration and concurrency tests against a real PostGIS-enabled PostgreSQL instance (and Redis when testing fenced leases) started from `infra/docker-compose.yml`.
- Test doubles are permitted **only** behind typed `INV-12` external adapter ports (maps, telephony, edge AI, payment gateways, NHCX/ABDM sandboxes).

## 3. Multi-Service Subagent Delegation

- When a task spans both the Go emergency engine (`services/emergency-engine`) and the Next.js web application (`apps/web`), **delegate Go implementation and Next.js implementation to separate subagents** so each subagent maintains clean context, strict sole-writer boundaries, and language-specific toolchain focus.
- Verify shared HTTP/JSON/Kafka contracts and run end-to-end phase verification only after both subagent workstreams land.
