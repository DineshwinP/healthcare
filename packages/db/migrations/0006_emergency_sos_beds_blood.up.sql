-- 0006_emergency_sos_beds_blood.up.sql

CREATE TABLE clinician_emergency_roster (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  practitioner_role_id UUID UNIQUE NOT NULL,
  practitioner_user_id UUID NOT NULL REFERENCES users(id),
  hospital_id UUID NOT NULL REFERENCES provider_facilities(id),
  site_id UUID NOT NULL REFERENCES provider_facilities(id),
  credential_check_id UUID NOT NULL,
  verified_until TIMESTAMPTZ NOT NULL,
  specialty_code TEXT NOT NULL,
  sub_specialty_code TEXT,
  shift_range TSTZRANGE NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('ON_DUTY_AVAILABLE','IN_SOS_TRIAGE','OFF_DUTY')),
  heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  available_slots INT NOT NULL CHECK (available_slots >= 0),
  revision INT NOT NULL DEFAULT 1,
  EXCLUDE USING gist (
    practitioner_user_id WITH =,
    shift_range WITH &&
  ) WHERE (state IN ('ON_DUTY_AVAILABLE','IN_SOS_TRIAGE'))
);

CREATE TRIGGER trg_clinician_roster_updated_at BEFORE UPDATE ON clinician_emergency_roster
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE problem_specialty_taxonomy (
  version TEXT NOT NULL,
  locale TEXT NOT NULL,
  problem_code TEXT NOT NULL,
  role_code TEXT NOT NULL,
  rule_id UUID NOT NULL,
  normalized_alias TEXT NOT NULL,
  match_tier INT NOT NULL CHECK (match_tier > 0),
  required_capabilities TEXT[] NOT NULL DEFAULT '{}',
  effective_range TSTZRANGE NOT NULL,
  clinical_approver_id UUID NOT NULL,
  signature_ref TEXT NOT NULL,
  PRIMARY KEY(version, locale, problem_code, role_code, rule_id)
);

CREATE TABLE emergency_doctor_sos_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  client_incident_nonce UUID UNIQUE NOT NULL,
  case_receipt_hash CHAR(64) UNIQUE NOT NULL,
  patient_member_id UUID REFERENCES family_members(id),
  encounter_id UUID,
  pickup_point geography(Point, 4326),
  gps_accuracy_m REAL,
  landmark TEXT,
  callback_phone_enc BYTEA,
  confirmed_problem_code TEXT,
  state TEXT NOT NULL DEFAULT 'OPEN' CHECK (state IN (
    'OPEN','ALERTING','RINGING','CASCADED','ACCEPTED','SUPERVISED','VIDEO','AUDIO','HANDOVER','CLOSED'
  )),
  is_supervised BOOLEAN NOT NULL DEFAULT false,
  active_attempt_id UUID,
  lead_role_id UUID,
  first_alert_at TIMESTAMPTZ,
  supervisor_due_at TIMESTAMPTZ,
  room_ref TEXT,
  contact_mode TEXT NOT NULL DEFAULT 'NONE' CHECK (contact_mode IN ('NONE','VIDEO','AUDIO','PSTN_BRIDGE','DESK_TAKEOVER')),
  handover_ref UUID,
  handover_ack_due_at TIMESTAMPTZ,
  er_acknowledged_at TIMESTAMPTZ,
  closed_at TIMESTAMPTZ
);

CREATE TRIGGER trg_emergency_cases_updated_at BEFORE UPDATE ON emergency_doctor_sos_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE sos_doctor_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sos_case_id UUID NOT NULL REFERENCES emergency_doctor_sos_cases(id),
  attempt_number INT NOT NULL,
  roster_id UUID NOT NULL REFERENCES clinician_emergency_roster(id),
  state TEXT NOT NULL CHECK (state IN ('ALERTING','RINGING','ACCEPTED','DECLINED','EXPIRED','CLAIMED_ELSEWHERE')),
  ring_by TIMESTAMPTZ NOT NULL,
  cascade_at TIMESTAMPTZ NOT NULL,
  attempt_version INT NOT NULL DEFAULT 1,
  UNIQUE(sos_case_id, attempt_number)
);

