import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { buildCoreApiServer } from '../src/server.js';
import { generateTotpCode } from '../src/middleware/auth.js';
import { sanitizeTelemetryFields } from '../src/middleware/logger.js';
import {
  NoblePQCAdapter,
  decryptWithRecordDEK,
  encryptWithRecordDEK,
} from '@aarogyatwin/adapters';
import {
  DEV_TOTP_SECRET_BASE32,
  PILOT_IDS,
  closePool,
  getPool,
  withTenantTx,
} from '@aarogyatwin/db';
import type { MapsRoutingPort, TelephonyBridgePort } from '@aarogyatwin/contracts';
import type { FastifyInstance } from 'fastify';

function headersFor(tenantId = PILOT_IDS.TENANT_ID, token?: string, withJsonBody = true) {
  return {
    ...(withJsonBody ? { 'content-type': 'application/json' } : {}),
    'idempotency-key': randomUUID(),
    'x-correlation-id': randomUUID(),
    'x-tenant-id': tenantId,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
  };
}

async function loginConsumer(app: FastifyInstance, phone: string): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/request',
    headers: headersFor(),
    payload: { phone_e164: phone, purpose: 'LOGIN' },
  });
  const ver = await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/verify',
    headers: headersFor(),
    payload: { phone_e164: phone, otp_code: '123456', purpose: 'LOGIN' },
  });
  return (ver.json() as { access_token: string }).access_token;
}

async function loginB2BWithMfa(app: FastifyInstance, phone: string): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/request',
    headers: headersFor(),
    payload: { phone_e164: phone, purpose: 'LOGIN' },
  });
  const ver = await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/verify',
    headers: headersFor(),
    payload: { phone_e164: phone, otp_code: '123456', purpose: 'LOGIN' },
  });
  const chal = (ver.json() as { challenge_token: string }).challenge_token;
  const totp = generateTotpCode(DEV_TOTP_SECRET_BASE32);
  const mfa = await app.inject({
    method: 'POST',
    url: '/v2/auth/mfa/verify',
    headers: headersFor(),
    payload: { challenge_token: chal, totp_code: totp },
  });
  return (mfa.json() as { access_token: string }).access_token;
}

