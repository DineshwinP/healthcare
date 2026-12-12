# AGENTS.md — AarogyaTwin v1 Engineering Rules & Verification Protocol

Every engineer and AI agent working in this repository MUST enforce all rules below without exception.

---

## 1. Non-Negotiable Invariants (`INV-01` – `INV-12`)

| ID | Invariant | Mandatory Enforcement Rule | Primary Gate |
| :--- | :--- | :--- | :--- |
| **INV-01** | Zero Commercial Ranking in SOS | `POST /v2/sos/doctors/search` rejects ad/sponsor/fee query keys (`400`) and ranks strictly by `(match_tier ASC, route_eta_s ASC NULLS LAST, distance_m ASC, facility_id ASC, roster_id ASC)`. Missing location returns `DESK` mode; free text is never logged. | `AC-20`, `T4B-11` |
| **INV-02** | Anonymous Transport Independence | `POST /v2/sos` and `POST /v2/sos/cases/{id}/ambulance` work without login, ABHA, QR card, or confirmed bed, and NEVER block on doctor acceptance or Family Twin consent. | `AC-05`, `T4B-04`, `T4B-05` |
| **INV-03** | Single Serialized Dispatch & CAS | Specialist `ACCEPT` executes atomic PostgreSQL CAS (`409` on stale/losing claims). Caller & clinician ambulance intents serialize into one `(tenant_id, sos_case_id)` dispatch. Clinician upgrades are append-only (`revision = prior_revision + 1`) and never silently downgrade unresolved acuity/equipment. | `AC-21`, `T4B-03`, `T4B-07`, `T4B-12` |
| **INV-04** | Sole-Writer Pharmacy Inventory | Only inventory service transactions mutate `pharmacy_inventory_items` per `(facility_id, sku, batch_no)`; `pharmacy_stock` is read-only. SQL enforces `0 <= reserved <= on_hand` and `sale_price_minor <= mrp_minor`. POS shortfalls (`observed < reserved`) immediately quarantine the lot and block availability. | `AC-07` |
| **INV-05** | Immutable 10-Min Quote Lock | `checkout_quote_locks` (`expires_at = created_at + 10 min`) freeze seller, lines, tax rule version, and minor totals and are consumed at most once (`consumed_order_id` unique). Late payment capture after expiry closes unfulfilled and initiates exactly one 100% refund. | `AC-02` |
| **INV-06** | Rx Version Binding & Escalation | `pharmacy_order_lines` bind to `(medication_order_id, bound_rx_version)`. Rx corrections emit `rx.superseded.v1`, freeze unfulfilled superseded units, cancel future reminders, preserve delivered units, refund paid unfulfilled units once, and page the duty pharmacist if unacknowledged at `+5 min`. | `AC-01` |
| **INV-07** | Typed Provenance & `< 0.85` Amber Gate | Every `clinical_facts` row links to `DOCUMENT_BOX`, `SIGNED_RESOURCE`, or `STRUCTURED_FIELD`. AI extractions with `confidence < 0.85`, ambiguous decimal, missing dose/strength, or unmapped NFI-2026 salt (even at `0.99`) enter `AMBER_REVIEW` and cannot activate schedules or orders. | `AC-04`, `AC-06` |
| **INV-08** | Live Grant Check on Every Read | Every clinical read, attachment resolver, and WebSocket frame/reconnect validates `consent_grants` (`revoked_at IS NULL AND expires_at > now()`). Revocation immediately returns `403`, emits `REVOKE_CLEAR`, and closes streams while keeping active ambulance transport running. | `AC-22`, `T4B-09` |
| **INV-09** | Zero Raw PCI & Zero PII in Logs/Events | Hosted/tokenized payments only. Never log, store in telemetry, return in errors, or publish to Kafka raw PAN, CVV/CVC, coordinates, callback phone numbers, media tokens, presigned URLs, or clinical free-text. Kafka events carry opaque `payload_ref` UUIDs only. | `AC-10`, `verify-phase` |
| **INV-10** | Dual Breach Clock & 180-Day India Logs | Security incidents run independent `6h` (CERT-In) and `72h` (DPBI + Data Principals) clocks and persist immutable rolling 180-day ICT logs in India-region MinIO WORM storage. Minor (`<18`) creation requires DigiLocker/ABHA guardian proof (`tracking_disabled = true`); DPDP §14 nominee activation requires 2 distinct Governance operators. | `AC-09`, `AC-24` |
| **INV-11** | Crypto-Agile Hybrid PQC Stack | Per-record `AES-256-GCM` DEKs wrapped via KMS; operational transactions signed with `ML-DSA-65` (FIPS 204); archival records signed with `SLH-DSA` (FIPS 205); `algorithm_id` + `key_version` recorded on every envelope. | `AC-23`, `T4B-18` |
| **INV-12** | Strict External Adapter Isolation | Maps/routing, masked telephony, edge AI, payment gateways, and PQC signing sit strictly behind typed port interfaces (`MapsRoutingPort`, `TelephonyBridgePort`, `EdgeInferencePort`, `PaymentGatewayPort`, `PQCKeySignerPort`). | `AC-24` |

