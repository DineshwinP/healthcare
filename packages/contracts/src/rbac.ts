import { z } from 'zod';

export const UserRoleSchema = z.enum([
  'PATIENT',
  'FAMILY_CAREGIVER',
  'PUBLIC_EMERGENCY',
  'CLINICIAN',
  'HOSPITAL_STAFF',
  'PHARMACIST',
  'DIAGNOSTIC_STAFF',
  'PAYER_TPA_REVIEWER',
  'FIELD_PARTNER',
  'GOVERNANCE_OPS',
]);

export type UserRole = z.infer<typeof UserRoleSchema>;

export const SubRoleSchema = z.enum([
  'NONE',
  'BED_MANAGER',
  'ADMISSIONS',
  'FLEET_PLANNER',
  'BLOOD_OFFICER',
  'BILL_REVIEWER',
  'LAB_MANAGER',
  'TECHNICIAN',
  'SIGNING_PATHOLOGIST',
  'DRIVER',
  'PARAMEDIC',
  'RN',
  'ATTENDANT',
]);

export type SubRole = z.infer<typeof SubRoleSchema>;

export const ConsentScopeSchema = z.enum([
  'VIEW',
  'REMINDERS',
  'BOOK',
  'PAY',
  'EMERGENCY_SHARE',
  'VISIT_COMPANION',
  'CLAIM_REVIEW',
]);

export type ConsentScope = z.infer<typeof ConsentScopeSchema>;

export const B2B_ROLES: ReadonlySet<UserRole> = new Set([
  'CLINICIAN',
  'HOSPITAL_STAFF',
  'PHARMACIST',
  'DIAGNOSTIC_STAFF',
  'PAYER_TPA_REVIEWER',
  'GOVERNANCE_OPS',
]);

export function requiresMfa(role: UserRole): boolean {
  return B2B_ROLES.has(role);
}
