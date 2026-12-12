-- 0004_providers_inventory_commerce.up.sql

CREATE TABLE provider_facilities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_type TEXT NOT NULL CHECK (facility_type IN ('CLINIC','PHARMACY','HOSPITAL','LAB','CARE_CENTER','BLOOD_BANK')),
  name TEXT NOT NULL,
  kyc_status TEXT NOT NULL CHECK (kyc_status IN ('DRAFT','PENDING_KYC','VERIFIED','SUSPENDED')),
  license_number TEXT NOT NULL,
  license_expires_at TIMESTAMPTZ NOT NULL,
  geo_point geography(Point, 4326) NOT NULL,
  readiness_flags JSONB NOT NULL DEFAULT '{}',
  accepted_tpa_panels JSONB NOT NULL DEFAULT '[]'
);

CREATE INDEX idx_provider_facilities_geo ON provider_facilities USING GIST(geo_point);
CREATE TRIGGER trg_provider_facilities_updated_at BEFORE UPDATE ON provider_facilities
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE provider_listings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  listing_type TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PENDING_KYC','VALIDATED','PUBLISHED','SUSPENDED','ARCHIVED')),
  published_version INT NOT NULL DEFAULT 0,
  payload_jsonb JSONB NOT NULL
);

CREATE TRIGGER trg_provider_listings_updated_at BEFORE UPDATE ON provider_listings
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE doctor_service_tariffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  practitioner_id UUID NOT NULL REFERENCES users(id),
  service_mode TEXT NOT NULL CHECK (service_mode IN ('OPD','INSTANT_VIDEO','SCHEDULED_VIDEO','FOLLOWUP','PROCEDURE','SURGERY_ESTIMATE')),
  fee_minor BIGINT NOT NULL CHECK (fee_minor >= 0),
  followup_days INT NOT NULL DEFAULT 7,
  slot_duration_min INT NOT NULL CHECK (slot_duration_min > 0),
  surgery_components_jsonb JSONB,
  effective_range TSTZRANGE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED')),
  EXCLUDE USING gist (
    facility_id WITH =,
    practitioner_id WITH =,
    service_mode WITH =,
    effective_range WITH &&
  ) WHERE (status = 'PUBLISHED')
);

CREATE TRIGGER trg_doctor_service_tariffs_updated_at BEFORE UPDATE ON doctor_service_tariffs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE pharmacy_inventory_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  sku TEXT NOT NULL,
  batch_no TEXT NOT NULL,
  manufacturer TEXT NOT NULL,
  brand_name TEXT NOT NULL,
  nfi_salt_code TEXT NOT NULL,
  strength TEXT NOT NULL,
  form TEXT NOT NULL,
  units_per_pack INT NOT NULL CHECK (units_per_pack > 0),
  loose_sale_allowed BOOLEAN NOT NULL DEFAULT false,
  expiry_date DATE NOT NULL,
  schedule_class TEXT NOT NULL CHECK (schedule_class IN ('OTC','H','H1','X')),
  on_hand INT NOT NULL CHECK (on_hand >= 0),
  reserved INT NOT NULL DEFAULT 0,
  observed_pos_qty INT,
  is_quarantined BOOLEAN NOT NULL DEFAULT false,
  mrp_minor BIGINT NOT NULL CHECK (mrp_minor > 0),
  sale_price_minor BIGINT NOT NULL CHECK (sale_price_minor > 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  hsn_code TEXT NOT NULL,
  gst_rule_version TEXT NOT NULL,
  delivery_radius_m INT NOT NULL CHECK (delivery_radius_m > 0),
  is_24x7_icu BOOLEAN NOT NULL DEFAULT false,
  last_stock_sync_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id, sku, batch_no),
  CHECK (reserved >= 0 AND reserved <= on_hand),
  CHECK (sale_price_minor <= mrp_minor)
);

CREATE TRIGGER trg_pharmacy_inventory_updated_at BEFORE UPDATE ON pharmacy_inventory_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- INV-04: Read-only projection view over sole-writer pharmacy_inventory_items
CREATE OR REPLACE VIEW pharmacy_stock AS
SELECT
  id AS inventory_item_id,
  tenant_id,
  facility_id,
  sku,
  batch_no,
  brand_name,
  nfi_salt_code,
  strength,
  form,
  units_per_pack,
  loose_sale_allowed,
  expiry_date,
  schedule_class,
  GREATEST(0, on_hand - reserved) AS available_units,
  is_quarantined,
  mrp_minor,
  sale_price_minor,
  hsn_code,
  gst_rule_version,
  delivery_radius_m,
  is_24x7_icu,
  last_stock_sync_at,
  (is_quarantined = false AND expiry_date > CURRENT_DATE AND (on_hand - reserved) > 0) AS is_sellable,
  (now() - last_stock_sync_at > INTERVAL '5 minutes') AS is_stale_feed
FROM pharmacy_inventory_items;

