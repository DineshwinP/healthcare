-- 0002_identity_mpi_consent.up.sql

CREATE TABLE users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  phone_e164 TEXT UNIQUE NOT NULL,
  email TEXT,
  role TEXT NOT NULL CHECK (role IN (
    'PATIENT','FAMILY_CAREGIVER','PUBLIC_EMERGENCY','CLINICIAN',
    'HOSPITAL_STAFF','PHARMACIST','DIAGNOSTIC_STAFF',
    'PAYER_TPA_REVIEWER','FIELD_PARTNER','GOVERNANCE_OPS'
  )),
  sub_role TEXT NOT NULL DEFAULT 'NONE',
  org_id UUID,
  mfa_secret_enc BYTEA,
  mfa_enabled BOOLEAN NOT NULL DEFAULT false,
  credential_ref TEXT,
  credential_verified_until TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','SUSPENDED'))
);

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE families (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  primary_user_id UUID NOT NULL REFERENCES users(id),
  max_dependents INT NOT NULL DEFAULT 6 CHECK (max_dependents = 6)
);

CREATE TRIGGER trg_families_updated_at BEFORE UPDATE ON families
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE family_members (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  family_id UUID NOT NULL REFERENCES families(id),
  user_id UUID REFERENCES users(id),
  full_name TEXT NOT NULL,
  aliases TEXT[] NOT NULL DEFAULT '{}',
  dob DATE NOT NULL,
  dob_precision TEXT NOT NULL CHECK (dob_precision IN ('EXACT','MONTH','YEAR')),
  relationship TEXT NOT NULL,
  abha_token_enc BYTEA,
  care_timezone TEXT NOT NULL DEFAULT 'Asia/Kolkata',
  is_minor BOOLEAN NOT NULL,
  guardian_proof_ref TEXT,
  guardian_verified_at TIMESTAMPTZ,
  tracking_disabled BOOLEAN GENERATED ALWAYS AS (is_minor) STORED,
  mpi_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (mpi_status IN ('ACTIVE','AMBIGUOUS_REVIEW','MERGED')),
  merge_history JSONB NOT NULL DEFAULT '[]'
);

CREATE OR REPLACE FUNCTION fn_family_member_guards()
RETURNS TRIGGER AS $$
DECLARE
  v_max INT;
  v_count INT;
BEGIN
  IF NEW.is_minor = true AND NEW.guardian_verified_at IS NULL THEN
    RAISE EXCEPTION 'GUARDIAN_PROOF_REQUIRED: minor creation requires verified DigiLocker/ABHA guardian proof'
      USING ERRCODE = 'P0002';
  END IF;

  IF TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.family_id <> OLD.family_id) THEN
    SELECT max_dependents INTO v_max FROM families WHERE id = NEW.family_id FOR UPDATE;
    IF v_max IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: family % does not exist', NEW.family_id USING ERRCODE = 'P0004';
    END IF;

    SELECT COUNT(*) INTO v_count
      FROM family_members
      WHERE family_id = NEW.family_id AND mpi_status <> 'MERGED';

    IF v_count >= v_max THEN
      RAISE EXCEPTION 'MAX_DEPENDENTS_EXCEEDED: family % already has % members (max %)', NEW.family_id, v_count, v_max
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_family_member_guards
  BEFORE INSERT OR UPDATE ON family_members
  FOR EACH ROW EXECUTE FUNCTION fn_family_member_guards();

CREATE TRIGGER trg_family_members_updated_at BEFORE UPDATE ON family_members
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE consent_grants (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  subject_member_id UUID NOT NULL REFERENCES family_members(id),
  grantee_actor_id UUID REFERENCES users(id),
  grantee_role_id UUID,
  case_id UUID,
  encounter_id UUID,
  purpose TEXT NOT NULL,
  scopes TEXT[] NOT NULL,
  grant_version INT NOT NULL DEFAULT 1,
  starts_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  nominee_status TEXT NOT NULL DEFAULT 'NONE' CHECK (nominee_status IN ('NONE','DORMANT','PENDING_REVIEW','ACTIVE')),
  nominee_approver_1_id UUID REFERENCES users(id),
  nominee_approver_2_id UUID REFERENCES users(id),
  notice_version TEXT NOT NULL,
  sig_algorithm TEXT NOT NULL,
  signature_ref TEXT NOT NULL,
  CHECK (
    nominee_status <> 'ACTIVE'
    OR (
      nominee_approver_1_id IS NOT NULL
      AND nominee_approver_2_id IS NOT NULL
      AND nominee_approver_1_id <> nominee_approver_2_id
    )
  )
);

CREATE INDEX idx_active_grants
  ON consent_grants(subject_member_id, grantee_actor_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE INDEX idx_active_role_grants
  ON consent_grants(case_id, grantee_role_id, expires_at)
  WHERE revoked_at IS NULL;

CREATE TRIGGER trg_consent_grants_updated_at BEFORE UPDATE ON consent_grants
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE emergency_qr_cards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID UNIQUE NOT NULL REFERENCES family_members(id),
  rotating_token_hash CHAR(64) UNIQUE NOT NULL,
  blood_group TEXT,
  severe_allergies TEXT[] NOT NULL DEFAULT '{}',
  high_alert_meds TEXT[] NOT NULL DEFAULT '{}',
  implants TEXT[] NOT NULL DEFAULT '{}',
  ice_contacts JSONB NOT NULL DEFAULT '[]',
  last_verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at TIMESTAMPTZ
);

CREATE TRIGGER trg_emergency_qr_cards_updated_at BEFORE UPDATE ON emergency_qr_cards
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE access_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor_id UUID,
  role TEXT NOT NULL,
  subject_member_id UUID,
  grant_id UUID,
  resource_type TEXT NOT NULL,
  resource_id UUID NOT NULL,
  action TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('ALLOW','DENY')),
  correlation_id UUID NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TRIGGER trg_access_events_immutable
  BEFORE UPDATE OR DELETE ON access_events
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

CREATE TABLE otp_challenges (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  phone_e164 TEXT NOT NULL,
  purpose TEXT NOT NULL,
  otp_hash CHAR(64) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ
);

CREATE TABLE guardian_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  family_id UUID NOT NULL REFERENCES families(id),
  provider TEXT NOT NULL CHECK (provider IN ('DIGILOCKER','ABHA')),
  proof_ref TEXT UNIQUE NOT NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
