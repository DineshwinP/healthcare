import { z } from 'zod';

export const QuoteLineInputSchema = z
  .object({
    inventory_item_id: z.string().uuid().optional(),
    medication_order_id: z.string().uuid().optional(),
    offer_id: z.string().uuid().optional(),
    qty_units: z.number().int().positive(),
    loose_requested: z.boolean().default(false),
  })
  .strict();

export const CreateQuoteSchema = z
  .object({
    patient_member_id: z.string().uuid(),
    seller_facility_id: z.string().uuid(),
    quote_type: z.enum(['PHARMACY', 'DIAGNOSTICS', 'CARE_SHIFT', 'HOSPITAL_ESTIMATE']),
    lines: z.array(QuoteLineInputSchema).min(1),
  })
  .strict();

export const CreateOrderSchema = z
  .object({
    quote_id: z.string().uuid(),
    patient_member_id: z.string().uuid(),
    payment_method: z.enum(['HOSTED_UPI', 'HOSTED_CARD', 'HOSTED_NETBANKING']),
  })
  .strict();

export const PaymentWebhookSchema = z
  .object({
    gateway_event_id: z.string().min(4).max(120),
    event_type: z.enum(['PAYMENT_CAPTURED', 'PAYMENT_FAILED', 'REFUND_PROCESSED']),
    payment_intent_id: z.string().min(4).max(120),
    order_id: z.string().uuid(),
    amount_minor: z.number().int().positive(),
    currency: z.literal('INR'),
  })
  .strict();

export const PharmacyDispenseSchema = z
  .object({
    lines: z
      .array(
        z
          .object({
            order_line_id: z.string().uuid(),
            dispense_units: z.number().int().positive(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const PharmacyPosReconcileSchema = z
  .object({
    facility_id: z.string().uuid(),
    inventory_item_id: z.string().uuid(),
    observed_pos_qty: z.number().int().nonnegative(),
  })
  .strict();