CREATE TRIGGER trg_sos_doctor_attempts_updated_at BEFORE UPDATE ON sos_doctor_attempts
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE annotated_ambulance_dispatches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  sos_case_id UUID NOT NULL REFERENCES emergency_doctor_sos_cases(id),
  state TEXT NOT NULL DEFAULT 'REQUESTED' CHECK (state IN (
    'REQUESTED','MATCHING','PARTNER_SEARCH','ASSIGNED','EN_ROUTE','REPLAN','SUPERVISED','ARRIVED','HANDED_OVER','CLOSED'
  )),
  active_plan_id UUID,
  latest_annotation_revision INT NOT NULL DEFAULT 0,
  crew_escalation_due_at TIMESTAMPTZ NOT NULL,
  crew_escalated_at TIMESTAMPTZ,
  UNIQUE(tenant_id, sos_case_id)
);

CREATE TRIGGER trg_ambulance_dispatches_updated_at BEFORE UPDATE ON annotated_ambulance_dispatches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE ambulance_clinical_annotations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatch_id UUID NOT NULL REFERENCES annotated_ambulance_dispatches(id),
  revision INT NOT NULL,
  prior_revision INT NOT NULL,
  author_role_id UUID NOT NULL,
  fleet_class TEXT NOT NULL CHECK (fleet_class IN ('BLS','ALS','ICU','CARDIAC','NICU_PICU','WHEELCHAIR','AIR')),
  equipment_required TEXT[] NOT NULL DEFAULT '{}',
  acuity_code TEXT NOT NULL,
  notes_ciphertext BYTEA NOT NULL,
  destination_hospital_id UUID NOT NULL REFERENCES provider_facilities(id),
  unit_code TEXT NOT NULL,
  signed_at TIMESTAMPTZ NOT NULL,
  ml_dsa_signature_ref TEXT NOT NULL,
  UNIQUE(dispatch_id, revision),
  CHECK (revision = prior_revision + 1)
);

CREATE TRIGGER trg_ambulance_annotations_immutable
  BEFORE UPDATE OR DELETE ON ambulance_clinical_annotations
  FOR EACH ROW EXECUTE FUNCTION prevent_mutation();

CREATE TABLE hospital_fleet_vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  hospital_id UUID NOT NULL REFERENCES provider_facilities(id),
  call_sign TEXT NOT NULL,
  source_pool TEXT NOT NULL CHECK (source_pool IN ('OWNED','CONTRACTED')),
  fleet_class TEXT NOT NULL CHECK (fleet_class IN ('BLS','ALS','ICU','CARDIAC','NICU_PICU','WHEELCHAIR','AIR','MORTUARY')),
  equipment TEXT[] NOT NULL DEFAULT '{}',
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE hospital_fleet_crews (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  hospital_id UUID NOT NULL REFERENCES provider_facilities(id),
  driver_user_id UUID NOT NULL REFERENCES users(id),
  paramedic_user_id UUID REFERENCES users(id),
  source_pool TEXT NOT NULL CHECK (source_pool IN ('OWNED','CONTRACTED')),
  is_on_duty BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE hospital_fleet_plans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  dispatch_id UUID NOT NULL REFERENCES annotated_ambulance_dispatches(id),
  plan_version INT NOT NULL,
  hospital_id UUID NOT NULL REFERENCES provider_facilities(id),
  vehicle_id UUID NOT NULL REFERENCES hospital_fleet_vehicles(id),
  crew_id UUID NOT NULL REFERENCES hospital_fleet_crews(id),
  annotation_revision INT NOT NULL,
  source_pool TEXT NOT NULL CHECK (source_pool IN ('OWNED','CONTRACTED')),
  state TEXT NOT NULL CHECK (state IN ('ASSIGNED','TAKEOVER_PENDING','REPLAN','SUPERSEDED','COMPLETED')),
  fence_epoch BIGINT NOT NULL,
  takeover_ack_ref TEXT,
  crew_ack_at TIMESTAMPTZ,
  crew_ack_due_at TIMESTAMPTZ,
  hold_task_id UUID,
  UNIQUE(dispatch_id, plan_version)
);

