-- 0008_twin_medgemma_briefs.down.sql

DROP TABLE IF EXISTS caregiver_review_flags;

ALTER TABLE clinical_facts
  DROP COLUMN IF EXISTS metadata_jsonb;

ALTER TABLE clinical_documents
  DROP COLUMN IF EXISTS inference_backend,
  DROP COLUMN IF EXISTS model_version,
  DROP COLUMN IF EXISTS share_with_brief,
  DROP COLUMN IF EXISTS document_date,
  DROP COLUMN IF EXISTS title;
