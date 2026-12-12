import { z } from 'zod';
import { SubRoleSchema, UserRoleSchema } from '../rbac.js';

export const OtpRequestSchema = z
  .object({
    phone_e164: z.string().regex(/^\+[1-9]\d{6,14}$/, 'Must be valid E.164 phone number'),
    purpose: z.enum(['LOGIN', 'STEP_UP_EXPORT', 'STEP_UP_DELEGATE', 'STEP_UP_PAY']),
  })
  .strict();

export const OtpVerifySchema = z
  .object({
    phone_e164: z.string().regex(/^\+[1-9]\d{6,14}$/),
    otp_code: z.string().regex(/^\d{6}$/),
    purpose: z.enum(['LOGIN', 'STEP_UP_EXPORT', 'STEP_UP_DELEGATE', 'STEP_UP_PAY']).default('LOGIN'),
    abha_token: z.string().min(8).optional(),
  })
  .strict();

export const MfaVerifySchema = z
  .object({
    challenge_token: z.string().min(16),
    totp_code: z.string().regex(/^\d{6}$/),
  })
  .strict();

export const AuthTokenResponseSchema = z
  .object({
    access_token: z.string(),
    refresh_token: z.string().optional(),
    expires_in_s: z.number().int().positive(),
    mfa_required: z.boolean(),
    challenge_token: z.string().optional(),
    user: z
      .object({
        id: z.string().uuid(),
        role: UserRoleSchema,
        sub_role: SubRoleSchema,
        org_id: z.string().uuid().nullable(),
      })
      .strict(),
  })
  .strict();

export const CreateFamilyMemberSchema = z
  .object({
    family_id: z.string().uuid(),
    full_name: z.string().min(1).max(160),
    aliases: z.array(z.string().min(1).max(160)).default([]),
    dob: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    dob_precision: z.enum(['EXACT', 'MONTH', 'YEAR']),
    relationship: z.string().min(1).max(64),
    care_timezone: z.string().min(3).max(64).default('Asia/Kolkata'),
    guardian_proof_ref: z.string().min(6).optional(),
    abha_token: z.string().min(8).optional(),
  })
  .strict();

export const GuardianVerifySchema = z
  .object({
    family_id: z.string().uuid(),
    provider: z.enum(['DIGILOCKER', 'ABHA']),
    verification_token: z.string().min(8),
  })
  .strict();
