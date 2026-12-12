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
