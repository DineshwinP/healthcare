import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { buildCoreApiServer } from '../src/server.js';
import { DEV_TOTP_SECRET_BASE32, PILOT_IDS, closePool, getPool } from '@aarogyatwin/db';
import { generateTotpCode } from '../src/middleware/auth.js';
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

async function loginB2B(app: FastifyInstance, phone: string): Promise<string> {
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
  const mfa = await app.inject({
    method: 'POST',
    url: '/v2/auth/mfa/verify',
    headers: headersFor(),
    payload: { challenge_token: chal, totp_code: generateTotpCode(DEV_TOTP_SECRET_BASE32) },
  });
  return (mfa.json() as { access_token: string }).access_token;
}

describe('Phase 4 Core Gate: Governance Dual-Clock Breach, 180d WORM, Bill Audit, Payer, Telemed & Voice', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    const built = await buildCoreApiServer();
    app = built.app;
  });

  afterAll(async () => {
    await app.close();
    await closePool();
  });

  it('AC-09 / AC-24 / INV-10: tracks independent 6h CERT-In & 72h DPBI clocks and persists 180-day India WORM ICT logs', async () => {
    const govToken = await loginB2B(app, '+919848000018');
    const detectedAt = new Date('2026-12-12T10:00:00Z');

    const incRes = await app.inject({
      method: 'POST',
      url: '/v2/governance/incidents',
      headers: headersFor(govToken),
      payload: {
        severity: 'CRITICAL',
        summary_code: 'SUSPECTED_UNAUTHORIZED_EXPORT',
        detected_at: detectedAt.toISOString(),
      },
    });
    expect(incRes.statusCode).toBe(201);
    const inc = incRes.json() as {
      incident_id: string;
      cert_in_due_at: string;
      dpbi_due_at: string;
      worm_retain_until: string;
    };

    const certDiffHours = (new Date(inc.cert_in_due_at).getTime() - detectedAt.getTime()) / 3600_000;
    const dpbiDiffHours = (new Date(inc.dpbi_due_at).getTime() - detectedAt.getTime()) / 3600_000;
    const wormDays = (new Date(inc.worm_retain_until).getTime() - Date.now()) / 86_400_000;

    expect(certDiffHours).toBe(6);
    expect(dpbiDiffHours).toBe(72);
    expect(wormDays).toBeGreaterThanOrEqual(179);

    // Record independent CERT-In and DPBI receipts
    const r1 = await app.inject({
      method: 'POST',
      url: `/v2/governance/incidents/${inc.incident_id}/receipt`,
      headers: headersFor(govToken),
      payload: { regulator: 'CERT_IN', receipt_ref: 'CERT-IN-2026-7712' },
    });
    expect(r1.statusCode).toBe(200);
    expect((r1.json() as { cert_in_receipt_ref: string; status: string }).cert_in_receipt_ref).toBe('CERT-IN-2026-7712');
    expect((r1.json() as { status: string }).status).toBe('CERT_IN_REPORTED');

    const r2 = await app.inject({
      method: 'POST',
      url: `/v2/governance/incidents/${inc.incident_id}/receipt`,
      headers: headersFor(govToken),
      payload: { regulator: 'DPBI', receipt_ref: 'DPBI-2026-8841' },
    });
    expect(r2.statusCode).toBe(200);
    expect((r2.json() as { dpbi_receipt_ref: string; status: string }).dpbi_receipt_ref).toBe('DPBI-2026-8841');

    // Verify immutable India-region WORM ICT audit log persisted
    const logsRes = await app.inject({
      method: 'GET',
      url: '/v2/governance/ict-logs',
      headers: headersFor(govToken, false),
    });
    expect(logsRes.statusCode).toBe(200);
    const logs = (logsRes.json() as { logs: Array<{ region_code: string; action: string }> }).logs;
    expect(logs[0]?.region_code).toBe('IN');
    expect(logs.some((l) => l.action === 'SECURITY_INCIDENT_OPENED')).toBe(true);
  });

  it('enforces bill pre-audit signed resolution before export and scoped Payer/TPA consent audit', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const billRevToken = await loginB2B(app, '+919848000008');
    const payerToken = await loginB2B(app, '+919848000012');
    const pool = getPool();

    const auditRes = await app.inject({
      method: 'POST',
      url: '/v2/audit/cases',
      headers: headersFor(billRevToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        facility_id: PILOT_IDS.FAC_HOSPITAL_1,
        encounter_id: randomUUID(),
        invoice_doc_id: randomUUID(),
      },
    });
    expect(auditRes.statusCode).toBe(201);
    const auditBody = auditRes.json() as {
      audit_case_id: string;
      flags: Array<{ flag_id: string }>;
    };

    // Export blocked while OPEN variance flag exists
    const blockedExport = await app.inject({
      method: 'POST',
      url: `/v2/audit/cases/${auditBody.audit_case_id}/export`,
      headers: headersFor(billRevToken, false),
    });
    expect(blockedExport.statusCode).toBe(422);

    // Sign resolution then export
    const resolveFlag = await app.inject({
      method: 'PATCH',
      url: `/v2/audit/cases/${auditBody.audit_case_id}/flags/${auditBody.flags[0]!.flag_id}`,
      headers: headersFor(billRevToken),
      payload: {
        resolution_status: 'RESOLVED_ADJUSTED',
        signed_reason: 'Hospital tariff corrected per negotiated rate card',
      },
    });
    expect(resolveFlag.statusCode).toBe(200);

    const okExport = await app.inject({
      method: 'POST',
      url: `/v2/audit/cases/${auditBody.audit_case_id}/export`,
      headers: headersFor(billRevToken, false),
    });
    expect(okExport.statusCode).toBe(200);

    // Payer claim case requires live CLAIM_REVIEW consent grant
    const claimId = randomUUID();
    await pool.query(
      `INSERT INTO payer_claim_cases (id, tenant_id, member_id, facility_id, audit_case_id, status)
       VALUES ($1, $2, $3, $4, $5, 'PENDING')`,
      [claimId, PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, PILOT_IDS.FAC_HOSPITAL_1, auditBody.audit_case_id],
    );

    await pool.query(
      `UPDATE consent_grants
          SET revoked_at = now()
        WHERE tenant_id = $1
          AND subject_member_id = $2
          AND grantee_actor_id = $3
          AND purpose = 'CLAIM_AUDIT'
          AND revoked_at IS NULL`,
      [PILOT_IDS.TENANT_ID, PILOT_IDS.MEMBER_SELF, PILOT_IDS.USER_PAYER],
    );

    const deniedPayer = await app.inject({
      method: 'POST',
      url: `/v2/payer/cases/${claimId}/decision`,
      headers: headersFor(payerToken),
      payload: { decision: 'APPROVE', notes: 'Attempting without consent' },
    });
    expect(deniedPayer.statusCode).toBe(403);

    const grant = await app.inject({
      method: 'POST',
      url: '/v2/consent/grants',
      headers: headersFor(patientToken),
      payload: {
        subject_member_id: PILOT_IDS.MEMBER_SELF,
        grantee_actor_id: PILOT_IDS.USER_PAYER,
        purpose: 'CLAIM_AUDIT',
        scopes: ['CLAIM_REVIEW'],
        expires_at: new Date(Date.now() + 3600_000).toISOString(),
        notice_version: 'v1',
      },
    });
    expect(grant.statusCode).toBe(201);
    const grantId = (grant.json() as { grant_id?: string; id?: string }).grant_id ?? (grant.json() as { id?: string }).id;

    const approvedPayer = await app.inject({
      method: 'POST',
      url: `/v2/payer/cases/${claimId}/decision`,
      headers: headersFor(payerToken),
      payload: { decision: 'APPROVE', notes: 'Tariff verified against pre-audit' },
    });
    expect(approvedPayer.statusCode).toBe(200);
    expect((approvedPayer.json() as { status: string }).status).toBe('APPROVED');

    if (grantId) {
      const rev = await app.inject({
        method: 'DELETE',
        url: `/v2/consent/grants/${grantId}`,
        headers: headersFor(patientToken, false),
      });
      expect(rev.statusCode).toBe(200);
    }
  });

  it('mints fresh non-cached LiveKit tokens on telemed and enforces explicit modal confirm on voice actions', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const idem = randomUUID();

    const tm1 = await app.inject({
      method: 'POST',
      url: '/v2/telemed/sessions',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': idem,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
        authorization: `Bearer ${patientToken}`,
      },
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_id: PILOT_IDS.USER_CLINICIAN_1,
        mode: 'INSTANT_VIDEO',
      },
    });
    expect(tm1.statusCode).toBe(201);
    const tm1Body = tm1.json() as { session_id: string; token: string };
    expect(tm1Body.token).toBeTruthy();

    // Replay returns same session_id but mints a fresh non-cached LiveKit token
    await new Promise((r) => setTimeout(r, 1100));
    const tm2 = await app.inject({
      method: 'POST',
      url: '/v2/telemed/sessions',
      headers: {
        'content-type': 'application/json',
        'idempotency-key': idem,
        'x-correlation-id': randomUUID(),
        'x-tenant-id': PILOT_IDS.TENANT_ID,
        authorization: `Bearer ${patientToken}`,
      },
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_id: PILOT_IDS.USER_CLINICIAN_1,
        mode: 'INSTANT_VIDEO',
      },
    });
    expect(tm2.statusCode).toBe(201);
    const tm2Body = tm2.json() as { session_id: string; token: string };
    expect(tm2Body.session_id).toBe(tm1Body.session_id);
    expect(tm2Body.token).not.toBe(tm1Body.token);

    // Voice action plan -> explicit modal confirmation
    const vp = await app.inject({
      method: 'POST',
      url: '/v2/voice/actions/plan',
      headers: headersFor(patientToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        locale: 'te',
        transcript_text: 'Book HbA1c lab test today',
      },
    });
    expect(vp.statusCode).toBe(201);
    const vpBody = vp.json() as {
      plan_id: string;
      proposed_action: string;
      proposed_amount_minor: number;
      proposed_recipient: string;
      expires_at: string;
    };
    expect(vpBody.proposed_action).toBe('BOOK_LAB');

    const vc = await app.inject({
      method: 'POST',
      url: '/v2/voice/actions/confirm',
      headers: headersFor(patientToken),
      payload: {
        plan_id: vpBody.plan_id,
        edited_transcript: 'Book HbA1c lab test today',
        confirmed_amount_minor: vpBody.proposed_amount_minor,
        confirmed_recipient: vpBody.proposed_recipient,
        confirmed_action: 'BOOK_LAB',
        expires_at: vpBody.expires_at,
      },
    });
    expect(vc.statusCode).toBe(200);
    expect((vc.json() as { status: string }).status).toBe('CONFIRMED');
  });
});
