-- 0007_reliability_security_rls.up.sql

CREATE TABLE outbox_events (
  event_id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  aggregate_id UUID NOT NULL,
  topic TEXT NOT NULL,
  sequence BIGINT NOT NULL DEFAULT 1,
  payload_ref UUID NOT NULL,
  schema_version TEXT NOT NULL DEFAULT '1',
  correlation_id UUID NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  published_at TIMESTAMPTZ
);

CREATE INDEX idx_outbox_unpublished ON outbox_events(occurred_at) WHERE published_at IS NULL;

CREATE TABLE inbox_events (
  consumer_name TEXT NOT NULL,
  event_id UUID NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(consumer_name, event_id)
);

CREATE TABLE idempotency_records (
  tenant_id UUID NOT NULL,
  actor_scope TEXT NOT NULL,
  operation TEXT NOT NULL,
  idempotency_key UUID NOT NULL,
  request_sha256 CHAR(64) NOT NULL,
  http_status INT NOT NULL,
  response_jsonb JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY(tenant_id, actor_scope, operation, idempotency_key)
);

CREATE TABLE security_incidents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  severity TEXT NOT NULL CHECK (severity IN ('LOW','MEDIUM','HIGH','CRITICAL')),
  summary_code TEXT NOT NULL,
  detected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  cert_in_due_at TIMESTAMPTZ GENERATED ALWAYS AS ((detected_at AT TIME ZONE 'UTC' + INTERVAL '6 hours') AT TIME ZONE 'UTC') STORED,
  cert_in_receipt_ref TEXT,
  dpbi_due_at TIMESTAMPTZ GENERATED ALWAYS AS ((detected_at AT TIME ZONE 'UTC' + INTERVAL '72 hours') AT TIME ZONE 'UTC') STORED,
  dpbi_receipt_ref TEXT,
  data_principal_notice_sent_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','CERT_IN_REPORTED','DPBI_REPORTED','CLOSED'))
);

CREATE TRIGGER trg_security_incidents_updated_at BEFORE UPDATE ON security_incidents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE pqc_signatures (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  payload_kind TEXT NOT NULL,
  resource_id UUID NOT NULL,
  algorithm_id TEXT NOT NULL CHECK (algorithm_id IN ('ML-DSA-65','SLH-DSA-SHA2-128f')),
  key_version TEXT NOT NULL,
  digest_sha256 CHAR(64) NOT NULL,
  signature_b64 TEXT NOT NULL
);

CREATE TABLE ict_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  correlation_id UUID NOT NULL,
  actor_id UUID,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL,
  worm_object_key TEXT NOT NULL,
  retain_until TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '180 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_ict_audit_logs_immutable
  BEFORE UPDATE OR DELETE ON ict_audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

-- Non-superuser application role for strict PostgreSQL Row-Level Security (RLS) enforcement
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'aarogya_app') THEN
    CREATE ROLE aarogya_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE;
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO aarogya_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO aarogya_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO aarogya_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO aarogya_app;

-- Enable & force RLS on tenant-isolated clinical, family, consent, order, and audit tables
DO $$
DECLARE
  tbl TEXT;
  rls_tables TEXT[] := ARRAY[
    'families', 'family_members', 'consent_grants', 'emergency_qr_cards', 'access_events',
    'clinical_documents', 'clinical_facts', 'medication_orders', 'dose_occurrences', 'refill_stock_ledger',
    'checkout_quote_locks', 'pharmacy_orders', 'pharmacy_order_lines', 'diagnostic_orders', 'care_shifts',
    'bill_audit_cases', 'bill_audit_flags', 'payer_claim_cases', 'telemed_sessions', 'voice_action_plans',
    'finance_ledger_entries', 'emergency_doctor_sos_cases', 'sos_doctor_attempts',
    'annotated_ambulance_dispatches', 'ambulance_clinical_annotations', 'hospital_fleet_plans',
    'hospital_bed_holds', 'blood_sos_cases', 'blood_commitments', 'security_incidents', 'pqc_signatures'
  ];
BEGIN
  FOREACH tbl IN ARRAY rls_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = current_tenant_uuid()) WITH CHECK (current_setting(''app.bypass_rls'', true) = ''true'' OR tenant_id = current_tenant_uuid())',
      tbl
    );
  END LOOP;
END
$$;
