---
name: verify-phase
description: >-
  Use this skill to run the deterministic AarogyaTwin v1 phase-verification
  loop for Phases 1-4: start only the required Docker Compose profile, apply
  database migrations, run pnpm typecheck and pnpm test, run go test -race
  in Phase 4, audit INV-09 zero raw PAN/CVV/PII logging, and self-heal failures
  until all checks exit 0.
---

# AarogyaTwin Phase Verification Loop

Run this deterministic verification workflow at the end of every build phase (Phases 1–4) or whenever code, migrations, or invariants change. Do **not** declare a phase complete until every applicable check in this loop exits with code `0` after the final edit.

## Phase-to-Profile Matrix

| Phase | Docker Profile | Required Services | Required Checks |
| :--- | :--- | :--- | :--- |
| **Phase 1–2** | `core` | `postgres`, `redis`, `minio` | Healthchecks, DB migrations, `pnpm typecheck`, `pnpm test`, `INV-09` static grep audit |
| **Phase 3** | `full` | `core` + `redpanda`, `opensearch`, `livekit` | Healthchecks, DB migrations, `pnpm typecheck`, `pnpm test`, `INV-09` static grep audit |
| **Phase 4** | `full` | `core` + `redpanda`, `opensearch`, `livekit` | Healthchecks, DB migrations, `pnpm typecheck`, `pnpm test`, `go test -race ./...`, `INV-09` static grep audit |

## Step 1: Start Only the Required Docker Profile

1. Set the target profile strictly by phase:
   - **Phases 1–2:** `PROFILE=core` (stop any running `full`-only containers `redpanda`, `opensearch`, `livekit` first to preserve RAM).
   - **Phases 3–4:** `PROFILE=full`
2. Bring up services and wait for all container healthchecks:
   ```bash
   # For Phases 1-2 (keep RAM minimal):
   docker compose -f infra/docker-compose.yml stop redpanda opensearch livekit 2>/dev/null || true
   docker compose -f infra/docker-compose.yml --profile core up -d --wait

   # For Phases 3-4:
   docker compose -f infra/docker-compose.yml --profile full up -d --wait
   ```
3. Confirm every active service reports `healthy`:
   ```bash
   docker compose -f infra/docker-compose.yml --profile <core|full> ps
   ```
   If any container is `unhealthy` or exited, inspect `docker compose -f infra/docker-compose.yml logs --tail=100 <service>` and resolve before continuing.

## Step 2: Run Database Migrations (Real PostgreSQL Only)

Export the local database URL and apply all workspace/service migrations against the live PostGIS-enabled PostgreSQL container (`INV-01`–`INV-08` constraints, RLS policies, and partial unique indexes must run on real PostgreSQL — never mock them):

```bash
export DATABASE_URL="postgresql://aarogya:aarogya_dev@localhost:5432/aarogyatwin"
```

Run the workspace migration entrypoint (and any service-specific migration target if present):
- Primary: `pnpm db:migrate` (or the migration script defined in `package.json` / `services/emergency-engine` if split).
- Verify PostGIS, RLS policies, and partial unique indexes exist and migrations exited `0`.

## Step 3: Run Typecheck & Test Suites

1. **TypeScript static check:**
   ```bash
   pnpm typecheck
   ```
2. **JavaScript / TypeScript tests (unit + real-DB integration):**
   ```bash
   pnpm test
   ```
3. **Go emergency engine race & concurrency suite (mandatory in Phase 4, and whenever `services/emergency-engine/go.mod` is touched):**
   ```bash
   (cd services/emergency-engine && go test -race ./...)
   ```
   Ensure Go `pgx` CAS and concurrency tests run against live PostgreSQL/Redis from Step 1.

## Step 4: Static `INV-09` Audit (Zero Raw PAN / CVV / PII Logging)

Run static grep checks across all non-vendor application code (`apps/`, `services/`, `packages/`) to verify zero raw PCI or PII leaks into logs, traces, error payloads, or Kafka event publishers:

```bash
# 1. Fail on raw PCI/card terms inside logger calls or Kafka publishers
if grep -rnE \
  --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=dist \
  --exclude-dir=build --exclude-dir=.git --exclude-dir=coverage \
  '(console\.(log|info|warn|error|debug)|logger\.|slog\.|zap\.|zerolog\.|log\.(Print|Printf|Println)|publish(Event)?\()' \
  apps services packages 2>/dev/null \
  | grep -iE '(card_?number|raw_?pan|pan_?number|cvv|cvc|track_?data|security_?code)'; then
  echo "INV-09 VIOLATION: raw PCI reference in log/event path"
  exit 1
fi

# 2. Fail on raw clinical free-text, coordinates, phone callbacks, or tokens inside logger calls or broad Kafka events
if grep -rnE \
  --exclude-dir=node_modules --exclude-dir=.next --exclude-dir=dist \
  --exclude-dir=build --exclude-dir=.git --exclude-dir=coverage \
  '(console\.(log|info|warn|error|debug)|logger\.|slog\.|zap\.|zerolog\.|log\.(Print|Printf|Println)|publish(Event)?\()' \
  apps services packages 2>/dev/null \
  | grep -iE '(raw_?clinical|clinical_?notes|callback_?phone|patient_?name|aadhaar|abha_?id|media_?token|presigned_?url|raw_?lat|raw_?lon)'; then
  echo "INV-09 VIOLATION: raw PII/PHI/token in log/event path"
  exit 1
fi
```

Also inspect any matches manually if legitimate field-redaction utilities appear, and ensure only opaque UUIDs (`payload_ref`, `correlation_id`, `case_id`) are logged or published.

## Step 5: Self-Healing Retry Loop (Exit Code `0` Gate)

If **any** step above fails (non-zero exit code):

1. Read the full failure output — do **not** ignore warnings that mask invariant failures, relax assertions, skip tests, or mock PostgreSQL/RLS/CAS behavior.
2. Diagnose the root cause (schema migration, SQL lock/CAS logic, TypeScript contract, Go concurrency race, or `INV-09` logging leak).
3. Patch the root cause cleanly. If fixes span both `services/emergency-engine` (Go) and `apps/web` (Next.js), delegate each stack to a separate subagent.
4. Re-run **Steps 2–4** (plus **Step 1** if container/env state changed) in full until every check exits `0`.
5. Only report phase verification complete after observing exit code `0` for all required commands after the final edit.
