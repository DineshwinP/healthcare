-- 0008_twin_medgemma_briefs.up.sql

ALTER TABLE clinical_documents
  ADD COLUMN IF NOT EXISTS title TEXT,
  ADD COLUMN IF NOT EXISTS document_date DATE,
  ADD COLUMN IF NOT EXISTS share_with_brief BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS model_version TEXT,
  ADD COLUMN IF NOT EXISTS inference_backend TEXT;

ALTER TABLE clinical_facts
  ADD COLUMN IF NOT EXISTS metadata_jsonb JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE TABLE IF NOT EXISTS caregiver_review_flags (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  member_id UUID NOT NULL REFERENCES family_members(id),
  created_by_user_id UUID NOT NULL REFERENCES users(id),
  flag_kind TEXT NOT NULL CHECK (flag_kind IN ('DUPLICATE_SALT','DRIFT_ALERT','ADHERENCE_CONCERN')),
  nfi_salt_code TEXT,
  summary TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'OPEN' CHECK (status IN ('OPEN','ACKNOWLEDGED','RESOLVED'))
);

CREATE INDEX IF NOT EXISTS idx_caregiver_review_flags_member
  ON caregiver_review_flags(member_id, status, created_at DESC);

DROP TRIGGER IF EXISTS trg_caregiver_review_flags_updated_at ON caregiver_review_flags;
CREATE TRIGGER trg_caregiver_review_flags_updated_at BEFORE UPDATE ON caregiver_review_flags
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

GRANT SELECT, INSERT, UPDATE, DELETE ON caregiver_review_flags TO aarogya_app;

ALTER TABLE caregiver_review_flags ENABLE ROW LEVEL SECURITY;
ALTER TABLE caregiver_review_flags FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON caregiver_review_flags;
CREATE POLICY tenant_isolation ON caregiver_review_flags
  USING (current_setting('app.bypass_rls', true) = 'true' OR tenant_id = current_tenant_uuid())
  WITH CHECK (current_setting('app.bypass_rls', true) = 'true' OR tenant_id = current_tenant_uuid());
