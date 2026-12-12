import type { SupportedLocale } from '@/i18n/locales';

export const PILOT_IDS = {
  TENANT_ID: '11111111-1111-4111-8111-111111111111',
  USER_PATIENT: '20000000-0000-4000-8000-000000000001',
  USER_CAREGIVER: '20000000-0000-4000-8000-000000000002',
  USER_CLINICIAN_1: '20000000-0000-4000-8000-000000000003',
  USER_CLINICIAN_2: '20000000-0000-4000-8000-000000000004',
  USER_HOSP_BED: '20000000-0000-4000-8000-000000000005',
  USER_HOSP_FLEET: '20000000-0000-4000-8000-000000000006',
  USER_HOSP_BLOOD: '20000000-0000-4000-8000-000000000007',
  USER_HOSP_BILL: '20000000-0000-4000-8000-000000000008',
  USER_PHARMACIST: '20000000-0000-4000-8000-000000000009',
  USER_LAB_MANAGER: '20000000-0000-4000-8000-000000000010',
  USER_PATHOLOGIST: '20000000-0000-4000-8000-000000000011',
  USER_PAYER: '20000000-0000-4000-8000-000000000012',
  USER_FIELD_DRIVER: '20000000-0000-4000-8000-000000000013',
  USER_FIELD_PARAMEDIC_1: '20000000-0000-4000-8000-000000000014',
  USER_FIELD_PARAMEDIC_2: '20000000-0000-4000-8000-000000000015',
  USER_FIELD_RN: '20000000-0000-4000-8000-000000000016',
  USER_FIELD_ATTENDANT: '20000000-0000-4000-8000-000000000017',
  USER_GOV_OP_1: '20000000-0000-4000-8000-000000000018',
  USER_GOV_OP_2: '20000000-0000-4000-8000-000000000019',
  FAMILY_1: '30000000-0000-4000-8000-000000000001',
  MEMBER_SELF: '31000000-0000-4000-8000-000000000001',
  MEMBER_MOTHER: '31000000-0000-4000-8000-000000000002',
  FAC_HOSPITAL_1: '40000000-0000-4000-8000-000000000001',
  FAC_HOSPITAL_2: '40000000-0000-4000-8000-000000000002',
  FAC_PHARMACY_1: '40000000-0000-4000-8000-000000000003',
  FAC_LAB_1: '40000000-0000-4000-8000-000000000004',
  FAC_LAB_2: '40000000-0000-4000-8000-000000000005',
  FAC_CARE_1: '40000000-0000-4000-8000-000000000006',
  FAC_BLOOD_1: '40000000-0000-4000-8000-000000000007',
  PRACT_ROLE_1: '50000000-0000-4000-8000-000000000001',
  PRACT_ROLE_2: '50000000-0000-4000-8000-000000000002',
  ROSTER_1: '51000000-0000-4000-8000-000000000001',
  ROSTER_2: '51000000-0000-4000-8000-000000000002',
  PHARM_ITEM_METFORMIN: '60000000-0000-4000-8000-000000000001',
  PHARM_ITEM_ATORVA: '60000000-0000-4000-8000-000000000002',
  PHARM_ITEM_EXPIRED: '60000000-0000-4000-8000-000000000003',
  BED_ICU_1: '61000000-0000-4000-8000-000000000001',
  BED_ICU_2: '61000000-0000-4000-8000-000000000002',
  BED_WARD_1: '61000000-0000-4000-8000-000000000003',
  VEHICLE_BLS_1: '62000000-0000-4000-8000-000000000001',
  VEHICLE_ALS_1: '62000000-0000-4000-8000-000000000002',
  VEHICLE_ICU_PARTNER: '62000000-0000-4000-8000-000000000003',
  VEHICLE_MORTUARY: '62000000-0000-4000-8000-000000000004',
  CREW_OWNED_1: '63000000-0000-4000-8000-000000000001',
  CREW_OWNED_2: '63000000-0000-4000-8000-000000000002',
  CREW_PARTNER_1: '63000000-0000-4000-8000-000000000003',
  LAB_ASSET_MRI: '64000000-0000-4000-8000-000000000001',
  LAB_ASSET_OFFLINE: '64000000-0000-4000-8000-000000000002',
  LAB_ASSET_STD: '64000000-0000-4000-8000-000000000003',
} as const;

export const DEV_TOTP_SECRET_BASE32 = 'JBSWY3DPEHPK3PXP';

export type UserRole =
  | 'PATIENT'
  | 'FAMILY_CAREGIVER'
  | 'PUBLIC_EMERGENCY'
  | 'CLINICIAN'
  | 'HOSPITAL_STAFF'
  | 'PHARMACIST'
  | 'DIAGNOSTIC_STAFF'
  | 'PAYER_TPA_REVIEWER'
  | 'FIELD_PARTNER'
  | 'GOVERNANCE_OPS';

export type SubRole =
  | 'NONE'
  | 'BED_MANAGER'
  | 'ADMISSIONS'
  | 'FLEET_PLANNER'
  | 'BLOOD_OFFICER'
  | 'BILL_REVIEWER'
  | 'LAB_MANAGER'
  | 'TECHNICIAN'
  | 'SIGNING_PATHOLOGIST'
  | 'DRIVER'
  | 'PARAMEDIC'
  | 'RN'
  | 'ATTENDANT';

