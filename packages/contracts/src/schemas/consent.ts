import { z } from 'zod';
import { ConsentScopeSchema } from '../rbac.js';

export const CreateConsentGrantSchema = z
  .object({
    subject_member_id: z.string().uuid(),
    grantee_actor_id: z.string().uuid().optional(),
    grantee_role_id: z.string().uuid().optional(),
    case_id: z.string().uuid().optional(),
    encounter_id: z.string().uuid().optional(),
    purpose: z.enum(['FAMILY_CARE', 'CLINICAL_TREATMENT', 'EMERGENCY_SOS', 'VISIT_COMPANION', 'CLAIM_AUDIT', 'DPDP_NOMINEE']),
    scopes: z.array(ConsentScopeSchema).min(1),
    starts_at: z.string().datetime({ offset: true }).optional(),
    expires_at: z.string().datetime({ offset: true }),
    notice_version: z.string().min(1).max(32),
    is_dormant_nominee: z.boolean().default(false),
  })
  .strict();

export const NomineeActivateSchema = z
  .object({
    grant_id: z.string().uuid(),
    subject_member_id: z.string().uuid(),
    evidence_ref: z.string().min(4).max(256),
    reason: z.string().min(4).max(500),
  })
  .strict();

export const EmergencyCardUpsertSchema = z
  .object({
    member_id: z.string().uuid(),
    blood_group: z.enum(['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-']).nullable(),
    severe_allergies: z.array(z.string().min(1).max(120)).default([]),
    high_alert_meds: z.array(z.string().min(1).max(120)).default([]),
    implants: z.array(z.string().min(1).max(120)).default([]),
    ice_contacts: z
      .array(
        z
          .object({
            name: z.string().min(1).max(100),
            relation: z.string().min(1).max(40),
            masked_ref: z.string().min(4).max(120),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();
