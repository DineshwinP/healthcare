import { z } from 'zod';

export const SupportedLocaleSchema = z.enum(['en', 'te', 'hi', 'ta', 'mr', 'kn', 'bn', 'gu', 'ml']);

export const GeoPointSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lon: z.number().min(-180).max(180),
    accuracy_m: z.number().nonnegative().optional(),
  })
  .strict();

// INV-01: Strict schema rejects any ad/sponsor/fee/commission/insurer-panel fields with 400.
export const SosDoctorSearchSchema = z
  .object({
    locale: SupportedLocaleSchema,
    radius_m: z.number().int().min(1).max(100000),
    origin: GeoPointSchema.optional(),
    landmark: z.string().min(2).max(200).optional(),
    problem_code: z.string().min(2).max(64).optional(),
    confirmed_text: z.string().min(1).max(200).optional(),
  })
  .strict();

export const CreateSosCaseSchema = z
  .object({
    client_incident_nonce: z.string().uuid(),
    pickup: GeoPointSchema.optional(),
    landmark: z.string().min(2).max(200).optional(),
    callback_phone: z.string().regex(/^\+[1-9]\d{6,14}$/).optional(),
    confirmed_problem_code: z.string().min(2).max(64).optional(),
    incident_photo_ref: z.string().uuid().optional(),
    card_link_ref: z.string().min(6).max(128).optional(),
    patient_member_id: z.string().uuid().optional(),
  })
  .strict();

export const DoctorAlertSchema = z
  .object({
    roster_id: z.string().uuid(),
    roster_version: z.number().int().positive(),
    problem_code: z.string().min(2).max(64).optional(),
    description: z.string().max(300).optional(),
    incident_photo_ref: z.string().uuid().optional(),
    card_link_ref: z.string().min(6).max(128).optional(),
  })
  .strict();

export const DoctorResponseSchema = z
  .object({
    attempt_id: z.string().uuid(),
    attempt_version: z.number().int().positive(),
    action: z.enum(['ACCEPT', 'DECLINE', 'JOIN']),
  })
  .strict();

export const SosConsentShareSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('REQUEST'),
      categories: z.array(z.string().min(1)).min(1),
    })
    .strict(),
  z
    .object({
      mode: z.literal('GRANT'),
      practitioner_role_id: z.string().uuid(),
      encounter_id: z.string().uuid(),
      scopes: z.array(z.string().min(1)).min(1),
      expires_at: z.string().datetime({ offset: true }),
    })
    .strict(),
  z
    .object({
      mode: z.literal('REVOKE'),
      grant_id: z.string().uuid(),
    })
    .strict(),
]);

export const FleetClassSchema = z.enum(['BLS', 'ALS', 'ICU', 'CARDIAC', 'NICU_PICU', 'WHEELCHAIR', 'AIR']);

export const SosAmbulanceSchema = z.discriminatedUnion('actor_kind', [
  z
    .object({
      actor_kind: z.literal('CALLER'),
      pickup: GeoPointSchema.optional(),
      landmark: z.string().min(2).max(200).optional(),
      preferred_hospital_id: z.string().uuid().optional(),
    })
    .strict(),
  z
    .object({
      actor_kind: z.literal('CLINICIAN'),
      revision: z.number().int().positive(),
      prior_revision: z.number().int().nonnegative(),
      fleet_class: FleetClassSchema,
      equipment: z.array(z.string().min(1)),
      acuity: z.string().min(1).max(64),
      notes: z.string().max(1000),
      destination_hospital_id: z.string().uuid(),
      unit_code: z.string().min(1).max(64),
      signature_ref: z.string().min(8),
      signed_at: z.string().datetime({ offset: true }),
    })
    .strict(),
]);

export const HospitalDispatchPlanSchema = z
  .object({
    plan_version: z.number().int().positive(),
    annotation_revision: z.number().int().nonnegative(),
    vehicle_id: z.string().uuid(),
    crew_id: z.string().uuid(),
    receiving_site_id: z.string().uuid(),
    unit_code: z.string().min(1).max(64),
    fence_epoch: z.number().int().nonnegative(),
    takeover_ack_ref: z.string().min(4).optional(),
  })
  .strict();

export const BedHoldRequestSchema = z
  .object({
    facility_id: z.string().uuid(),
    expected_version: z.number().int().positive(),
    sos_case_id: z.string().uuid().optional(),
    patient_member_id: z.string().uuid().optional(),
  })
  .strict();

export const HmsAdtEventSchema = z
  .object({
    event_id: z.string().uuid(),
    facility_id: z.string().uuid(),
    bed_id: z.string().uuid(),
    hms_source_seq: z.number().int().nonnegative(),
    event_type: z.enum(['ADMITTED', 'DISCHARGED', 'TRANSFER_IN', 'BLOCKED']),
    sender_signature: z.string().min(8),
  })
  .strict();

export const CreateBloodCaseSchema = z
  .object({
    facility_id: z.string().uuid(),
    component_type: z.enum(['WHOLE_BLOOD', 'PRBC', 'SDP', 'FFP']),
    blood_group: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']),
    units_needed: z.number().int().positive(),
    urgency_mode: z.enum(['STANDARD', 'CRITICAL']),
  })
  .strict();