CREATE TABLE hospital_beds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  physical_code TEXT NOT NULL,
  bed_class TEXT NOT NULL CHECK (bed_class IN ('WARD','SEMI_PRIVATE','PRIVATE','HDU','MICU','SICU','CCU','NICU','PICU','ISOLATION')),
  has_ventilator BOOLEAN NOT NULL DEFAULT false,
  is_staffed BOOLEAN NOT NULL DEFAULT true,
  operational_status TEXT NOT NULL CHECK (operational_status IN ('AVAILABLE','HELD','ADMITTED','TURNOVER','BLOCKED','QUARANTINED')),
  hms_source_seq BIGINT NOT NULL DEFAULT 0,
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(facility_id, physical_code)
);

CREATE TRIGGER trg_hospital_beds_updated_at BEFORE UPDATE ON hospital_beds
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hospital_bed_tariffs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  bed_class TEXT NOT NULL,
  service_unit TEXT NOT NULL CHECK (service_unit IN ('PER_DAY','PER_PROCEDURE')),
  base_minor BIGINT NOT NULL CHECK (base_minor >= 0),
  deposit_minor BIGINT NOT NULL DEFAULT 0 CHECK (deposit_minor >= 0),
  sac_hsn_code TEXT NOT NULL,
  exemption_reason TEXT,
  gst_rule_version TEXT NOT NULL,
  effective_range TSTZRANGE NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('DRAFT','PUBLISHED','ARCHIVED'))
);

CREATE TRIGGER trg_hospital_bed_tariffs_updated_at BEFORE UPDATE ON hospital_bed_tariffs
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE provider_publish_audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  listing_id UUID NOT NULL,
  listing_version INT NOT NULL,
  previous_version INT NOT NULL,
  operator_id UUID NOT NULL,
  approver_id UUID,
  changed_fields_jsonb JSONB NOT NULL,
  kyc_evidence_ref TEXT,
  rule_set_version TEXT NOT NULL,
  digest_sha256 CHAR(64) NOT NULL,
  reason TEXT,
  UNIQUE(listing_id, listing_version)
);

CREATE TRIGGER trg_provider_publish_audit_immutable
  BEFORE UPDATE OR DELETE ON provider_publish_audit_logs
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

CREATE TABLE checkout_quote_locks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  patient_member_id UUID NOT NULL REFERENCES family_members(id),
  seller_facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  quote_type TEXT NOT NULL CHECK (quote_type IN ('PHARMACY','DIAGNOSTICS','CARE_SHIFT','HOSPITAL_ESTIMATE')),
  line_snapshots JSONB NOT NULL,
  tax_rule_version TEXT NOT NULL,
  base_minor BIGINT NOT NULL CHECK (base_minor >= 0),
  discount_minor BIGINT NOT NULL CHECK (discount_minor >= 0),
  tax_minor BIGINT NOT NULL CHECK (tax_minor >= 0),
  total_minor BIGINT NOT NULL CHECK (total_minor >= 0),
  deposit_minor BIGINT NOT NULL DEFAULT 0 CHECK (deposit_minor >= 0),
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_order_id UUID UNIQUE
);

CREATE TRIGGER trg_checkout_quote_locks_updated_at BEFORE UPDATE ON checkout_quote_locks
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE pharmacy_orders (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  quote_id UUID UNIQUE NOT NULL REFERENCES checkout_quote_locks(id),
  patient_member_id UUID NOT NULL REFERENCES family_members(id),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  status TEXT NOT NULL CHECK (status IN (
    'DRAFT','STOCK_HELD','PAYMENT_PENDING','PAID','PHARMACIST_REVIEW',
    'ACCEPTED','DISPATCHED','DELIVERED','INVOICED','AUDITED',
    'REJECTED','CANCELLED','REFUND_PENDING','REFUNDED'
  )),
  payment_intent_id TEXT,
  gst_invoice_doc_id UUID,
  invoice_number TEXT,
  fiscal_period TEXT,
  UNIQUE(facility_id, invoice_number, fiscal_period)
);

CREATE TRIGGER trg_pharmacy_orders_updated_at BEFORE UPDATE ON pharmacy_orders
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE pharmacy_order_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  order_id UUID NOT NULL REFERENCES pharmacy_orders(id),
  inventory_item_id UUID NOT NULL REFERENCES pharmacy_inventory_items(id),
  medication_order_id UUID REFERENCES medication_orders(id),
  bound_rx_version INT,
  qty_units INT NOT NULL CHECK (qty_units > 0),
  dispensed_units INT NOT NULL DEFAULT 0 CHECK (dispensed_units >= 0 AND dispensed_units <= qty_units),
  line_total_minor BIGINT NOT NULL CHECK (line_total_minor >= 0),
  superseded_frozen BOOLEAN NOT NULL DEFAULT false,
  pharmacist_ack_at TIMESTAMPTZ,
  escalation_due_at TIMESTAMPTZ,
  escalated_at TIMESTAMPTZ
);

CREATE TRIGGER trg_pharmacy_order_lines_updated_at BEFORE UPDATE ON pharmacy_order_lines
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
