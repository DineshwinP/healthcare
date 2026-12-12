import { z } from 'zod';

export const GovernanceKycDecisionSchema = z
  .object({
    decision: z.enum(['VERIFIED', 'SUSPENDED']),
    evidence_ref: z.string().min(4).max(256),
    reason: z.string().min(4).max(500),
  })
  .strict();

export const OpenSecurityIncidentSchema = z
  .object({
    severity: z.enum(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL']),
    summary_code: z.string().min(2).max(120),
    detected_at: z.string().datetime({ offset: true }).optional(),
  })
  .strict();

export const IncidentReceiptSchema = z
  .object({
    regulator: z.enum(['CERT_IN', 'DPBI', 'DATA_PRINCIPAL_NOTICE']),
    receipt_ref: z.string().min(4).max(200),
  })
  .strict();
