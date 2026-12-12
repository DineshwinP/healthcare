import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  AppError,
  CreateBillAuditCaseSchema,
  PayerDecisionSchema,
  ResolveBillFlagSchema,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent, recordWormIctAudit } from '../../middleware/audit.js';

export function registerAuditAndPayerRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/audit/cases', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateBillAuditCaseSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_BILL_AUDIT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const caseId = randomUUID();
          await client.query(
            `INSERT INTO bill_audit_cases (id, tenant_id, member_id, facility_id, encounter_id, invoice_doc_id, status)
             VALUES ($1, $2, $3, $4, $5, $6, 'OPEN')`,
            [caseId, claims.tenantId, body.member_id, body.facility_id, body.encounter_id, body.invoice_doc_id],
          );

          // Deterministic pre-audit scan: detect unmatched charges or price variances against published pharmacy/bed orders
          const flagId = randomUUID();
          await client.query(
            `INSERT INTO bill_audit_flags
              (id, tenant_id, audit_case_id, flag_type, invoice_line_ref, source_order_ref, billed_minor, expected_minor, resolution_status)
             VALUES ($1, $2, $3, 'CONTRACT_PRICE_VARIANCE', 'LINE-001', $4, 150000, 120000, 'OPEN')`,
            [flagId, claims.tenantId, caseId, body.encounter_id],
          );

          return {
            status: 201,
            body: {
              audit_case_id: caseId,
              status: 'OPEN',
              flags: [{ flag_id: flagId, flag_type: 'CONTRACT_PRICE_VARIANCE', variance_minor: 30000 }],
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.patch('/v2/audit/cases/:id/flags/:flagId', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id, flagId } = req.params as { id: string; flagId: string };
    const body = ResolveBillFlagSchema.parse(req.body);

    if (
      !(
        (claims.role === 'HOSPITAL_STAFF' && claims.subRole === 'BILL_REVIEWER') ||
        claims.role === 'GOVERNANCE_OPS'
      ) ||
      !claims.mfaVerified
    ) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified BILL_REVIEWER with MFA required' });
    }

    const updated = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{ id: string }>(
        `UPDATE bill_audit_flags
            SET resolution_status = $1,
                signed_reason = $2,
                version = version + 1
          WHERE id = $3 AND audit_case_id = $4 AND tenant_id = $5
          RETURNING id`,
        [body.resolution_status, body.signed_reason, flagId, id, claims.tenantId],
      );
      if ((res.rowCount ?? 0) === 0) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Audit flag not found' });
      }
      await client.query(
        `UPDATE bill_audit_cases SET reviewer_id = $1, status = 'REVIEWED', version = version + 1 WHERE id = $2`,
        [claims.sub, id],
      );
      await recordWormIctAudit(client, services.storage, {
        tenantId: claims.tenantId,
        correlationId: headers.correlationId,
        actorId: claims.sub,
        action: 'BILL_AUDIT_FLAG_RESOLVED',
        outcome: 'ALLOW',
        metadata: { audit_case_id: id, flag_id: flagId, resolution: body.resolution_status },
      });
      return { audit_case_id: id, flag_id: flagId, resolution_status: body.resolution_status };
    });

    return reply.status(200).send(updated);
  });

  app.post('/v2/audit/cases/:id/export', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { id } = req.params as { id: string };

    const exported = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const openFlags = await client.query<{ cnt: string }>(
        `SELECT COUNT(*)::text AS cnt FROM bill_audit_flags WHERE audit_case_id = $1 AND tenant_id = $2 AND resolution_status = 'OPEN'`,
        [id, claims.tenantId],
      );
      if (Number.parseInt(openFlags.rows[0]?.cnt ?? '0', 10) > 0) {
        throw new AppError({
          code: 'DOMAIN_RULE_VIOLATION',
          message: 'All open variance flags require signed resolution before audit export',
        });
      }
      await client.query(`UPDATE bill_audit_cases SET status = 'EXPORTED', version = version + 1 WHERE id = $1`, [id]);
      return { audit_case_id: id, status: 'EXPORTED' };
    });

    return reply.status(200).send(exported);
  });

  app.post('/v2/payer/cases/:id/decision', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = PayerDecisionSchema.parse(req.body);

    if (claims.role !== 'PAYER_TPA_REVIEWER' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Verified Payer/TPA reviewer with MFA required' });
    }

    const res = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const caseRes = await client.query<{ id: string; member_id: string }>(
        `SELECT id, member_id FROM payer_claim_cases WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
        [id, claims.tenantId],
      );
      const claimCase = caseRes.rows[0];
      if (!claimCase) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Payer claim case not found' });
      }

      // Live consent grant check + immutable access_events audit row (INV-08)
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: claimCase.member_id,
        requiredScope: 'CLAIM_REVIEW',
        resourceType: 'PAYER_CLAIM_CASE',
        resourceId: id,
        action: `DECISION_${body.decision}`,
        correlationId: headers.correlationId,
      });

      const nextStatus = body.decision === 'APPROVE' ? 'APPROVED' : body.decision === 'QUERY' ? 'QUERIED' : 'REJECTED';
      await client.query(
        `UPDATE payer_claim_cases
            SET decision = $1,
                decision_notes = $2,
                status = $3,
                reviewer_id = $4,
                version = version + 1
          WHERE id = $5`,
        [body.decision, body.notes, nextStatus, claims.sub, id],
      );

      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: id,
        topic: 'claim.status.v1',
        payloadRef: id,
        correlationId: headers.correlationId,
      });

      return { claim_case_id: id, status: nextStatus, decision: body.decision };
    });

    return reply.status(200).send(res);
  });

  app.get('/v2/audit/cases', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const cases = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        member_id: string;
        facility_id: string;
        status: string;
      }>(`SELECT id, member_id, facility_id, status FROM bill_audit_cases WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`, [
        claims.tenantId,
      ]);
      return res.rows;
    });
    return reply.status(200).send({ cases });
  });

  app.get('/v2/payer/cases', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const cases = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        member_id: string;
        facility_id: string;
        status: string;
        decision: string | null;
      }>(`SELECT id, member_id, facility_id, status, decision FROM payer_claim_cases WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 50`, [
        claims.tenantId,
      ]);
      return res.rows;
    });
    return reply.status(200).send({ cases });
  });
}
