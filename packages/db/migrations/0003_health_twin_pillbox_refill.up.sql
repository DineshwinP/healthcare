-- 0003_health_twin_pillbox_refill.up.sql

CREATE TABLE nfi_salts_catalog (
  salt_code TEXT PRIMARY KEY,
  generic_name TEXT NOT NULL,
  therapeutic_class TEXT NOT NULL,
  jan_aushadhi_price_minor BIGINT,
  schedule_class TEXT NOT NULL CHECK (schedule_class IN ('OTC','H','H1','X')),
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE clinical_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  content_sha256 CHAR(64) NOT NULL,
  mime_type TEXT NOT NULL,
  object_key_enc TEXT NOT NULL,
  dek_wrapped_kms TEXT NOT NULL,
  page_count INT NOT NULL CHECK (page_count > 0),
  source_kind TEXT NOT NULL CHECK (source_kind IN ('UPLOAD_PHOTO','UPLOAD_PDF','NATIVE_ERX','LAB_REPORT','GST_INVOICE')),
  receipt_events JSONB NOT NULL DEFAULT '[]',
  UNIQUE(member_id, content_sha256)
);

CREATE TRIGGER trg_clinical_documents_updated_at BEFORE UPDATE ON clinical_documents
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE clinical_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  fact_type TEXT NOT NULL CHECK (fact_type IN ('MEDICATION','LAB_OBSERVATION','ALLERGY','DIAGNOSIS_REPORTED','PROCEDURE')),
  evidence_kind TEXT NOT NULL CHECK (evidence_kind IN ('DOCUMENT_BOX','SIGNED_RESOURCE','STRUCTURED_FIELD')),
  document_id UUID REFERENCES clinical_documents(id),
  page_num INT,
  bbox_normalized JSONB,
  signed_resource_id UUID,
  signed_resource_version INT,
  accession_field_path TEXT,
  verbatim_text TEXT NOT NULL,
  normalized_code TEXT,
  normalized_value TEXT,
  ucum_unit TEXT,
  confidence NUMERIC(4,3),
  null_reason TEXT,
  review_status TEXT NOT NULL CHECK (review_status IN ('AUTO_VERIFIED','AMBER_REVIEW','VERIFIED','REJECTED')),
  reviewer_id UUID REFERENCES users(id),
  supersedes_fact_id UUID REFERENCES clinical_facts(id),
  CHECK (
    (evidence_kind = 'DOCUMENT_BOX' AND document_id IS NOT NULL AND page_num IS NOT NULL AND bbox_normalized IS NOT NULL)
    OR (evidence_kind = 'SIGNED_RESOURCE' AND signed_resource_id IS NOT NULL AND signed_resource_version IS NOT NULL)
    OR (evidence_kind = 'STRUCTURED_FIELD' AND accession_field_path IS NOT NULL)
  )
);

CREATE INDEX idx_clinical_facts_member ON clinical_facts(member_id, review_status, created_at DESC);
CREATE TRIGGER trg_clinical_facts_updated_at BEFORE UPDATE ON clinical_facts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE medication_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  rx_version INT NOT NULL DEFAULT 1,
  practitioner_role_id UUID,
  encounter_id UUID,
  nfi_salt_code TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  strength TEXT NOT NULL,
  form TEXT NOT NULL,
  dose_value NUMERIC NOT NULL CHECK (dose_value > 0),
  dose_unit TEXT NOT NULL,
  route TEXT NOT NULL,
  frequency_code TEXT NOT NULL,
  meal_timing TEXT NOT NULL CHECK (meal_timing IN ('BEFORE_MEAL','AFTER_MEAL','WITH_MEAL','ANYTIME')),
  schedule_times TEXT[] NOT NULL,
  schedule_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  active_start DATE NOT NULL,
  active_end DATE,
  is_prn BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','ACTIVE','SUPERSEDED','DISCONTINUED')),
  supersedes_order_id UUID REFERENCES medication_orders(id),
  sig_algorithm TEXT NOT NULL,
  signature_ref TEXT NOT NULL
);

CREATE INDEX idx_medication_orders_member ON medication_orders(member_id, status);
CREATE TRIGGER trg_medication_orders_updated_at BEFORE UPDATE ON medication_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE dose_occurrences (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  medication_order_id UUID NOT NULL REFERENCES medication_orders(id),
  member_id UUID NOT NULL REFERENCES family_members(id),
  scheduled_at TIMESTAMPTZ NOT NULL,
  effective_grace_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('SCHEDULED','DUE','TAKEN','SNOOZED','UNCONFIRMED')),
  snooze_count INT NOT NULL DEFAULT 0 CHECK (snooze_count <= 2),
  snooze_total_min INT NOT NULL DEFAULT 0 CHECK (snooze_total_min <= 45),
  taken_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ,
  UNIQUE(medication_order_id, scheduled_at)
);

CREATE TRIGGER trg_dose_occurrences_updated_at BEFORE UPDATE ON dose_occurrences
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE refill_stock_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  medication_order_id UUID NOT NULL REFERENCES medication_orders(id),
  entry_type TEXT NOT NULL CHECK (entry_type IN ('OPENING_COUNT','PURCHASE_DELIVERED','DOSE_CONFIRMED','MANUAL_RECONCILE','RETURN')),
  delta_units NUMERIC NOT NULL,
  source_ref_id UUID NOT NULL,
  UNIQUE(entry_type, source_ref_id)
);

CREATE TRIGGER trg_refill_stock_ledger_immutable
  BEFORE UPDATE OR DELETE ON refill_stock_ledger
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();