CREATE UNIQUE INDEX uq_active_plan_dispatch
  ON hospital_fleet_plans(dispatch_id)
  WHERE state IN ('ASSIGNED','TAKEOVER_PENDING');

CREATE UNIQUE INDEX uq_active_plan_vehicle
  ON hospital_fleet_plans(vehicle_id)
  WHERE state IN ('ASSIGNED','TAKEOVER_PENDING');

CREATE UNIQUE INDEX uq_active_plan_crew
  ON hospital_fleet_plans(crew_id)
  WHERE state IN ('ASSIGNED','TAKEOVER_PENDING');

CREATE TRIGGER trg_hospital_fleet_plans_updated_at BEFORE UPDATE ON hospital_fleet_plans
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hospital_bed_holds (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  bed_id UUID NOT NULL REFERENCES hospital_beds(id),
  sos_case_id UUID,
  patient_member_id UUID,
  holder_actor_id UUID NOT NULL,
  fence_epoch BIGINT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('HOLD_PENDING','HELD','DESK_ACCEPTED','ADMITTED','EXPIRED','RELEASED','QUARANTINED')),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE UNIQUE INDEX uq_active_bed_hold
  ON hospital_bed_holds(bed_id)
  WHERE status IN ('HELD','DESK_ACCEPTED');

CREATE TRIGGER trg_hospital_bed_holds_updated_at BEFORE UPDATE ON hospital_bed_holds
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE hms_adt_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  external_event_id UUID NOT NULL,
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  bed_id UUID NOT NULL REFERENCES hospital_beds(id),
  hms_source_seq BIGINT NOT NULL,
  event_type TEXT NOT NULL,
  UNIQUE(facility_id, external_event_id)
);

CREATE TABLE blood_sos_cases (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  facility_id UUID NOT NULL REFERENCES provider_facilities(id),
  component_type TEXT NOT NULL CHECK (component_type IN ('WHOLE_BLOOD','PRBC','SDP','FFP')),
  blood_group TEXT NOT NULL,
  units_needed INT NOT NULL CHECK (units_needed > 0),
  units_confirmed INT NOT NULL DEFAULT 0 CHECK (units_confirmed >= 0 AND units_confirmed <= units_needed),
  urgency_mode TEXT NOT NULL CHECK (urgency_mode IN ('STANDARD','CRITICAL')),
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','VERIFIED','BROADCAST','PARTLY_COMMITTED','FULFILLED','CLOSED','EXPIRED','CANCELLED')),
  current_ring_km INT NOT NULL DEFAULT 5,
  verified_at TIMESTAMPTZ,
  verified_by_officer_id UUID REFERENCES users(id),
  verified_until TIMESTAMPTZ,
  closed_at TIMESTAMPTZ
);

CREATE TRIGGER trg_blood_sos_cases_updated_at BEFORE UPDATE ON blood_sos_cases
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE TABLE blood_commitments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id UUID NOT NULL,
  region_code TEXT NOT NULL DEFAULT 'IN',
  version INT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  blood_case_id UUID NOT NULL REFERENCES blood_sos_cases(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('DONOR','BLOOD_BANK')),
  actor_ref_id UUID NOT NULL,
  units_committed INT NOT NULL CHECK (units_committed > 0),
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'COMMITTED' CHECK (status IN ('COMMITTED','WITHDRAWN','EXPIRED','FULFILLED','CANCELLED')),
  UNIQUE(blood_case_id, source_type, actor_ref_id)
);

CREATE TRIGGER trg_blood_commitments_updated_at BEFORE UPDATE ON blood_commitments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();
