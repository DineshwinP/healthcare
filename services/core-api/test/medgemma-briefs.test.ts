import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { PILOT_IDS, closePool, getPool } from '@aarogyatwin/db';
import { buildCoreApiServer } from '../src/server.js';
import { signAccessToken } from '../src/middleware/auth.js';

describe('MedGemma 2 Extraction, Pillbox Materialization & Grounded Doctor/Patient Briefs', () => {
  let app: FastifyInstance;
  let patientToken: string;
  let caregiverToken: string;
  let clinicianToken: string;
  let clinicianId: string;
  const createdDocIds: string[] = [];
  const createdOrderIds: string[] = [];
  const createdFlagIds: string[] = [];
  const createdGrantIds: string[] = [];

  const prevForceFallback = process.env.MEDGEMMA_FORCE_FALLBACK;

  beforeAll(async () => {
    process.env.MEDGEMMA_FORCE_FALLBACK = 'true';
    const built = await buildCoreApiServer();
    app = built.app;
    await app.ready();

    const pool = getPool();
    const clinRes = await pool.query<{ id: string }>(
      `SELECT id FROM users WHERE tenant_id = $1 AND role = 'CLINICIAN' LIMIT 1`,
      [PILOT_IDS.TENANT_ID],
    );
    clinicianId = clinRes.rows[0]?.id ?? randomUUID();

    const loginPhone = async (phone: string): Promise<string> => {
      const reqOtp = await app.inject({
        method: 'POST',
        url: '/v2/auth/otp/request',
        headers: {
          'idempotency-key': randomUUID(),
          'x-correlation-id': randomUUID(),
          'x-tenant-id': PILOT_IDS.TENANT_ID,
        },
        payload: { phone_e164: phone, purpose: 'LOGIN' },
      });
      expect(reqOtp.statusCode).toBe(201);

      const verify = await app.inject({
        method: 'POST',
        url: '/v2/auth/otp/verify',
        headers: {
          'idempotency-key': randomUUID(),
          'x-correlation-id': randomUUID(),
          'x-tenant-id': PILOT_IDS.TENANT_ID,
        },
        payload: { phone_e164: phone, purpose: 'LOGIN', otp_code: '123456' },
      });
      expect(verify.statusCode).toBe(200);
      return (verify.json() as { access_token: string }).access_token;
    };

    patientToken = await loginPhone('+919848000001');
    caregiverToken = await loginPhone('+919848000002');
    clinicianToken = signAccessToken({
      sub: clinicianId,
      tenantId: PILOT_IDS.TENANT_ID,
      role: 'CLINICIAN',
      subRole: 'NONE',
      orgId: null,
      mfaVerified: true,
      stepUpScopes: [],
    });
  });

  afterAll(async () => {
    const pool = getPool();
    if (createdGrantIds.length > 0) {
      await pool.query(`DELETE FROM consent_grants WHERE id = ANY($1::uuid[])`, [createdGrantIds]);
    }
    if (createdFlagIds.length > 0) {
      await pool.query(`DELETE FROM caregiver_review_flags WHERE id = ANY($1::uuid[])`, [createdFlagIds]);
    }
    if (createdOrderIds.length > 0) {
      await pool.query(`DELETE FROM dose_occurrences WHERE medication_order_id = ANY($1::uuid[])`, [createdOrderIds]);
      await pool.query(`UPDATE medication_orders SET status = 'DISCONTINUED' WHERE id = ANY($1::uuid[])`, [createdOrderIds]);
    }
    if (createdDocIds.length > 0) {
      await pool.query(`DELETE FROM clinical_facts WHERE document_id = ANY($1::uuid[])`, [createdDocIds]);
      await pool.query(`DELETE FROM clinical_documents WHERE id = ANY($1::uuid[])`, [createdDocIds]);
    }
    if (prevForceFallback === undefined) {
      delete process.env.MEDGEMMA_FORCE_FALLBACK;
    } else {
      process.env.MEDGEMMA_FORCE_FALLBACK = prevForceFallback;
    }
    await app.close();
    await closePool();
  });

  it('extracts raw Rx via MedGemma 2 -> enforces AMBER gate -> confirms into materialized Pillbox + Refill Ledger', async () => {
    const uniqueText = `Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30d\nRunRef-${randomUUID().slice(0, 8)}`;

    const uploadRes = await app.inject({
      method: 'POST',
      url: '/v2/twin/documents',
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        source_kind: 'UPLOAD_PHOTO',
        mime_type: 'text/plain',
        page_count: 1,
        raw_text: uniqueText,
        title: 'Dr. Rao Telma-H Rx (E2E)',
        document_date: '2026-12-12',
        share_with_brief: true,
      },
    });
    expect(uploadRes.statusCode).toBe(201);
    const upBody = uploadRes.json() as {
      document_id: string;
      inference_backend: string;
      facts: Array<{
        fact_id: string;
        review_status: string;
        normalized_code: string | null;
      }>;
    };
    createdDocIds.push(upBody.document_id);
    expect(upBody.facts.length).toBeGreaterThanOrEqual(1);
    const telmaFact = upBody.facts[0]!;
    expect(telmaFact.review_status).toBe('AMBER_REVIEW');
    expect(telmaFact.normalized_code).toBe('NFI-TELM-H');

    // Confirm + Activate Pillbox with schedule & 30d duration
    const confirmRes = await app.inject({
      method: 'PATCH',
      url: `/v2/twin/facts/${telmaFact.fact_id}`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: {
        action: 'CORRECT',
        normalized_code: 'NFI-TELM-H',
        brand_name: 'Telma-H',
        strength: '40/12.5mg',
        dose_value: 1,
        dose_unit: 'tablet',
        frequency_code: '1-0-0',
        meal_timing: 'BEFORE_MEAL',
        schedule_times: ['07:30'],
        duration_days: 30,
        activate_pillbox: true,
      },
    });
    expect(confirmRes.statusCode).toBe(200);
    const confirmBody = confirmRes.json() as {
      review_status: string;
      medication_order_id: string;
      occurrences_created: number;
      opening_units_recorded: number;
    };
    createdOrderIds.push(confirmBody.medication_order_id);
    expect(confirmBody.review_status).toBe('VERIFIED');
    expect(confirmBody.occurrences_created).toBe(2); // Today + tomorrow materialized
    expect(confirmBody.opening_units_recorded).toBe(30);

    // Verify Pillbox list shows newly activated Telma-H dose
    const pillRes = await app.inject({
      method: 'GET',
      url: `/v2/pillbox/occurrences?member_id=${PILOT_IDS.MEMBER_SELF}`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(pillRes.statusCode).toBe(200);
    const pillBody = pillRes.json() as { occurrences: Array<{ brand_name: string }> };
    expect(pillBody.occurrences.some((o) => o.brand_name === 'Telma-H')).toBe(true);

    // Toggle share_with_brief + download encrypted record
    const shareRes = await app.inject({
      method: 'PATCH',
      url: `/v2/twin/documents/${upBody.document_id}`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: { share_with_brief: false },
    });
    expect(shareRes.statusCode).toBe(200);
    expect((shareRes.json() as { share_with_brief: boolean }).share_with_brief).toBe(false);

    const dlRes = await app.inject({
      method: 'GET',
      url: `/v2/twin/documents/${upBody.document_id}/download`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(dlRes.statusCode).toBe(200);
    expect((dlRes.json() as { text_preview: string }).text_preview).toContain('Telma-H');
  });

  it('serves Doctor Brief, Patient Brief (9-locale), Caregiver Duplicate Salt Flag, Refill Summary, and enforces INV-08 revocation', async () => {
    // 1. Grant Caregiver REMINDERS + VIEW and Clinician VIEW temporarily
    const grantCaregiver = await app.inject({
      method: 'POST',
      url: '/v2/consent/grants',
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: {
        subject_member_id: PILOT_IDS.MEMBER_SELF,
        grantee_actor_id: PILOT_IDS.USER_CAREGIVER,
        purpose: 'FAMILY_CARE',
        scopes: ['VIEW', 'REMINDERS'],
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        notice_version: 'dpdp-2026-v1',
      },
    });
    expect(grantCaregiver.statusCode).toBe(201);
    const cgGrantId = (grantCaregiver.json() as { grant_id: string }).grant_id;
    createdGrantIds.push(cgGrantId);

    const grantClin = await app.inject({
      method: 'POST',
      url: '/v2/consent/grants',
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: {
        subject_member_id: PILOT_IDS.MEMBER_SELF,
        grantee_actor_id: clinicianId,
        purpose: 'CLINICAL_TREATMENT',
        scopes: ['VIEW'],
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        notice_version: 'dpdp-2026-v1',
      },
    });
    expect(grantClin.statusCode).toBe(201);
    const clinGrantId = (grantClin.json() as { grant_id: string }).grant_id;
    createdGrantIds.push(clinGrantId);

    // 2. Caregiver posts a Duplicate Generic Salt review flag
    const flagRes = await app.inject({
      method: 'POST',
      url: '/v2/twin/flags',
      headers: {
        authorization: `Bearer ${caregiverToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        flag_kind: 'DUPLICATE_SALT',
        nfi_salt_code: 'NFI-PANT-40',
        summary: 'Caregiver Alert: Duplicate Pantoprazole 40mg (Pan-40 + Pantocid DSR) across Ortho & Cardio',
      },
    });
    expect(flagRes.statusCode).toBe(201);
    createdFlagIds.push((flagRes.json() as { flag_id: string }).flag_id);

    // 3. Refill member summary reflects multi-medication runways
    const refillSumRes = await app.inject({
      method: 'GET',
      url: `/v2/refills/member-summary?member_id=${PILOT_IDS.MEMBER_SELF}`,
      headers: {
        authorization: `Bearer ${caregiverToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(refillSumRes.statusCode).toBe(200);
    const refillSumBody = refillSumRes.json() as { medications: Array<{ brand_name: string }> };
    expect(refillSumBody.medications.some((m) => m.brand_name === 'Apixaban')).toBe(true);

    // 4. Clinician reads Orthopedics 60s Brief -> catches Apixaban risk + NFI-PANT-40 collision + HbA1c drift + Caregiver Flag
    const docBriefRes = await app.inject({
      method: 'GET',
      url: `/v2/twin/doctor-brief?member_id=${PILOT_IDS.MEMBER_SELF}&specialty=orthopedics`,
      headers: {
        authorization: `Bearer ${clinicianToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(docBriefRes.statusCode).toBe(200);
    const docBriefBody = docBriefRes.json() as {
      brief: { criticalWarnings: string[]; synthesisSummary: string };
      duplicate_salt_alerts: Array<{ nfiSaltCode: string }>;
      biomarker_deltas: Array<{ code: string; isDrifting: boolean }>;
      caregiver_flags: Array<{ summary: string }>;
    };
    expect(docBriefBody.duplicate_salt_alerts.some((d) => d.nfiSaltCode === 'NFI-PANT-40')).toBe(true);
    expect(docBriefBody.biomarker_deltas.some((b) => b.code === '4548-4' && b.isDrifting)).toBe(true);
    expect(docBriefBody.caregiver_flags.length).toBeGreaterThanOrEqual(1);
    expect(docBriefBody.brief.criticalWarnings.some((w) => w.includes('Apixaban'))).toBe(true);

    // 5. Telugu Patient Brief synthesis works cleanly
    const patBriefRes = await app.inject({
      method: 'GET',
      url: `/v2/twin/patient-brief?member_id=${PILOT_IDS.MEMBER_SELF}&locale=te`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(patBriefRes.statusCode).toBe(200);
    const patBriefBody = patBriefRes.json() as { brief: { locale: string; plainSummary: string } };
    expect(patBriefBody.brief.locale).toBe('te');
    expect(patBriefBody.brief.plainSummary).toContain('ఆరోగ్య');

    // 6. INV-08 Revocation immediately blocks Clinician brief access with 403
    const revokeRes = await app.inject({
      method: 'DELETE',
      url: `/v2/consent/grants/${clinGrantId}`,
      headers: {
        authorization: `Bearer ${patientToken}`,
        'idempotency-key': randomUUID(),
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(revokeRes.statusCode).toBe(200);

    const blockedBrief = await app.inject({
      method: 'GET',
      url: `/v2/twin/doctor-brief?member_id=${PILOT_IDS.MEMBER_SELF}&specialty=all`,
      headers: {
        authorization: `Bearer ${clinicianToken}`,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
      },
    });
    expect(blockedBrief.statusCode).toBe(403);
  });
});