describe('Phase 1 Gate: Foundation, RLS, MPI, Consent, PQC & Ports', () => {
  let app: FastifyInstance;
  let baseUrl = '';

  beforeAll(async () => {
    const pool = getPool();
    await pool.query(
      `DELETE FROM consent_grants WHERE tenant_id = $1 AND subject_member_id = $2 AND grantee_actor_id = $3`,
      [PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_MOTHER, PILOT_IDS.USER_CAREGIVER],
    );
    const built = await buildCoreApiServer();
    app = built.app;
    const addr = await app.listen({ port: 0, host: '127.0.0.1' });
    baseUrl = addr;
  });

  afterAll(async () => {
    await app.close();
    await closePool();
  });

  it('AC-23 / INV-11: performs ML-DSA-65, SLH-DSA-SHA2-128f, and per-record AES-256-GCM DEK round-trips', async () => {
    const pqc = new NoblePQCAdapter();
    const digest = new Uint8Array(createHash('sha256').update('erx-v1-payload').digest());

    const txSig = await pqc.signTx(digest);
    expect(txSig.algorithm).toBe('ML-DSA-65');
    expect(txSig.keyVersion).toBeTruthy();
    expect(await pqc.verifyTx(digest, txSig)).toBe(true);

    const tampered = new Uint8Array(digest);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    expect(await pqc.verifyTx(tampered, txSig)).toBe(false);

    const archSig = await pqc.signArchive(digest);
    expect(archSig.algorithm).toBe('SLH-DSA-SHA2-128f');
    expect(await pqc.verifyArchive(digest, archSig)).toBe(true);

    const dek = new Uint8Array(randomBytes(32));
    const aad = `member:${PILOT_IDS.MEMBER_SELF}`;
    const wrapped = await pqc.wrapRecordDEK(dek, aad);
    const unwrapped = await pqc.unwrapRecordDEK(wrapped, aad);
    expect(Buffer.from(unwrapped).equals(Buffer.from(dek))).toBe(true);

    const encrypted = encryptWithRecordDEK(Buffer.from('Metformin 500mg'), dek, aad);
    const decrypted = decryptWithRecordDEK(encrypted, unwrapped, aad);
    expect(decrypted.toString('utf8')).toBe('Metformin 500mg');
  });

  it('AC-10 / INV-09: redacts sensitive telemetry fields and rejects unknown payload keys with 400', async () => {
    const scrubbed = sanitizeTelemetryFields({
      correlationId: randomUUID(),
      pan: '4111111111111111',
      cvv: '999',
      phone: '+919848000001',
      verbatimText: 'Secret clinical note',
      lat: 17.385,
      lon: 78.4867,
    });
    expect(scrubbed.pan).toBe('[REDACTED]');
    expect(scrubbed.cvv).toBe('[REDACTED]');
    expect(scrubbed.phone).toBe('[REDACTED]');
    expect(scrubbed.verbatimText).toBe('[REDACTED]');
    expect(scrubbed.lat).toBe('[REDACTED]');
    expect(scrubbed.lon).toBe('[REDACTED]');

    const token = await loginConsumer(app, '+919848000001');
    const badRes = await app.inject({
      method: 'POST',
      url: '/v2/family/members',
      headers: headersFor(PILOT_IDS.TENANT_ID, token),
      payload: {
        family_id: PILOT_IDS.FAMILY_1,
        full_name: 'Test Adult',
        dob: '1990-01-01',
        dob_precision: 'EXACT',
        relationship: 'BROTHER',
        card_number_extra: 'unexpected',
      },
    });
    expect(badRes.statusCode).toBe(400);
    expect((badRes.json() as { code: string }).code).toBe('UNKNOWN_FIELDS');
  });

  it('AC-24 / INV-12: blocks minor without DigiLocker proof (403), enforces 6-member limit (422), and requires 2-person Governance approval for DPDP §14 nominee', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');

    // Create isolated family to test exact 6-member boundary cleanly
    const testFamilyId = randomUUID();
    const pool = getPool();
    await pool.query(
      `INSERT INTO families (id, tenant_id, primary_user_id, max_dependents) VALUES ($1, $2, $3, 6)`,
      [testFamilyId, PILOT_IDS.TENANT_ID, PILOT_IDS.USER_PATIENT],
    );

    // 1. Minor without DigiLocker proof -> 403
    const minorFail = await app.inject({
      method: 'POST',
      url: '/v2/family/members',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        family_id: testFamilyId,
        full_name: 'Aarav Rao',
        dob: '2018-05-10',
        dob_precision: 'EXACT',
        relationship: 'SON',
      },
    });
    expect(minorFail.statusCode).toBe(403);
    expect((minorFail.json() as { code: string }).code).toBe('GUARDIAN_PROOF_REQUIRED');

    // 2. Verify DigiLocker guardian proof -> minor succeeds with tracking_disabled = true
    const gVer = await app.inject({
      method: 'POST',
      url: '/v1/consent/guardian-verify',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        family_id: testFamilyId,
        provider: 'DIGILOCKER',
        verification_token: 'DIGI_VERIFIED_TOKEN_001',
      },
    });
    expect(gVer.statusCode).toBe(201);
    const proofRef = (gVer.json() as { proof_ref: string }).proof_ref;

    const minorOk = await app.inject({
      method: 'POST',
      url: '/v2/family/members',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        family_id: testFamilyId,
        full_name: 'Aarav Rao',
        dob: '2018-05-10',
        dob_precision: 'EXACT',
        relationship: 'SON',
        guardian_proof_ref: proofRef,
      },
    });
    expect(minorOk.statusCode).toBe(201);
    const minorBody = minorOk.json() as { member_id: string; is_minor: boolean; tracking_disabled: boolean };
    expect(minorBody.is_minor).toBe(true);
    expect(minorBody.tracking_disabled).toBe(true);

    // 3. Fill up to 6 members, then 7th fails with 422 MAX_DEPENDENTS_EXCEEDED
    for (let i = 2; i <= 6; i += 1) {
      const m = await app.inject({
        method: 'POST',
        url: '/v2/family/members',
        headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
        payload: {
          family_id: testFamilyId,
          full_name: `Relative ${i}`,
          dob: '1980-01-01',
          dob_precision: 'YEAR',
          relationship: 'RELATIVE',
        },
      });
      expect(m.statusCode).toBe(201);
    }

    const seventh = await app.inject({
      method: 'POST',
      url: '/v2/family/members',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        family_id: testFamilyId,
        full_name: 'Seventh Relative',
        dob: '1980-01-01',
        dob_precision: 'YEAR',
        relationship: 'RELATIVE',
      },
    });
    expect(seventh.statusCode).toBe(422);
    expect((seventh.json() as { code: string }).code).toBe('MAX_DEPENDENTS_EXCEEDED');

    // 4. DPDP §14 dormant nominee grant -> 2-person Governance approval required
    const nomineeGrant = await app.inject({
      method: 'POST',
      url: '/v2/consent/grants',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        subject_member_id: PILOT_IDS.MEMBER_SELF,
        grantee_actor_id: PILOT_IDS.USER_CAREGIVER,
        purpose: 'DPDP_NOMINEE',
        scopes: ['VIEW'],
        expires_at: new Date(Date.now() + 86_400_000).toISOString(),
        notice_version: 'dpdp-2026-v1',
        is_dormant_nominee: true,
      },
    });
    expect(nomineeGrant.statusCode).toBe(201);
    const nomBody = nomineeGrant.json() as { grant_id: string; algorithm_id: string; nominee_status: string };
    expect(nomBody.algorithm_id).toBe('SLH-DSA-SHA2-128f');
    expect(nomBody.nominee_status).toBe('DORMANT');

    // Caregiver still has ZERO access while nominee is DORMANT
    const caregiverToken = await loginConsumer(app, '+919848000002');
    const preActRead = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_SELF}/summary`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(preActRead.statusCode).toBe(403);

    // Activate nominee -> 202 PENDING_REVIEW
    const reqAct = await app.inject({
      method: 'POST',
      url: '/v1/consent/nominee-activate',
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
      payload: {
        grant_id: nomBody.grant_id,
        subject_member_id: PILOT_IDS.MEMBER_SELF,
        evidence_ref: 'CERT-HOSP-2026-991',
        reason: 'Patient incapacitated per hospital certificate',
      },
    });
    expect(reqAct.statusCode).toBe(202);

    const gov1Token = await loginB2BWithMfa(app, '+919848000018');
    const gov2Token = await loginB2BWithMfa(app, '+919848000019');

    // 1st approval leaves PENDING_REVIEW
    const app1 = await app.inject({
      method: 'POST',
      url: `/v2/governance/nominees/${nomBody.grant_id}/approve`,
      headers: headersFor(PILOT_IDS.TENANT_ID, gov1Token, false),
    });
    expect(app1.statusCode).toBe(200);
    expect((app1.json() as { nominee_status: string }).nominee_status).toBe('PENDING_REVIEW');

    // Same operator cannot provide 2nd approval -> 403 TWO_PERSON_APPROVAL_REQUIRED
    const sameOp = await app.inject({
      method: 'POST',
      url: `/v2/governance/nominees/${nomBody.grant_id}/approve`,
      headers: headersFor(PILOT_IDS.TENANT_ID, gov1Token, false),
    });
    expect(sameOp.statusCode).toBe(403);
    expect((sameOp.json() as { code: string }).code).toBe('TWO_PERSON_APPROVAL_REQUIRED');

    // 2nd distinct operator activates with SLH-DSA
    const app2 = await app.inject({
      method: 'POST',
      url: `/v2/governance/nominees/${nomBody.grant_id}/approve`,
      headers: headersFor(PILOT_IDS.TENANT_ID, gov2Token, false),
    });
    expect(app2.statusCode).toBe(200);
    expect((app2.json() as { nominee_status: string; algorithm_id: string }).nominee_status).toBe('ACTIVE');
    expect((app2.json() as { algorithm_id: string }).algorithm_id).toBe('SLH-DSA-SHA2-128f');

    // Clean up extra test family grant
    await app.inject({
      method: 'DELETE',
      url: `/v2/consent/grants/${nomBody.grant_id}`,
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken, false),
    });
  });

  it('INV-08: live consent check blocks REST, attachment resolver, and terminates active WebSocket on revoke', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const caregiverToken = await loginConsumer(app, '+919848000002');

    // Adult relative starts with zero access
    const denied = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_MOTHER}/summary`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(denied.statusCode).toBe(403);

    // Grant VIEW access
    const grantRes = await app.inject({
      method: 'POST',
      url: '/v2/consent/grants',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        subject_member_id: PILOT_IDS.MEMBER_MOTHER,
        grantee_actor_id: PILOT_IDS.USER_CAREGIVER,
        purpose: 'FAMILY_CARE',
        scopes: ['VIEW'],
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        notice_version: 'v1',
      },
    });
    expect(grantRes.statusCode).toBe(201);
    const grantId = (grantRes.json() as { grant_id: string }).grant_id;

    // Allowed on REST & attachment resolver
    const allowedSummary = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_MOTHER}/summary`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(allowedSummary.statusCode).toBe(200);

    const allowedResolver = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_MOTHER}/attachment-resolver`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(allowedResolver.statusCode).toBe(200);

    // Connect WebSocket and wait for CONNECTED, then revoke grant -> receive REVOKE_CLEAR
    const wsUrl = `${baseUrl.replace('http', 'ws')}/v2/ws?token=${encodeURIComponent(caregiverToken)}&channel=twin&subject_member_id=${PILOT_IDS.MEMBER_MOTHER}`;
    const wsMessages: Array<{ type: string }> = [];
    const wsClosedPromise = new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      ws.on('message', (data) => {
        const parsed = JSON.parse(data.toString()) as { type: string };
        wsMessages.push(parsed);
        if (parsed.type === 'CONNECTED') {
          void app.inject({
            method: 'DELETE',
            url: `/v2/consent/grants/${grantId}`,
            headers: headersFor(PILOT_IDS.TENANT_ID, patientToken, false),
          });
        }
      });
      ws.on('close', () => resolve());
      ws.on('error', (err) => reject(err));
    });

    await wsClosedPromise;
    expect(wsMessages.some((m) => m.type === 'CONNECTED')).toBe(true);
    expect(wsMessages.some((m) => m.type === 'REVOKE_CLEAR')).toBe(true);

    // Immediately denied on next REST and attachment fetch
    const afterRevokeSummary = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_MOTHER}/summary`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(afterRevokeSummary.statusCode).toBe(403);

    const afterRevokeResolver = await app.inject({
      method: 'GET',
      url: `/v2/family/members/${PILOT_IDS.MEMBER_MOTHER}/attachment-resolver`,
      headers: headersFor(PILOT_IDS.TENANT_ID, caregiverToken),
    });
    expect(afterRevokeResolver.statusCode).toBe(403);

    // Public rotating QR card exposes only patient-selected fields
    const qrUpsert = await app.inject({
      method: 'POST',
      url: '/v2/public/card',
      headers: headersFor(PILOT_IDS.TENANT_ID, patientToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        blood_group: 'O+',
        severe_allergies: ['Penicillin'],
        high_alert_meds: ['Insulin Glargine'],
        implants: [],
        ice_contacts: [{ name: 'Caregiver', relation: 'Spouse', masked_ref: 'ICE_REF_1' }],
      },
    });
    expect(qrUpsert.statusCode).toBe(200);
    const rotToken = (qrUpsert.json() as { rotating_token: string }).rotating_token;

    const qrPublic = await app.inject({
      method: 'GET',
      url: `/v2/public/card/${rotToken}`,
    });
    expect(qrPublic.statusCode).toBe(200);
    expect((qrPublic.json() as { blood_group: string }).blood_group).toBe('O+');
  });

  it('enforces real PostgreSQL RLS isolation across tenants via aarogya_app role', async () => {
    const otherTenant = randomUUID();
    const rows = await withTenantTx({ tenantId: otherTenant, actorId: PILOT_IDS.USER_PATIENT }, async (client) => {
      const res = await client.query(`SELECT id FROM family_members`);
      return res.rows;
    });
    expect(rows.length).toBe(0);
  });

  it('INV-12: swaps external MapsRoutingPort and TelephonyBridgePort implementations with zero domain code changes', async () => {
    const altMaps: MapsRoutingPort = {
      async geocode() {
        return { lat: 12.9716, lon: 77.5946 };
      },
      async routeETA() {
        return { distance_m: 1200, eta_s: 180, source: 'google_maps_alt', as_of: new Date().toISOString() };
      },
    };
    const altTelephony: TelephonyBridgePort = {
      async triggerMaskedRing() {
        return { callSid: 'twilio_alt_ring' };
      },
      async openMaskedBridge() {
        return { bridgeId: 'twilio_alt_bridge' };
      },
      async terminateBridge() {
        return;
      },
    };
    const altServer = await buildCoreApiServer({ services: { maps: altMaps, telephony: altTelephony } });
    expect(await altServer.services.maps.routeETA({ lat: 1, lon: 1 }, { lat: 2, lon: 2 })).toMatchObject({
      source: 'google_maps_alt',
    });
    expect(await altServer.services.telephony.triggerMaskedRing({ caseId: 'c1', attemptId: 'a1', targetRef: 'r1' })).toEqual({
      callSid: 'twilio_alt_ring',
    });
    await altServer.app.close();
  });
});
