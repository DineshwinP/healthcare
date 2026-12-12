# AarogyaTwin v1 — Architecture & 4-Phase Execution Plan

## 1. System Overview & Target Architecture

**AarogyaTwin v1 (India Pilot Corridor MVP)** is a consent-governed Family Health Twin, Provider Control Plane, Healthcare Fulfillment Marketplace, and Specialist-Led Emergency Coordination (Loop 4 & Loop 4B) platform.

### Core Service & Package Topology
- **`apps/web`** — Unified responsive **Next.js 15 (App Router) + React 19 + TypeScript** Web + PWA shell covering all 10 role workspaces:
  - Consumer & Family Caregiver (`/login`, `/app/*`)
  - Public Zero-Login Emergency SOS (`/sos`, `/sos/specialists`, `/sos/case/[caseId]`, `/sos/card/[token]`)
  - Clinician Control Plane & Loop 4B (`/clinician/*`)
  - Hospital Operations, Fleet Dispatch, ER, Blood, Pre-Audit (`/hospital/*`)
  - Pharmacy Control Plane (`/pharmacy/*`)
  - Diagnostics Control Plane (`/diagnostics/*`)
  - Payer / TPA Scoped Audit (`/payer/*`)
  - Field Partner PWA (`/field/*` — `DRIVER`, `PARAMEDIC`, `RN`, `ATTENDANT`)
  - Governance & Breach Operations (`/governance/*`)
- **`services/core-api`** — **Node.js 22 + TypeScript + Fastify + Drizzle ORM**:
  - Identity, Phone OTP, TOTP MFA, Step-up OTP, Family MPI (6-dependent cap, DigiLocker minor gate)
  - Consent Grants (live evaluation, immediate revocation, DPDP §14 two-person dormant nominee activation)
  - Health Twin Document Vault (SHA-256 dedupe, `AES-256-GCM` per-record DEK, MinIO storage), MedGemma 2 `< 0.85` / unmapped-salt `AMBER_REVIEW` gate, 3-mode Provenance (`DOCUMENT_BOX`, `SIGNED_RESOURCE`, `STRUCTURED_FIELD`)
  - Visual Pillbox & Refill Stock Ledger
  - Provider Control Plane (Draft → KYC → Validate → Publish → Suspend), `ML-DSA-65` e-Rx signing & `rx.superseded.v1` freeze/refund/5-min escalation
  - Sole-Writer Pharmacy Inventory + Atomic CSV Staging, 10-min `checkout_quote_locks`, Payment Gateway Webhooks, Double-Entry `finance_ledger_entries`
  - Diagnostics Complete-Order & 2-Site Union Matcher, Care-Shift Timezone Minute Splitter, Claims Pre-Audit Workbench, Telemed, In-App Voice Action Planner, Governance Dual-Clock Breach Console (`6h` CERT-In / `72h` DPBI)
  - Outbox Relay + Kafka/Redpanda Publisher + WebSocket Hub (`REVOKE_CLEAR` & monotonic cursor reconciliation)
- **`services/emergency-engine`** — **Go 1.23+ + Chi + `pgx/v5` + `cloudflare/circl`**:
  - Anonymous & Authenticated SOS intake (`POST /v2/sos` with `client_incident_nonce` & `X-Case-Receipt`)
  - Zero-Commercial PostGIS Specialist Search (`POST /v2/sos/doctors/search`) with signed 9-locale `problem_specialty_taxonomy`
  - Durable UTC Timer Workers (`15s` masked ring, `20s` cascade, `60s` absolute supervisor deadline, `30s` ER readback escalation, `60s` crew escalation, Blood concentric ring expansion)
  - PostgreSQL CAS Clinician `ACCEPT` / `DECLINE` / `JOIN` + LiveKit / Audio / Masked PSTN fallback
  - Serialized Ambulance Dispatch (`UNIQUE(tenant_id, sos_case_id)`), append-only `ML-DSA-65` signed `ambulance_clinical_annotations` (`revision = prior_revision + 1`), controlled `BLS -> ALS/ICU` takeover under 3 partial unique indexes (`uq_active_plan_dispatch`, `uq_active_plan_vehicle`, `uq_active_plan_crew`)
  - Atomic Hospital Bed Holds (`uq_active_bed_hold`), HMS ADT conflict quarantine, Blood/SDP concentric ring workers (`0/5/10/15m` → `5/10/15/20km`) and `< 3s` closure fan-out
