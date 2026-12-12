import { z } from 'zod';

export const DiagnosticsMatchSchema = z
  .object({
    patient_member_id: z.string().uuid(),
    origin: z
      .object({
        lat: z.number().min(-90).max(90),
        lon: z.number().min(-180).max(180),
      })
      .strict(),
    loinc_codes: z.array(z.string().min(2).max(32)).min(1).max(30),
    preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    home_collection_preferred: z.boolean().default(false),
  })
  .strict();

export const PublishDiagnosticResultSchema = z
  .object({
    order_id: z.string().uuid(),
    patient_member_id: z.string().uuid(),
    facility_id: z.string().uuid(),
    accession_id: z.string().min(2).max(64),
    observations: z
      .array(
        z
          .object({
            loinc_code: z.string().min(2).max(32),
            field_path: z.string().min(2).max(120),
            verbatim_text: z.string().min(1),
            value: z.string().min(1),
            ucum_unit: z.string().min(1).max(32),
            amends_fact_id: z.string().uuid().optional(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();
