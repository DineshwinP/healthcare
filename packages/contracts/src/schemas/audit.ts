import { z } from 'zod';

export const CreateBillAuditCaseSchema = z
  .object({
    member_id: z.string().uuid(),
    facility_id: z.string().uuid(),
    encounter_id: z.string().uuid(),
    invoice_doc_id: z.string().uuid(),
  })
  .strict();

export const ResolveBillFlagSchema = z
  .object({
    resolution_status: z.enum(['RESOLVED_WAIVED', 'RESOLVED_ADJUSTED', 'DISPUTED']),
    signed_reason: z.string().min(4).max(500),
  })
  .strict();

export const PayerDecisionSchema = z
  .object({
    decision: z.enum(['APPROVE', 'QUERY', 'REJECT']),
    notes: z.string().min(2).max(500),
  })
  .strict();

export const CreateTelemedSessionSchema = z
  .object({
    member_id: z.string().uuid(),
    practitioner_id: z.string().uuid(),
    mode: z.enum(['INSTANT_VIDEO', 'SCHEDULED_VIDEO', 'AUDIO_FALLBACK']),
    scheduled_at: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const VoiceActionPlanSchema = z
  .object({
    member_id: z.string().uuid(),
    locale: z.enum(['en', 'te', 'hi', 'ta', 'mr', 'kn', 'bn', 'gu', 'ml']),
    transcript_text: z.string().min(2).max(500),
  })
  .strict();

export const VoiceActionConfirmSchema = z
  .object({
    plan_id: z.string().uuid(),
    edited_transcript: z.string().min(2).max(500),
    confirmed_amount_minor: z.number().int().nonnegative(),
    confirmed_recipient: z.string().min(2).max(160),
    confirmed_action: z.enum(['MARK_DOSE_TAKEN', 'BOOK_LAB', 'REORDER_REFILL', 'OPEN_SOS']),
    expires_at: z.string().datetime({ offset: true }),
  })
  .strict();
