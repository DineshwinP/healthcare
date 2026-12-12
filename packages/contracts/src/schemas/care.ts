import { z } from 'zod';

export const CareTierSchema = z.enum([
  'POST_OP',
  'GERIATRIC_ADL',
  'ICU_STEPDOWN',
  'DEMENTIA',
  'BEDSIDE',
  'MATERNITY',
  'HOME_IV_RN',
]);

export const CreateCareQuoteSchema = z
  .object({
    member_id: z.string().uuid(),
    facility_id: z.string().uuid(),
    care_tier: CareTierSchema,
    required_worker_role: z.enum(['ATTENDANT', 'RN']),
    rn_order_id: z.string().uuid().optional(),
    local_timezone: z.string().min(3).max(64).default('Asia/Kolkata'),
    start_at: z.string().datetime({ offset: true }),
    end_at: z.string().datetime({ offset: true }),
  })
  .strict();

export const CreateCareShiftSchema = z
  .object({
    quote_id: z.string().uuid(),
    member_id: z.string().uuid(),
    worker_id: z.string().uuid().optional(),
    rn_order_id: z.string().uuid().optional(),
  })
  .strict();

export const CareShiftCheckInSchema = z
  .object({
    otp_code: z.string().regex(/^\d{6}$/),
    aseptic_checklist: z
      .array(
        z
          .object({
            item: z.string().min(1),
            checked: z.boolean(),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();

export const CareShiftCheckOutSchema = z
  .object({
    otp_code: z.string().regex(/^\d{6}$/),
    observation_duration_min: z.number().int().nonnegative().optional(),
    override_reason: z.string().min(4).max(300).optional(),
  })
  .strict();

export const CareShiftExtendSchema = z
  .object({
    new_end_at: z.string().datetime({ offset: true }),
    extension_quote_id: z.string().uuid(),
  })
  .strict();