- **`packages/contracts`** — Strict Zod (`.strict()`) DTOs, standard `ErrorPayload` codes (`400`–`503`), mandatory header validators, RBAC matrix, Kafka event schemas (opaque `payload_ref` UUIDs only), exact decimal/paise math engines, and the 5 typed `INV-12` external adapter ports + JSON Schema Draft 2020-12 / OpenAPI 3.1 exporter.
- **`packages/db`** — Authoritative PostgreSQL 16 + PostGIS + `btree_gist` SQL migrations, Row-Level Security (`app.current_tenant_id`, `app.current_actor_id`), immutability rules, database triggers (`trg_family_member_guards`), partial unique indexes, exclusion constraints, Drizzle schema, deterministic SQL migration runner, and India pilot seed fixtures.
- **`packages/adapters`** — Typed `INV-12` concrete implementations and deterministic dev/CI mocks with configurable failure injection:
  - `NoblePQCAdapter` (`ML-DSA-65`, `SLH-DSA-SHA2-128f`, `AES-256-GCM` DEK wrap/unwrap)
  - `MockMapsAdapter` (plus Mappls/Google adapter contract boundary)
  - `MockTelephonyAdapter` (plus Exotel/Twilio bridge boundary)
  - `MockMedGemmaAdapter` (plus LiteRT-LM / llama.cpp boundary)
  - `MockGatewayAdapter` (plus Razorpay/Cashfree HMAC webhook & idempotent refund boundary)
  - `MinioWormStorage` (encrypted object storage + 180-day India WORM ICT audit log sink)

---

## 2. Monorepo Folder Structure

```text
.
├── AGENTS.md
├── ARCHITECTURE_PLAN.md
├── PHASE_REPORT.md
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
├── tsconfig.base.json
├── .env.example
├── .gitignore
├── infra/
│   └── docker-compose.yml
├── packages/
│   ├── contracts/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   └── src/
│   │       ├── index.ts
│   │       ├── errors.ts
│   │       ├── headers.ts
│   │       ├── rbac.ts
│   │       ├── ports.ts
│   │       ├── events.ts
│   │       ├── math.ts
│   │       ├── schemas/
│   │       │   ├── auth.ts
│   │       │   ├── consent.ts
│   │       │   ├── twin.ts
│   │       │   ├── provider.ts
│   │       │   ├── commerce.ts
│   │       │   ├── diagnostics.ts
│   │       │   ├── care.ts
│   │       │   ├── audit.ts
│   │       │   ├── governance.ts
│   │       │   └── sos.ts
│   │       └── openapi/
│   │           └── export.ts
│   ├── db/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── migrations/
│   │   │   ├── 0001_extensions_and_helpers.up.sql
│   │   │   ├── 0001_extensions_and_helpers.down.sql
│   │   │   ├── 0002_identity_mpi_consent.up.sql
│   │   │   ├── 0002_identity_mpi_consent.down.sql
│   │   │   ├── 0003_health_twin_pillbox_refill.up.sql
│   │   │   ├── 0003_health_twin_pillbox_refill.down.sql
│   │   │   ├── 0004_providers_inventory_commerce.up.sql
│   │   │   ├── 0004_providers_inventory_commerce.down.sql
│   │   │   ├── 0005_diagnostics_care_audit_ledger.up.sql
│   │   │   ├── 0005_diagnostics_care_audit_ledger.down.sql
│   │   │   ├── 0006_emergency_sos_beds_blood.up.sql
│   │   │   ├── 0006_emergency_sos_beds_blood.down.sql
│   │   │   ├── 0007_reliability_security_rls.up.sql
│   │   │   └── 0007_reliability_security_rls.down.sql
│   │   └── src/
│   │       ├── index.ts
│   │       ├── migrate.ts
│   │       ├── seed.ts
│   │       └── schema.ts
│   └── adapters/
│       ├── package.json
│       ├── tsconfig.json
│       └── src/
│           ├── index.ts
│           ├── pqc/noble-pqc.ts
│           ├── maps/mock-maps.ts
│           ├── telephony/mock-telephony.ts
│           ├── edge-ai/mock-medgemma.ts
│           ├── payment/mock-gateway.ts
│           └── storage/minio-worm.ts
├── services/
│   ├── core-api/
│   │   ├── package.json
│   │   ├── tsconfig.json
│   │   ├── src/
│   │   │   ├── server.ts
│   │   │   ├── middleware/
│   │   │   ├── modules/
│   │   │   ├── workers/
│   │   │   └── ws/
│   │   └── test/
│   └── emergency-engine/
│       ├── go.mod
│       ├── go.sum
│       ├── cmd/server/main.go
│       └── internal/
│           ├── config/
│           ├── db/
│           ├── ports/
│           ├── middleware/
│           ├── sos/
│           ├── dispatch/
│           ├── beds/
│           ├── blood/
│           ├── workers/
│           ├── events/
│           ├── ws/
│           └── integration/
└── apps/
    └── web/
        ├── package.json
        ├── tsconfig.json
        ├── next.config.ts
        ├── playwright.config.ts
        ├── messages/
        ├── src/
        │   ├── app/
        │   ├── components/
        │   └── lib/
        └── e2e/
```

---

## 3. 4-Phase Autonomous Build & Verification Plan

