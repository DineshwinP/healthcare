# AarogyaTwin v1 — Phase Verification Report

## Phase 1: Foundation, Database, Auth, MPI, Consent, PQC & Adapter Ports
- **Status:** PASSED (`exit 0`)
- **Docker Profile:** `core` (`postgres`, `redis`, `minio` healthy; `redpanda`, `opensearch`, `livekit` stopped)
- **Checks Executed:**
  - `pnpm db:migrate`: Applied `0001`–`0007` PostgreSQL 16 + PostGIS + RLS + trigger + index migrations (`0` errors)
  - `pnpm db:seed`: Applied deterministic India pilot corridor fixtures (`0` errors)
  - `pnpm typecheck`: 4/4 packages passed (`@aarogyatwin/contracts`, `@aarogyatwin/db`, `@aarogyatwin/adapters`, `@aarogyatwin/core-api`)
  - `pnpm --filter @aarogyatwin/contracts test`: 4/4 tests passed
  - `pnpm test:phase1`: 6/6 live-DB & PQC integration tests passed (`AC-10`, `AC-23`, `AC-24`, `INV-08`, `INV-09`, `INV-11`, `INV-12`, real `aarogya_app` RLS)
  - `INV-09` static grep audit: `0` matches

## Phase 2: Verified Family Health Twin, Provenance, Pillbox & Refill Ledger
- **Status:** PASSED (`exit 0`)
- **Docker Profile:** `core` (`postgres`, `redis`, `minio` healthy)
- **Checks Executed:**
  - `pnpm typecheck`: 4/4 packages passed
  - `pnpm test:phase1`: 6/6 passed (no regressions)
  - `pnpm test:phase2`: 3/3 live-DB & encrypted MinIO tests passed (`AC-04`, `AC-06`, `AC-15`, `INV-07` AI safety gate, SHA-256 dedup preserving receipt events, 3-mode provenance + amended version chain, snooze cap, duplicate offline dose confirmation dedup, manual refill anchoring & PRN `COUNT_REQUIRED`)
  - `INV-09` static grep audit: `0` matches

## Phase 3: Provider Control Plane, Pharmacy, Diagnostics, Care Shifts & Double-Entry Ledger
- **Status:** PASSED (`exit 0`)
- **Docker Profile:** `full` (`postgres`, `redis`, `minio`, `redpanda`, `opensearch`, `livekit` all healthy)
- **Checks Executed:**
  - `pnpm typecheck`: 4/4 packages passed
  - `pnpm test` (`contracts`: 4/4, `core-api`: 16/16 across `phase1`, `phase2`, `phase3`): all passed
  - Verified Gates: `AC-01` (`rx.superseded.v1` freeze, single refund on replay, +5m pharmacist escalation), `AC-02` (10-min quote lock & single 100% late-capture refund), `AC-07` (20-way race, expired lot block, POS shortfall quarantine), `AC-08` (`20:00–08:00` IST 2h/10h split & RN/Attendant isolation), `AC-11` (2-site union matcher excluding offline assets & expired NABL scopes), `AC-13` (balanced post-payout refund double-entry), Redpanda Kafka + OpenSearch + WebSocket propagation `< 2s`
  - `INV-09` static grep audit: `0` matches

## Phase 4: Go Emergency Engine (Loop 4 & 4B), Atomic Beds, Blood SOS, Audit, Governance, Next.js UI & E2E
- **Status:** PASSED (`exit 0`)
- **Docker Profile:** `full` (`postgres`, `redis`, `minio`, `redpanda`, `opensearch`, `livekit` all `healthy`)
- **Checks Executed After Final Edits:**
  - `pnpm db:migrate`: All PostgreSQL migrations (`0001`–`0007`) verified and up to date (`exit 0`)
  - `pnpm build`: `5/5` packages built (`@aarogyatwin/contracts`, `@aarogyatwin/db`, `@aarogyatwin/adapters`, `@aarogyatwin/core-api`, `@aarogyatwin/web`) (`exit 0`)
  - `pnpm typecheck`: `5/5` packages passed (`exit 0`, zero `@ts-ignore`/`@ts-expect-error`/`any`)
  - `pnpm test`: `23/23` TS tests passed (`@aarogyatwin/contracts`: `4/4`; `@aarogyatwin/core-api`: `19/19` across `test/phase1.test.ts` (6), `test/phase2.test.ts` (3), `test/phase3.test.ts` (7), `test/phase4-core.test.ts` (3))
  - `pnpm test:phase4`: `3/3` Phase 4 Core Gate tests passed (`AC-09`, `AC-24`, `INV-10` 6h CERT-In & 72h DPBI breach clocks + 180-day India WORM ICT logs; bill pre-audit signed resolution + Payer `CLAIM_REVIEW` live grant gate; non-cached LiveKit tokens & explicit modal voice confirmation)
  - `go test -C services/emergency-engine -race -count=1 -v ./...`: `9/9` integration tests passed (`ok github.com/aarogyatwin/emergency-engine/internal/integration 7.411s`) covering `AC-03`, `AC-05`, `AC-14`, `AC-20`, `AC-21`, and `T4B-01..19`, `T4B-21..22`
  - `pnpm --filter @aarogyatwin/web test:e2e`: `3/3` Playwright Chromium tests passed (`19.7s`), covering `T4B-20` (keyboard-only navigation, `aria-live="assertive"` announcements, 200% zoom reflow, zero-map specialist list, global `>=48px` `112`/`108` strip), Consumer Twin `AMBER_REVIEW` & 3-mode Provenance, Member Switcher cache clear, Offline Pillbox persistence into blocked `/app/pharmacy` checkout, Pharmacy Control Plane, Governance Dual-Clock Breach Console, Field Role Isolation, and 9-Locale switching
  - `INV-09` static PII/PCI logging & event publishing audit: `0` matches across `apps`, `services`, `packages`

