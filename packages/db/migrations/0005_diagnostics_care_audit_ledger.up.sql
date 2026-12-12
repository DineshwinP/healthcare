-- 0005_diagnostics_care_audit_ledger.up.sql

CREATE TABLE lab_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  asset_class TEXT NOT NULL CHECK (asset_class IN ('PET_CT','MRI_3T','SPECT','MOLECULAR','HISTOPATHOLOGY','ELECTROPHYSIOLOGY','STANDARD_LAB')),
  is_serviceable BOOLEAN NOT NULL DEFAULT true,
  last_checked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_lab_assets_updated_at BEFORE UPDATE ON lab_assets
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE lab_test_offers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  loinc_code TEXT NOT NULL,
  test_name TEXT NOT NULL,
  specimen_type TEXT NOT NULL,
  protocol TEXT NOT NULL,
  required_asset_id UUID REFERENCES lab_assets(id),
  accreditation_issuer TEXT,
  accreditation_scope_codes TEXT[] NOT NULL DEFAULT '{}',
  accreditation_valid_until DATE,
  home_collection_eligible BOOLEAN NOT NULL DEFAULT false,
  prep_instructions_md TEXT NOT NULL,
  slot_duration_min INT NOT NULL CHECK (slot_duration_min > 0),
  price_minor BIGINT NOT NULL CHECK (price_minor > 0)
);

CREATE TRIGGER trg_lab_test_offers_updated_at BEFORE UPDATE ON lab_test_offers
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE diagnostic_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  loinc_codes TEXT[] NOT NULL,
  slot_start TIMESTAMPTZ NOT NULL,
  slot_end TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED','COLLECTED','REPORTED','QUARANTINED','CANCELLED'))
);

CREATE TRIGGER trg_diagnostic_orders_updated_at BEFORE UPDATE ON diagnostic_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE care_shifts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  care_tier TEXT NOT NULL CHECK (care_tier IN ('POST_OP','GERIATRIC_ADL','ICU_STEPDOWN','DEMENTIA','BEDSIDE','MATERNITY','HOME_IV_RN')),
  worker_id UUID REFERENCES users(id),
  required_worker_role TEXT NOT NULL CHECK (required_worker_role IN ('ATTENDANT','RN')),
  rn_order_id UUID REFERENCES medication_orders(id),
  quote_id UUID NOT NULL REFERENCES checkout_quote_locks(id),
  local_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  shift_range TSTZRANGE NOT NULL,
  rate_segments JSONB NOT NULL,
  cancellation_terms JSONB NOT NULL,
  extension_consent_id UUID,
  start_otp_hash CHAR(64),
  end_otp_hash CHAR(64),
  aseptic_checklist JSONB,
  observation_started_at TIMESTAMPTZ,
  observation_duration_min INT,
  observation_override_sig_ref TEXT,
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED','CHECKED_IN','OBSERVING','COMPLETED','CANCELLED')),
  CHECK (required_worker_role <> 'RN' OR rn_order_id IS NOT NULL),
  EXCLUDE USING gist (
    worker_id WITH =,
    shift_range WITH &&
  ) WHERE (worker_id IS NOT NULL AND status NOT IN ('CANCELLED','COMPLETED'))
);

CREATE TRIGGER trg_care_shifts_updated_at BEFORE UPDATE ON care_shifts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE bill_audit_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  encounter_id UUID NOT NULL,
  invoice_doc_id UUID NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','REVIEWED','EXPORTED')),
  reviewer_id UUID REFERENCES users(id)
);

CREATE TRIGGER trg_bill_audit_cases_updated_at BEFORE UPDATE ON bill_audit_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE bill_audit_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  audit_case_id UUID NOT NULL REFERENCES bill_audit_cases(id),
  flag_type TEXT NOT NULL CHECK (flag_type IN ('UNMATCHED_CHARGE','DUPLICATE','QUANTITY_VARIANCE','CONTRACT_PRICE_VARIANCE')),
  invoice_line_ref TEXT NOT NULL,
  source_order_ref TEXT,
  billed_minor BIGINT NOT NULL,
  expected_minor BIGINT NOT NULL,
  resolution_status TEXT NOT NULL DEFAULT 'OPEN' CHECK (resolution_status IN ('OPEN','RESOLVED_WAIVED','RESOLVED_ADJUSTED','DISPUTED')),
  signed_reason TEXT
);

CREATE TRIGGER trg_bill_audit_flags_updated_at BEFORE UPDATE ON bill_audit_flags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE payer_claim_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  reviewer_id UUID REFERENCES users(id),
  audit_case_id UUID REFERENCES bill_audit_cases(id),
  grant_id UUID REFERENCES consent_grants(id),
  decision TEXT CHECK (decision IN ('APPROVE','QUERY','REJECT')),
  decision_notes TEXT,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','QUERIED','APPROVED','REJECTED'))
);

CREATE TRIGGER trg_payer_claim_cases_updated_at BEFORE UPDATE ON payer_claim_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE telemed_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  practitioner_id UUID NOT NULL REFERENCES users(id),
  mode TEXT NOT NULL CHECK (mode IN ('INSTANT_VIDEO','SCHEDULED_VIDEO','AUDIO_FALLBACK')),
  room_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'READY' CHECK (status IN ('READY','ACTIVE','AUDIO_DEGRADED','ENDED')),
  scheduled_at TIMESTAMPTZ
);

CREATE TRIGGER trg_telemed_sessions_updated_at BEFORE UPDATE ON telemed_sessions
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE voice_action_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  actor_id UUID NOT NULL REFERENCES users(id),
  locale TEXT NOT NULL,
  transcript_text TEXT NOT NULL,
  proposed_action TEXT NOT NULL,
  proposed_amount_minor BIGINT NOT NULL DEFAULT 0,
  proposed_recipient TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  confirmed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'PENDING_CONFIRM' CHECK (status IN ('PENDING_CONFIRM','CONFIRMED','EXPIRED'))
);

CREATE TRIGGER trg_voice_action_plans_updated_at BEFORE UPDATE ON voice_action_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE finance_ledger_entries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  gateway_event_id TEXT UNIQUE,
  order_id UUID NOT NULL,
  debit_account TEXT NOT NULL,
  credit_account TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  tax_component_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_component_minor >= 0),
  refund_of_entry_id UUID REFERENCES finance_ledger_entries(id),
  value_date DATE NOT NULL DEFAULT CURRENT_DATE
);

CREATE TRIGGER trg_finance_ledger_immutable
  BEFORE UPDATE OR DELETE ON finance_ledger_entries
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();