### Phase 1: Foundation, Database, Auth, MPI, Consent, PQC & Adapter Ports
- **Docker Profile:** `core` (`postgres`, `redis`, `minio`)
- **Scope:** Monorepo workspace config, full PostgreSQL 16 + PostGIS migrations (`0001`–`0007`) with RLS/triggers/exclusion constraints/partial unique indexes, deterministic seed fixtures (NFI-2026 salts, LOINC catalog, GST SAC/HSN rules, 9-locale clinician-signed emergency taxonomy, pilot facilities & actors), all `@aarogyatwin/contracts` Zod schemas & `INV-12` ports, `@aarogyatwin/adapters` (`NoblePQCAdapter` + mocks + MinIO encrypted/WORM storage), Fastify `core-api` foundation (OTP/JWT/TOTP MFA/step-up OTP, idempotency middleware, PII-safe logger, Family MPI with 6-dependent cap & DigiLocker minor gate, Consent Grants with live revocation & 2-person DPDP §14 nominee activation, Public Emergency QR card, WS hub live grant recheck).
- **Gate (`pnpm test:phase1`):** `AC-10`, `AC-23`, `AC-24`, `INV-08`, `INV-09`, `INV-11`, `INV-12` + `/verify-phase`.

### Phase 2: Verified Family Health Twin, Provenance, Pillbox & Refill Ledger
- **Docker Profile:** `core`
- **Scope:** Encrypted document ingestion (SHA-256 deduplication preserving receipt events, `AES-256-GCM` DEKs in MinIO), MedGemma 2 `EdgeInferencePort` integration + `< 0.85` / ambiguous decimal / missing dose / unmapped NFI-2026 salt `AMBER_REVIEW` safety gate, 3-mode Provenance (`DOCUMENT_BOX`, `SIGNED_RESOURCE`, `STRUCTURED_FIELD`) + append-only correction preserving amended history, Visual Pillbox occurrences (`SCHEDULED -> DUE -> TAKEN | SNOOZED | UNCONFIRMED`, snooze cap `<= 2` and `<= 45 min`, grace escalation, offline causal reconciliation), and append-only Refill Stock Ledger (`optimistic` vs `conservative` vs `COUNT_REQUIRED`).
- **Gate (`pnpm test:phase2`):** `AC-04`, `AC-06`, `AC-15` + `/verify-phase`.

### Phase 3: Provider Control Plane, Pharmacy, Diagnostics, Care Shifts & Double-Entry Ledger
- **Docker Profile:** `full` (`core` + `redpanda`, `opensearch`, `livekit`)
- **Scope:** Provider Control Plane (`DRAFT -> PENDING_KYC -> VALIDATED -> PUBLISHED -> SUSPENDED`), immutable `provider_publish_audit_logs`, Kafka outbox relay (`Redpanda`) + OpenSearch public non-PHI catalog + WS `< 2s` propagation, structured `ML-DSA-65` e-Rx + `rx.superseded.v1` atomic freeze/refund/5-min escalation, sole-writer `pharmacy_inventory_items` (`0 <= reserved <= on_hand`, `sale_price_minor <= mrp_minor`, POS shortfall quarantine) + atomic CSV staging, 10-min `checkout_quote_locks`, Razorpay/Cashfree mock webhook + single 100% late-capture refund + double-entry `finance_ledger_entries`, Diagnostics complete-order & 2-site union matcher, and Care-Shift timezone minute splitter + RN/Attendant strict isolation.
- **Gate (`pnpm test:phase3`):** `AC-01`, `AC-02`, `AC-07`, `AC-08`, `AC-11`, `AC-13` + `/verify-phase`.

### Phase 4: Go Emergency Engine (Loop 4 & 4B), Atomic Beds, Blood SOS, Audit, Governance, Full Web UI & E2E
- **Docker Profile:** `full`
- **Scope:**
  - Dedicated Go subagent builds `services/emergency-engine`: anonymous SOS (`POST /v2/sos`), zero-commercial PostGIS specialist search, durable `15s`/`20s`/`60s` escalation workers, CAS clinician accept/decline/join + LiveKit/Audio/Masked PSTN fallback, single serialized ambulance dispatch + `ML-DSA-65` annotations + controlled `BLS -> ALS/ICU` takeover, atomic bed holds + HMS ADT quarantine, Blood/SDP concentric ring workers (`0/5/10/15m` → `5/10/15/20km`) & `< 3s` closure fan-out, plus `go test -race ./...` integration suite (`AC-03`, `AC-05`, `AC-14`, `AC-20`, `AC-21`, `T4B-01..19`, `T4B-21..22`).
  - Core API completion: Claims Pre-Audit workbench, Telemed sessions, 9-language Voice Action Planner (`FR-AI-VOICE-01`), Governance dual-clock breach console (`6h` CERT-In / `72h` DPBI + 180-day WORM verification).
  - Dedicated Next.js subagent builds `apps/web`: all 10 role workspaces, WCAG 2.2 AA (`>=48dp` targets, `18pt+` Senior-First toggle, `200%` zoom, keyboard navigation, ARIA live announcements), persistent `112`/`108` emergency strip, 9-locale `next-intl`, encrypted Dexie.js offline Pillbox & Emergency QR, cursor-reconciled WebSocket client, and Playwright E2E + `T4B-20` accessibility suite.
- **Gate (`go test -race ./...` + `pnpm test:phase4` + Playwright):** All `AC-*` + `T4B-01..22` + `/verify-phase`.
