import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomUUID } from 'node:crypto';
import { buildCoreApiServer } from '../src/server.js';
import { MockMedGemmaAdapter } from '@aarogyatwin/adapters';
import { PILOT_IDS, closePool, getPool } from '@aarogyatwin/db';
import { runPillboxGraceSweep } from '../src/workers/pillbox-grace.js';
import type { FastifyInstance } from 'fastify';

function headersFor(token?: string, withJsonBody = true) {
  return {
    ...(withJsonBody ? { 'content-type': 'application/json' } : {}),
    'idempotency-key': randomUUID(),
    'x-correlation-id': randomUUID(),
    'x-tenant-id': PILOT_IDS.TENANT_ID,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function loginPatient(app: FastifyInstance): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/request',
    headers: headersFor(),
    payload: { phone_e164: '+919848000001', purpose: 'LOGIN' },
  });
  const ver = await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/verify',
    headers: headersFor(),
    payload: { phone_e164: '+919848000001', otp_code: '123456', purpose: 'LOGIN' },
  });
  return (ver.json() as { access_token: string }).access_token;
}

describe('Phase 2 Gate: Verified Health Twin, Provenance, Amber Gate, Pillbox & Refills', () => {
  let app: FastifyInstance;
  const mockAi = new MockMedGemmaAdapter();

  beforeAll(async () => {
    const built = await buildCoreApiServer({ services: { edgeAi: mockAi } });
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await closePool();
  });

  it('AC-04 / INV-07: blocks 0.99 unmapped salt, ambiguous decimal, missing strength, and low confidence in AMBER_REVIEW', async () => {
    const token = await loginPatient(app);

    const payloadJson = JSON.stringify({
      saltTest: randomUUID(),
      extractions: [
        {
          pageNum: 1,
          bbox: { x: 0.1, y: 0.1, w: 0.5, h: 0.05, rotation: 0 },
          verbatimText: 'Tab InventedMysticDrug 500mg OD',
          candidateSalt: 'NFI-UNMAPPED-9999',
          strength: '500mg',
          doseValue: '1',
          doseUnit: 'tablet',
          confidence: 0.99,
        },
        {
          pageNum: 1,
          bbox: { x: 0.1, y: 0.2, w: 0.5, h: 0.05, rotation: 0 },
          verbatimText: 'Tab Metformin .5 tab OD',
          candidateSalt: 'NFI-MET-500',
          strength: '500mg',
          doseValue: '.5',
          doseUnit: 'tablet',
          confidence: 0.95,
        },
        {
          pageNum: 1,
          bbox: { x: 0.1, y: 0.3, w: 0.5, h: 0.05, rotation: 0 },
          verbatimText: 'Tab Atorvastatin OD',
          candidateSalt: 'NFI-ATRV-10',
          doseValue: '1',
          doseUnit: 'tablet',
          confidence: 0.93,
        },
        {
          pageNum: 1,
          bbox: { x: 0.1, y: 0.4, w: 0.5, h: 0.05, rotation: 0 },
          verbatimText: 'Tab Amlodipine 5mg OD',
          candidateSalt: 'NFI-AMLO-5',
          strength: '5mg',
          doseValue: '1',
          doseUnit: 'tablet',
          confidence: 0.72,
        },
      ],
    });

    const b64 = Buffer.from(payloadJson, 'utf8').toString('base64');
    const up = await app.inject({
      method: 'POST',
      url: '/v2/twin/documents',
      headers: headersFor(token),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        source_kind: 'UPLOAD_PHOTO',
        mime_type: 'image/jpeg',
        page_count: 1,
        content_base64: b64,
      },
    });
    expect(up.statusCode).toBe(201);
    const upBody = up.json() as {
      document_id: string;
      deduplicated: boolean;
      facts: Array<{ fact_id: string; review_status: string; null_reason: string | null }>;
    };
    expect(upBody.deduplicated).toBe(false);
    expect(upBody.facts).toHaveLength(4);
    expect(upBody.facts.every((f) => f.review_status === 'AMBER_REVIEW')).toBe(true);
    expect(upBody.facts.map((f) => f.null_reason)).toEqual([
      'UNMAPPED_NFI_SALT',
      'AMBIGUOUS_DECIMAL',
      'MISSING_DOSE_STRENGTH',
      'LOW_CONFIDENCE',
    ]);

    // SHA-256 deduplication preserves receipt event without creating duplicate facts
    const dup = await app.inject({
      method: 'POST',
      url: '/v2/twin/documents',
      headers: headersFor(token),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        source_kind: 'UPLOAD_PHOTO',
        mime_type: 'image/jpeg',
        page_count: 1,
        content_base64: b64,
      },
    });
    expect(dup.statusCode).toBe(200);
    expect((dup.json() as { deduplicated: boolean; receipt_count: number }).deduplicated).toBe(true);
    expect((dup.json() as { receipt_count: number }).receipt_count).toBe(2);

    // Confirming AMBER_REVIEW unmapped salt to activate pillbox MUST fail with 422 AMBER_REVIEW_REQUIRED
    const unmappedFactId = upBody.facts[0]!.fact_id;
    const blocked = await app.inject({
      method: 'PATCH',
      url: `/v2/twin/facts/${unmappedFactId}`,
      headers: headersFor(token),
      payload: {
        action: 'CONFIRM',
        activate_pillbox: true,
        strength: '500mg',
        dose_value: 1,
        dose_unit: 'tablet',
      },
    });
    expect(blocked.statusCode).toBe(422);
    expect((blocked.json() as { code: string }).code).toBe('AMBER_REVIEW_REQUIRED');

    // Explicit CORRECT to mapped NFI-2026 salt resolves AMBER_REVIEW and activates pillbox
    const fixed = await app.inject({
      method: 'PATCH',
      url: `/v2/twin/facts/${unmappedFactId}`,
      headers: headersFor(token),
      payload: {
        action: 'CORRECT',
        normalized_code: 'NFI-MET-500',
        strength: '500mg',
        dose_value: 1,
        dose_unit: 'tablet',
        activate_pillbox: true,
        correction_reason: 'Clinician confirmed Metformin 500mg',
      },
    });
    expect(fixed.statusCode).toBe(200);
    expect((fixed.json() as { review_status: string; medication_order_id: string }).review_status).toBe('VERIFIED');
    expect((fixed.json() as { medication_order_id: string }).medication_order_id).toBeTruthy();
  });

  it('AC-06: resolves DOCUMENT_BOX, SIGNED_RESOURCE, and amended STRUCTURED_FIELD provenance with prior history', async () => {
    const token = await loginPatient(app);
    const pool = getPool();

    // 1. DOCUMENT_BOX from encrypted upload
    const docPayload = JSON.stringify({
      tag: randomUUID(),
      extractions: [
        {
          pageNum: 1,
          bbox: { x: 0.15, y: 0.3, w: 0.7, h: 0.1, rotation: 0 },
          verbatimText: 'Tab Glycomet 500mg OD',
          candidateSalt: 'NFI-MET-500',
          strength: '500mg',
          doseValue: '1',
          doseUnit: 'tablet',
          confidence: 0.96,
        },
      ],
    });
    const up = await app.inject({
      method: 'POST',
      url: '/v2/twin/documents',
      headers: headersFor(token),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        source_kind: 'UPLOAD_PDF',
        mime_type: 'application/pdf',
        page_count: 1,
        content_base64: Buffer.from(docPayload).toString('base64'),
      },
    });
    expect(up.statusCode).toBe(201);
    const docFactId = (up.json() as { facts: Array<{ fact_id: string }> }).facts[0]!.fact_id;

    const docEvidence = await app.inject({
      method: 'GET',
      url: `/v2/twin/evidence/${docFactId}`,
      headers: headersFor(token, false),
    });
    expect(docEvidence.statusCode).toBe(200);
    const docEvJson = docEvidence.json() as {
      evidence_kind: string;
      source_detail: { decrypted_sha256: string; bbox_normalized: { x: number } };
    };
    expect(docEvJson.evidence_kind).toBe('DOCUMENT_BOX');
    expect(docEvJson.source_detail.decrypted_sha256).toBe(
      createHash('sha256').update(Buffer.from(docPayload)).digest('hex'),
    );

    // 2. SIGNED_RESOURCE + 3. Amended STRUCTURED_FIELD
    const ordId = randomUUID();
    const sigId = randomUUID();
    await pool.query(
      `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
       VALUES ($1, $2, 'ERX', $3, 'ML-DSA-65', 'pqc-kms-v1', $4, 'c2ln')`,
      [sigId, PILOT_IDS.TENANT_ID, ordId, createHash('sha256').update(ordId).digest('hex')],
    );
    await pool.query(
      `INSERT INTO medication_orders
        (id, tenant_id, member_id, rx_version, nfi_salt_code, brand_name, strength, form, dose_value, dose_unit,
         route, frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, is_prn, status, sig_algorithm, signature_ref)
       VALUES ($1, $2, $3, 1, 'NFI-ATRV-10', 'Lipitor 10', '10mg', 'TABLET', 1, 'tablet', 'ORAL', 'HS', 'AFTER_MEAL', ARRAY['21:00'], 'Asia/Kolkata', CURRENT_DATE, false, 'ACTIVE', 'ML-DSA-65', $4)`,
      [ordId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, sigId],
    );

    const signedFactId = randomUUID();
    await pool.query(
      `INSERT INTO clinical_facts
        (id, tenant_id, member_id, fact_type, evidence_kind, signed_resource_id, signed_resource_version,
         verbatim_text, normalized_code, normalized_value, ucum_unit, review_status)
       VALUES ($1, $2, $3, 'MEDICATION', 'SIGNED_RESOURCE', $4, 1, 'Lipitor 10mg HS', 'NFI-ATRV-10', '1 tablet', 'tablet', 'VERIFIED')`,
      [signedFactId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, ordId],
    );

    const signedEv = await app.inject({
      method: 'GET',
      url: `/v2/twin/evidence/${signedFactId}`,
      headers: headersFor(token, false),
    });
    expect(signedEv.statusCode).toBe(200);
    expect((signedEv.json() as { source_detail: { signature: { algorithm_id: string } } }).source_detail.signature.algorithm_id).toBe('ML-DSA-65');

    // Amended lab observation STRUCTURED_FIELD
    const oldLabFactId = randomUUID();
    const newLabFactId = randomUUID();
    await pool.query(
      `INSERT INTO clinical_facts
        (id, tenant_id, member_id, fact_type, evidence_kind, accession_field_path, verbatim_text, normalized_code, normalized_value, ucum_unit, review_status)
       VALUES ($1, $2, $3, 'LAB_OBSERVATION', 'STRUCTURED_FIELD', 'ACC-991/HbA1c/value', 'HbA1c 7.9%', '4548-4', '7.9', '%', 'VERIFIED')`,
      [oldLabFactId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF],
    );
    await pool.query(
      `INSERT INTO clinical_facts
        (id, tenant_id, member_id, fact_type, evidence_kind, accession_field_path, verbatim_text, normalized_code, normalized_value, ucum_unit, review_status, supersedes_fact_id)
       VALUES ($1, $2, $3, 'LAB_OBSERVATION', 'STRUCTURED_FIELD', 'ACC-991/HbA1c/value', 'HbA1c 7.4% (corrected analyzer calibration)', '4548-4', '7.4', '%', 'VERIFIED', $4)`,
      [newLabFactId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, oldLabFactId],
    );

    const labEv = await app.inject({
      method: 'GET',
      url: `/v2/twin/evidence/${newLabFactId}`,
      headers: headersFor(token, false),
    });
    expect(labEv.statusCode).toBe(200);
    const labBody = labEv.json() as {
      evidence_kind: string;
      prior_versions: Array<{ id: string; normalized_value: string }>;
    };
    expect(labBody.evidence_kind).toBe('STRUCTURED_FIELD');
    expect(labBody.prior_versions).toHaveLength(1);
    expect(labBody.prior_versions[0]?.normalized_value).toBe('7.9');
  });

  it('AC-15: debits exactly once on duplicate offline dose taps, reconciles escalated doses, enforces snooze cap, and anchors manual refill counts', async () => {
    const token = await loginPatient(app);
    const pool = getPool();

    const ordId = randomUUID();
    const sigId = randomUUID();
    await pool.query(
      `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
       VALUES ($1, $2, 'ERX', $3, 'ML-DSA-65', 'pqc-kms-v1', $4, 'c2ln')`,
      [sigId, PILOT_IDS.TENANT_ID, ordId, createHash('sha256').update(ordId).digest('hex')],
    );
    await pool.query(
      `INSERT INTO medication_orders
        (id, tenant_id, member_id, rx_version, nfi_salt_code, brand_name, strength, form, dose_value, dose_unit,
         route, frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, is_prn, status, sig_algorithm, signature_ref)
       VALUES ($1, $2, $3, 1, 'NFI-MET-500', 'Glycomet 500', '500mg', 'TABLET', 1, 'tablet', 'ORAL', 'BD', 'AFTER_MEAL', ARRAY['08:00','20:00'], 'Asia/Kolkata', CURRENT_DATE, false, 'ACTIVE', 'ML-DSA-65', $4)`,
      [ordId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, sigId],
    );

    // Seed opening stock = 20 units
    await pool.query(
      `INSERT INTO refill_stock_ledger (id, tenant_id, member_id, medication_order_id, entry_type, delta_units, source_ref_id)
       VALUES ($1, $2, $3, $4, 'OPENING_COUNT', 20, $5)`,
      [randomUUID(), PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, ordId, randomUUID()],
    );

    // Create 3 occurrences: occ1 (DUE), occ2 (overdue -> UNCONFIRMED via grace sweep), occ3 (future SCHEDULED)
    const occ1 = randomUUID();
    const occ2 = randomUUID();
    const occ3 = randomUUID();
    await pool.query(
      `INSERT INTO dose_occurrences (id, tenant_id, medication_order_id, member_id, scheduled_at, effective_grace_at, status)
       VALUES
         ($1, $4, $5, $6, now() - INTERVAL '2 hours', now() + INTERVAL '1 hour', 'DUE'),
         ($2, $4, $5, $6, now() - INTERVAL '4 hours', now() - INTERVAL '10 minutes', 'DUE'),
         ($3, $4, $5, $6, now() + INTERVAL '6 hours', now() + INTERVAL '7 hours', 'SCHEDULED')`,
      [occ1, occ2, occ3, PILOT_IDS.TENANT_ID, ordId, PILOT_IDS.MEMBER_SELF],
    );

    // Snooze cap enforcement: 30m + 15m succeeds (2/45), 3rd snooze rejected with 422
    const s1 = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ1}/snooze`,
      headers: headersFor(token),
      payload: { snooze_minutes: 30 },
    });
    expect(s1.statusCode).toBe(200);
    const s2 = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ1}/snooze`,
      headers: headersFor(token),
      payload: { snooze_minutes: 15 },
    });
    expect(s2.statusCode).toBe(200);
    const s3 = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ1}/snooze`,
      headers: headersFor(token),
      payload: { snooze_minutes: 15 },
    });
    expect(s3.statusCode).toBe(422);

    // Grace sweep escalates overdue occ2 -> UNCONFIRMED
    const sweepClient = await pool.connect();
    try {
      const sweep = await runPillboxGraceSweep(sweepClient);
      expect(sweep.occurrenceIds).toContain(occ2);
    } finally {
      sweepClient.release();
    }

    // Duplicate offline taps for occ1 (different Idempotency-Keys & client_action_ids) MUST debit only 1 unit!
    const tap1 = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ1}/confirm`,
      headers: headersFor(token),
      payload: { client_action_id: randomUUID() },
    });
    expect(tap1.statusCode).toBe(200);
    const tap2 = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ1}/confirm`,
      headers: headersFor(token),
      payload: { client_action_id: randomUUID() },
    });
    expect(tap2.statusCode).toBe(200);
    expect((tap2.json() as { already_confirmed: boolean }).already_confirmed).toBe(true);

    // Late offline confirmation reconciles escalated occ2
    const lateTap = await app.inject({
      method: 'POST',
      url: `/v2/pillbox/occurrences/${occ2}/confirm`,
      headers: headersFor(token),
      payload: { client_action_id: randomUUID(), taken_at: new Date(Date.now() - 1800_000).toISOString() },
    });
    expect(lateTap.statusCode).toBe(200);
    expect((lateTap.json() as { reconciled_from_escalation: boolean }).reconciled_from_escalation).toBe(true);

    // Verify optimistic = 18 (20 - 2), conservative = 17 (1 unresolved future occ3)
    const ledger1 = await app.inject({
      method: 'GET',
      url: `/v2/refills/ledger?member_id=${PILOT_IDS.MEMBER_SELF}&medication_order_id=${ordId}`,
      headers: headersFor(token, false),
    });
    expect(ledger1.statusCode).toBe(200);
    const f1 = (ledger1.json() as { forecast: { optimisticUnits: number; conservativeUnits: number; status: string } }).forecast;
    expect(f1.status).toBe('FORECAST_READY');
    expect(f1.optimisticUnits).toBe(18);
    expect(f1.conservativeUnits).toBe(17);

    // Manual reconcile to 10 units anchors future forecast
    const rec = await app.inject({
      method: 'POST',
      url: '/v2/refills/reconcile',
      headers: headersFor(token),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        medication_order_id: ordId,
        counted_units: 10,
        reconcile_ref_id: randomUUID(),
      },
    });
    expect(rec.statusCode).toBe(201);

    const ledger2 = await app.inject({
      method: 'GET',
      url: `/v2/refills/ledger?member_id=${PILOT_IDS.MEMBER_SELF}&medication_order_id=${ordId}`,
      headers: headersFor(token, false),
    });
    const f2 = (ledger2.json() as { forecast: { optimisticUnits: number; conservativeUnits: number } }).forecast;
    expect(f2.optimisticUnits).toBe(10);
    expect(f2.conservativeUnits).toBe(9);

    // PRN medication returns COUNT_REQUIRED
    const prnOrdId = randomUUID();
    await pool.query(
      `INSERT INTO medication_orders
        (id, tenant_id, member_id, rx_version, nfi_salt_code, brand_name, strength, form, dose_value, dose_unit,
         route, frequency_code, meal_timing, schedule_times, schedule_timezone, active_start, is_prn, status, sig_algorithm, signature_ref)
       VALUES ($1, $2, $3, 1, 'NFI-PARA-650', 'Dolo 650', '650mg', 'TABLET', 1, 'tablet', 'ORAL', 'PRN', 'ANYTIME', ARRAY['08:00'], 'Asia/Kolkata', CURRENT_DATE, true, 'ACTIVE', 'ML-DSA-65', $4)`,
      [prnOrdId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, sigId],
    );
    const prnLedger = await app.inject({
      method: 'GET',
      url: `/v2/refills/ledger?member_id=${PILOT_IDS.MEMBER_SELF}&medication_order_id=${prnOrdId}`,
      headers: headersFor(token, false),
    });
    expect((prnLedger.json() as { forecast: { status: string } }).forecast.status).toBe('COUNT_REQUIRED');
  });
});
