import { z } from 'zod';

export const FactTypeSchema = z.enum(['MEDICATION', 'LAB_OBSERVATION', 'ALLERGY', 'DIAGNOSIS_REPORTED', 'PROCEDURE']);
export const EvidenceKindSchema = z.enum(['DOCUMENT_BOX', 'SIGNED_RESOURCE', 'STRUCTURED_FIELD']);
export const ReviewStatusSchema = z.enum(['AUTO_VERIFIED', 'AMBER_REVIEW', 'VERIFIED', 'REJECTED']);

export const UploadTwinDocumentSchema = z
  .object({
    member_id: z.string().uuid(),
    source_kind: z.enum(['UPLOAD_PHOTO', 'UPLOAD_PDF', 'NATIVE_ERX', 'LAB_REPORT', 'GST_INVOICE']),
    mime_type: z.enum(['application/pdf', 'image/jpeg', 'image/png']),
    page_count: z.number().int().positive().max(100).default(1),
    content_base64: z.string().min(4),
  })
  .strict();

export const PatchTwinFactSchema = z
  .object({
    action: z.enum(['CONFIRM', 'CORRECT', 'REJECT']),
    normalized_code: z.string().min(1).max(64).optional(),
    normalized_value: z.string().min(1).max(160).optional(),
    ucum_unit: z.string().min(1).max(32).optional(),
    strength: z.string().min(1).max(64).optional(),
    dose_value: z.number().positive().optional(),
    dose_unit: z.string().min(1).max(32).optional(),
    brand_name: z.string().min(1).max(160).optional(),
    form: z.string().min(1).max(64).optional(),
    route: z.string().min(1).max(64).optional(),
    frequency_code: z.string().min(1).max(32).optional(),
    meal_timing: z.enum(['BEFORE_MEAL', 'AFTER_MEAL', 'WITH_MEAL', 'ANYTIME']).optional(),
    schedule_times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).optional(),
    schedule_timezone: z.string().min(3).max(64).optional(),
    activate_pillbox: z.boolean().default(false),
    correction_reason: z.string().min(2).max(250).optional(),
  })
  .strict();

export const ConfirmDoseSchema = z
  .object({
    taken_at: z.string().datetime({ offset: true }).optional(),
    client_action_id: z.string().uuid(),
  })
  .strict();

export const SnoozeDoseSchema = z
  .object({
    snooze_minutes: z.union([z.literal(15), z.literal(30)]),
  })
  .strict();

export const ReconcileRefillSchema = z
  .object({
    member_id: z.string().uuid(),
    medication_order_id: z.string().uuid(),
    counted_units: z.number().nonnegative(),
    reconcile_ref_id: z.string().uuid(),
  })
  .strict();