---

## 2. Database, Concurrency & Anti-Drift Rules

1. **Zero-Mock Boundary:** NEVER mock PostgreSQL transactions, RLS policies (`SET LOCAL app.current_tenant_id`, `app.current_actor_id`), partial unique indexes, exclusion constraints, or Go `pgx` CAS queries in integration tests. Run all DB/CAS tests against live Docker Compose PostGIS PostgreSQL 16 + Redis 7 (+ Redpanda/OpenSearch/LiveKit in Phases 3–4).
2. **Test Doubles Allowed Only Behind `INV-12` Ports:** External vendor mocks (maps, telephony, edge AI, payment gateways) sit strictly behind typed interfaces.
3. **Strict Typing & Validation:** Never use `@ts-ignore`, `@ts-expect-error`, or `any` in TypeScript. Every Zod schema uses `.strict()`; every Go decoder sets `DisallowUnknownFields()`.
4. **Money & Time Discipline:** All monetary fields use integer paise (`BIGINT` `*_minor`, `INR`) calculated with exact decimal half-even rounding. All timestamps are `TIMESTAMPTZ` UTC; local care/pillbox schedules store explicit IANA `timezone`.
5. **Multi-Service Subagent Isolation:** Delegate `services/emergency-engine` (Go) and `apps/web` (Next.js) to isolated child subagents so each stack maintains clean context and language-specific verification discipline.
6. **Circuit Breaker:** Up to 3 consecutive self-healing fix cycles per failing verification check; if still blocked, write exact failing command, trace, and attempted fixes to `BLOCKERS.md` and halt cleanly.

---

## 3. Exact Phase & Verification Commands

All infrastructure runs via `infra/docker-compose.yml` (`docker-compose` / `docker compose`).

```bash
# Database URL (live Docker PostgreSQL 16 + PostGIS)
export DATABASE_URL="postgresql://aarogya:aarogya_dev@localhost:5432/aarogyatwin"

# Phase 1–2 Infrastructure (Minimal RAM: postgres, redis, minio)
docker-compose -f infra/docker-compose.yml stop redpanda opensearch livekit 2>/dev/null || true
docker-compose -f infra/docker-compose.yml --profile core up -d --wait

# Phase 3–4 Infrastructure (Full stack: + redpanda, opensearch, livekit)
docker-compose -f infra/docker-compose.yml --profile full up -d --wait

# Migrations & Deterministic Seed
pnpm db:migrate
pnpm db:seed

# Static Typecheck & Phase Suites
pnpm typecheck
pnpm test:phase1
pnpm test:phase2
pnpm test:phase3
pnpm test:phase4

# Full TS Suite + Go Race Suite + Playwright E2E
pnpm test
(cd services/emergency-engine && go test -race ./...)
pnpm --filter @aarogyatwin/web test:e2e

# INV-09 Static Audit (must return 0 matches)
# Executed automatically as Step 4 of .agents/skills/verify-phase/SKILL.md
```