export type ConsentScope =
  | 'VIEW'
  | 'REMINDERS'
  | 'BOOK'
  | 'PAY'
  | 'EMERGENCY_SHARE'
  | 'VISIT_COMPANION'
  | 'CLAIM_REVIEW';

export interface AuthSession {
  accessToken: string;
  userId: string;
  role: UserRole;
  subRole: SubRole;
  orgId: string | null;
  mfaVerified: boolean;
  locale: SupportedLocale;
}

export interface FamilyMemberRecord {
  id: string;
  family_id: string;
  full_name: string;
  dob: string;
  relationship: string;
  care_timezone: string;
  is_minor: boolean;
  tracking_disabled: boolean;
}

export interface ClinicalFactRecord {
  id: string;
  fact_type: 'MEDICATION' | 'LAB_OBSERVATION' | 'ALLERGY' | 'DIAGNOSIS_REPORTED' | 'PROCEDURE';
  evidence_kind: 'DOCUMENT_BOX' | 'SIGNED_RESOURCE' | 'STRUCTURED_FIELD';
  document_id: string | null;
  page_num: number | null;
  bbox_normalized: { x: number; y: number; w: number; h: number } | null;
  signed_resource_id: string | null;
  signed_resource_version: number | null;
  accession_field_path: string | null;
  verbatim_text: string;
  normalized_code: string | null;
  normalized_value: string | null;
  ucum_unit: string | null;
  confidence: string | null;
  null_reason: string | null;
  review_status: 'AUTO_VERIFIED' | 'AMBER_REVIEW' | 'VERIFIED' | 'REJECTED';
  supersedes_fact_id: string | null;
  created_at: string;
}

export interface EvidenceResponse {
  fact_id: string;
  evidence_kind: 'DOCUMENT_BOX' | 'SIGNED_RESOURCE' | 'STRUCTURED_FIELD';
  document_id: string | null;
  page_num: number | null;
  bbox_normalized: { x: number; y: number; w: number; h: number } | null;
  signed_resource_id: string | null;
  signed_resource_version: number | null;
  accession_field_path: string | null;
  verbatim_text: string;
  normalized_code: string | null;
  normalized_value: string | null;
  ucum_unit: string | null;
  review_status: string;
  signature?: {
    algorithm_id: string;
    key_version: string;
    digest_sha256: string;
  } | null;
  prior_versions: Array<{
    id: string;
    verbatim_text: string;
    normalized_value: string | null;
    ucum_unit: string | null;
  }>;
}

export interface DoseOccurrenceRecord {
  id: string;
  medication_order_id: string;
  scheduled_at: string;
  effective_grace_at: string;
  status: 'SCHEDULED' | 'DUE' | 'TAKEN' | 'SNOOZED' | 'UNCONFIRMED';
  snooze_count: number;
  snooze_total_min: number;
  taken_at: string | null;
  escalated_at: string | null;
  brand_name: string;
  nfi_salt_code: string;
  strength: string;
  meal_timing: string;
  dose_value: string;
  dose_unit: string;
}

export interface EmergencyCardRecord {
  blood_group: 'A+' | 'A-' | 'B+' | 'B-' | 'AB+' | 'AB-' | 'O+' | 'O-' | null;
  severe_allergies: string[];
  high_alert_meds: string[];
  implants: string[];
  ice_contacts: Array<{
    name: string;
    relation: string;
    masked_ref: string;
  }>;
  last_verified_at: string;
}

export interface PharmacyStockItem {
  inventory_item_id: string;
  facility_id: string;
  sku: string;
  batch_no: string;
  brand_name: string;
  nfi_salt_code: string;
  strength: string;
  form: string;
  units_per_pack: number;
  loose_sale_allowed: boolean;
  available_units: number;
  is_sellable: boolean;
  is_stale_feed: boolean;
  mrp_minor: string;
  sale_price_minor: string;
  jan_aushadhi_price_minor: string | null;
}

export interface SpecialistSearchItem {
  roster_id: string;
  roster_version: number;
  practitioner_role_id: string;
  facility_id: string;
  facility_name: string;
  specialty_code: string;
  sub_specialty_code?: string | null;
  match_tier: number;
  route_eta_s: number | null;
  eta_status?: string;
  distance_m: number;
  verified_until: string;
  available_slots?: number;
  capabilities?: string[];
  mode?: 'SPECIALIST' | 'GENERAL_ER' | 'GEO' | 'DESK';
  lat?: number;
  lon?: number;
}

export interface SosCaseSnapshot {
  case_id: string;
  state: string;
  confirmed_problem_code?: string | null;
  contact_mode: 'NONE' | 'VIDEO' | 'AUDIO' | 'PSTN_BRIDGE' | 'DESK_TAKEOVER';
  is_supervised: boolean;
  has_lead?: boolean;
  lead_role_id?: string | null;
  active_attempt_id: string | null;
  active_attempt_version?: number;
  room_ref: string | null;
  dispatch_id?: string | null;
  ambulance_dispatch_id?: string | null;
  ambulance_state?: string | null;
  latest_annotation_rev?: number | null;
  fleet_class?: string | null;
  bed_hold_id?: string | null;
  bed_status?: string | null;
  grant_id?: string | null;
  grant_active?: boolean;
  cursor?: number;
  updated_at?: string;
}

export interface ErrorPayload {
  code: string;
  retryable: boolean;
  correlation_id: string;
  current_version?: number;
  field_errors?: Array<{
    field: string;
    rule_id: string;
    message: string;
  }>;
  message?: string;
}
