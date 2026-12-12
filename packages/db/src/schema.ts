import { pgTable, uuid, text, integer, timestamp, boolean, bigint, date, jsonb } from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  regionCode: text('region_code').notNull().default('IN'),
  version: integer('version').notNull().default(1),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  phoneE164: text('phone_e164').notNull().unique(),
  email: text('email'),
  role: text('role').notNull(),
  subRole: text('sub_role').notNull().default('NONE'),
  orgId: uuid('org_id'),
  mfaEnabled: boolean('mfa_enabled').notNull().default(false),
  credentialRef: text('credential_ref'),
  credentialVerifiedUntil: timestamp('credential_verified_until', { withTimezone: true }),
  status: text('status').notNull().default('ACTIVE'),
});

export const families = pgTable('families', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  primaryUserId: uuid('primary_user_id').notNull(),
  maxDependents: integer('max_dependents').notNull().default(6),
});

export const familyMembers = pgTable('family_members', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  familyId: uuid('family_id').notNull(),
  userId: uuid('user_id'),
  fullName: text('full_name').notNull(),
  dob: date('dob').notNull(),
  dobPrecision: text('dob_precision').notNull(),
  relationship: text('relationship').notNull(),
  careTimezone: text('care_timezone').notNull().default('Asia/Kolkata'),
  isMinor: boolean('is_minor').notNull(),
  guardianProofRef: text('guardian_proof_ref'),
  guardianVerifiedAt: timestamp('guardian_verified_at', { withTimezone: true }),
  trackingDisabled: boolean('tracking_disabled').notNull(),
  mpiStatus: text('mpi_status').notNull().default('ACTIVE'),
});

export const consentGrants = pgTable('consent_grants', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  version: integer('version').notNull().default(1),
  subjectMemberId: uuid('subject_member_id').notNull(),
  granteeActorId: uuid('grantee_actor_id'),
  granteeRoleId: uuid('grantee_role_id'),
  caseId: uuid('case_id'),
  encounterId: uuid('encounter_id'),
  purpose: text('purpose').notNull(),
  scopes: text('scopes').array().notNull(),
  grantVersion: integer('grant_version').notNull().default(1),
  startsAt: timestamp('starts_at', { withTimezone: true }).notNull().defaultNow(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
  nomineeStatus: text('nominee_status').notNull().default('NONE'),
  nomineeApprover1Id: uuid('nominee_approver_1_id'),
  nomineeApprover2Id: uuid('nominee_approver_2_id'),
  noticeVersion: text('notice_version').notNull(),
  sigAlgorithm: text('sig_algorithm').notNull(),
  signatureRef: text('signature_ref').notNull(),
});

export const providerFacilities = pgTable('provider_facilities', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  facilityType: text('facility_type').notNull(),
  name: text('name').notNull(),
  kycStatus: text('kyc_status').notNull(),
  licenseNumber: text('license_number').notNull(),
  licenseExpiresAt: timestamp('license_expires_at', { withTimezone: true }).notNull(),
  readinessFlags: jsonb('readiness_flags').notNull(),
});

export const pharmacyInventoryItems = pgTable('pharmacy_inventory_items', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id').notNull(),
  version: integer('version').notNull().default(1),
  facilityId: uuid('facility_id').notNull(),
  sku: text('sku').notNull(),
  batchNo: text('batch_no').notNull(),
  brandName: text('brand_name').notNull(),
  nfiSaltCode: text('nfi_salt_code').notNull(),
  onHand: integer('on_hand').notNull(),
  reserved: integer('reserved').notNull().default(0),
  isQuarantined: boolean('is_quarantined').notNull().default(false),
  mrpMinor: bigint('mrp_minor', { mode: 'bigint' }).notNull(),
  salePriceMinor: bigint('sale_price_minor', { mode: 'bigint' }).notNull(),
});