## Final Executable Gate Matrix (`AC-*` & `T4B-01..22`)

| Gate | Covered By Verified Suite & Test | Status |
| :--- | :--- | :--- |
| `AC-01` / `INV-06` | `services/core-api/test/phase3.test.ts` (`rx.superseded.v1` freeze, replay refund dedup, +5m escalation) | PASSED |
| `AC-02` / `INV-05` | `services/core-api/test/phase3.test.ts` (10-min quote lock & single 100% late-capture refund) | PASSED |
| `AC-03` | `services/emergency-engine/internal/integration/loop4b_test.go` (`TestLoop4B_AC03_T4B10_T4B15_BedsDivertHmsAdtAndFailoverQuarantine`) | PASSED |
| `AC-04` / `INV-07` | `services/core-api/test/phase2.test.ts` (0.99 unmapped salt & `<0.85` `AMBER_REVIEW` gate) | PASSED |
| `AC-05` / `INV-02` | `services/emergency-engine/internal/integration/loop4b_test.go` (`TestLoop4B_T4B03_AC05_T4B05_100GoroutineAmbulanceRaceAnd60sCrewEscalation`) | PASSED |
| `AC-06` | `services/core-api/test/phase2.test.ts` (`DOCUMENT_BOX`, `SIGNED_RESOURCE`, `STRUCTURED_FIELD`) | PASSED |
| `AC-07` / `INV-04` | `services/core-api/test/phase3.test.ts` (20-way race, expired lot block, POS shortfall quarantine) | PASSED |
| `AC-08` | `services/core-api/test/phase3.test.ts` + `packages/contracts/test/math.test.ts` (2h day / 10h night IST split, RN vs Attendant 403) | PASSED |
| `AC-09` / `INV-10` | `services/core-api/test/phase4-core.test.ts` (6h CERT-In & 72h DPBI clocks, 180-day IN WORM logs) | PASSED |
| `AC-10` / `INV-09` | `services/core-api/test/phase1.test.ts` + static grep audit (`0` raw PAN/CVV/PII matches) | PASSED |
| `AC-11` | `services/core-api/test/phase3.test.ts` (offline scanner exclusion, valid NABL scope, 2-site union) | PASSED |
| `AC-13` | `services/core-api/test/phase3.test.ts` (balanced double-entry post-payout proportional refund) | PASSED |
| `AC-14` | `services/emergency-engine/internal/integration/loop4b_test.go` (`TestLoop4B_AC14_T4B16_BloodRingLifecycleAndCrossCaseIndependence`) | PASSED |
| `AC-15` | `services/core-api/test/phase2.test.ts` + `packages/contracts/test/math.test.ts` (offline dose dedup, snooze cap, PRN `COUNT_REQUIRED`) | PASSED |
| `AC-20` / `INV-01` | `services/emergency-engine/internal/integration/loop4b_test.go` (`TestLoop4B_AC20_T4B11_T4B13_T4B08_ZeroCommercialSearchAndFallbacks`) + `packages/contracts/test/math.test.ts` | PASSED |
| `AC-21` / `INV-03` | `services/emergency-engine/internal/integration/loop4b_test.go` (CAS `409`, single dispatch, append-only revisions) | PASSED |
| `AC-22` / `INV-08` | `services/core-api/test/phase1.test.ts` + `services/emergency-engine/internal/integration/loop4b_test.go` (`REVOKE_CLEAR` + immediate `403`) | PASSED |
| `AC-23` / `INV-11` | `services/core-api/test/phase1.test.ts` (`ML-DSA-65`, `SLH-DSA-SHA2-128f`, per-record `AES-256-GCM`) | PASSED |
| `AC-24` / `INV-12` | `services/core-api/test/phase1.test.ts` + `phase4-core.test.ts` (minor DigiLocker gate, 6-member limit, 2-person DPDP §14 nominee, port swap, 180d IN WORM logs) | PASSED |
| `T4B-01..T4B-19`, `T4B-21..T4B-22` | `services/emergency-engine/internal/integration/loop4b_test.go` (`go test -race -count=1 ./...`) | PASSED |
| `T4B-20` | `apps/web/e2e/phase4.spec.ts` (`pnpm --filter @aarogyatwin/web test:e2e`) | PASSED |
