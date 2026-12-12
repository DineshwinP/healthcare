import { z } from 'zod';

export const ListingStatusSchema = z.enum(['DRAFT', 'PENDING_KYC', 'VALIDATED', 'PUBLISHED', 'SUSPENDED', 'ARCHIVED']);

export const CreateProviderListingSchema = z
  .object({
    facility_id: z.string().uuid(),
    listing_type: z.enum(['DOCTOR_TARIFF', 'PHARMACY_OFFER', 'LAB_OFFER', 'BED_TARIFF', 'CARE_PACKAGE']),
    payload: z.record(z.unknown()),
  })
  .strict();

export const PatchProviderListingSchema = z
  .object({
    payload: z.record(z.unknown()),
    reason: z.string().min(2).max(300).optional(),
  })
  .strict();

export const CreateSignedErxSchema = z
  .object({
    member_id: z.string().uuid(),
    practitioner_role_id: z.string().uuid(),
    nfi_salt_code: z.string().min(2).max(64),
    brand_name: z.string().min(1).max(160),
    strength: z.string().min(1).max(64),
    form: z.string().min(1).max(64),
    dose_value: z.number().positive(),
    dose_unit: z.string().min(1).max(32),
    route: z.string().min(1).max(64),
    frequency_code: z.string().min(1).max(32),
    meal_timing: z.enum(['BEFORE_MEAL', 'AFTER_MEAL', 'WITH_MEAL', 'ANYTIME']),
    schedule_times: z.array(z.string().regex(/^\d{2}:\d{2}$/)).min(1),
    schedule_timezone: z.string().default('Asia/Kolkata'),
    active_start: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    active_end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    is_prn: z.boolean().default(false),
    supersedes_order_id: z.string().uuid().optional(),
    is_emergency_loop_4b: z.boolean().default(false),
  })
  .strict();

export const PharmacyImportRowSchema = z
  .object({
    sku: z.string().min(1).max(64),
    batch_no: z.string().min(1).max(64),
    manufacturer: z.string().min(1).max(160),
    brand_name: z.string().min(1).max(160),
    nfi_salt_code: z.string().min(2).max(64),
    strength: z.string().min(1).max(64),
    form: z.string().min(1).max(64),
    units_per_pack: z.number().int().positive(),
    loose_sale_allowed: z.boolean(),
    expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    schedule_class: z.enum(['OTC', 'H', 'H1', 'X']),
    on_hand: z.number().int().nonnegative(),
    mrp_minor: z.number().int().positive(),
    sale_price_minor: z.number().int().positive(),
    discount_minor: z.number().int().nonnegative().default(0),
    hsn_code: z.string().min(4).max(12),
    gst_rule_version: z.string().min(1).max(32),
    delivery_radius_m: z.number().int().positive(),
    is_24x7_icu: z.boolean().default(false),
  })
  .strict();

export const PharmacyBulkImportSchema = z
  .object({
    facility_id: z.string().uuid(),
    commit: z.boolean().default(true),
    rows: z.array(PharmacyImportRowSchema).min(1).max(500),
  })
  .strict();
