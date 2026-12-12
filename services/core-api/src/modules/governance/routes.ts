import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import {
  AppError,
  GovernanceKycDecisionSchema,
  IncidentReceiptSchema,
  OpenSecurityIncidentSchema,
} from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent, recordWormIctAudit } from '../../middleware/audit.js';

export function registerGovernanceRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/governance/kyc/:facilityId/decision', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { facilityId } = req.params as { facilityId: string };
    const body = GovernanceKycDecisionSchema.parse(req.body);

    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Governance Ops with TOTP MFA required' });
    }

    const res = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const upd = await client.query<{ id: string }>(
        `UPDATE provider_facilities SET kyc_status = $1, version = version + 1 WHERE id = $2 AND tenant_id = $3 RETURNING id`,
        [body.decision, facilityId, claims.tenantId],
      );
      if ((upd.rowCount ?? 0) === 0) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Facility not found' });
      }

      if (body.decision === 'SUSPENDED') {
        const suspendedListings = await client.query<{ id: string }>(
          `UPDATE provider_listings
              SET status = 'SUSPENDED', version = version + 1
            WHERE facility_id = $1 AND tenant_id = $2 AND status = 'PUBLISHED'
            RETURNING id`,
          [facilityId, claims.tenantId],
        );
        for (const row of suspendedListings.rows) {
          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: row.id,
            topic: 'provider.listing.suspended.v1',
            payloadRef: row.id,
            correlationId: headers.correlationId,
          });
        }
      }

      await recordWormIctAudit(client, services.storage, {
        tenantId: claims.tenantId,
        correlationId: headers.correlationId,
        actorId: claims.sub,
        action: `KYC_${body.decision}`,
        outcome: 'ALLOW',
        metadata: { facility_id: facilityId, evidence_ref: body.evidence_ref },
      });

      return { facility_id: facilityId, kyc_status: body.decision };
    });

    return reply.status(200).send(res);
  });

  /**
   * INV-10 / AC-09: Opens security incident with independent 6h CERT-In & 72h DPBI clocks + 180-day India WORM log.
   */
  app.post('/v2/governance/incidents', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = OpenSecurityIncidentSchema.parse(req.body);

    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Governance Ops with TOTP MFA required' });
    }

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'OPEN_SECURITY_INCIDENT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          const incidentId = randomUUID();
          const ins = await client.query<{
            id: string;
            detected_at: string;
            cert_in_due_at: string;
            dpbi_due_at: string;
            status: string;
          }>(
            `INSERT INTO security_incidents (id, tenant_id, severity, summary_code, detected_at, status)
             VALUES ($1, $2, $3, $4, COALESCE($5::timestamptz, now()), 'OPEN')
             RETURNING id, detected_at, cert_in_due_at, dpbi_due_at, status`,
            [incidentId, claims.tenantId, body.severity, body.summary_code, body.detected_at ?? null],
          );

          const row = ins.rows[0]!;
          const worm = await recordWormIctAudit(client, services.storage, {
            tenantId: claims.tenantId,
            correlationId: headers.correlationId,
            actorId: claims.sub,
            action: 'SECURITY_INCIDENT_OPENED',
            outcome: 'OPENED',
            metadata: { incident_id: incidentId, severity: body.severity, summary_code: body.summary_code },
          });

          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: incidentId,
            topic: 'security.incident.opened.v1',
            payloadRef: incidentId,
            correlationId: headers.correlationId,
          });

          return {
            status: 201,
            body: {
              incident_id: row.id,
              severity: body.severity,
              detected_at: row.detected_at,
              cert_in_due_at: row.cert_in_due_at,
              dpbi_due_at: row.dpbi_due_at,
              status: row.status,
              worm_object_key: worm.objectKey,
              worm_retain_until: worm.retainUntil.toISOString(),
            },
          };
        },
      );
    });

    return reply.status(out.status).send(out.body);
  });

  app.post('/v2/governance/incidents/:id/receipt', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };
    const body = IncidentReceiptSchema.parse(req.body);

    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Governance Ops with TOTP MFA required' });
    }

    const updated = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      let querySql = '';
      if (body.regulator === 'CERT_IN') {
        querySql = `UPDATE security_incidents SET cert_in_receipt_ref = $1, status = CASE WHEN status = 'OPEN' THEN 'CERT_IN_REPORTED' ELSE status END, version = version + 1 WHERE id = $2 AND tenant_id = $3 RETURNING id, cert_in_receipt_ref, dpbi_receipt_ref, data_principal_notice_sent_at, status`;
      } else if (body.regulator === 'DPBI') {
        querySql = `UPDATE security_incidents SET dpbi_receipt_ref = $1, status = 'DPBI_REPORTED', version = version + 1 WHERE id = $2 AND tenant_id = $3 RETURNING id, cert_in_receipt_ref, dpbi_receipt_ref, data_principal_notice_sent_at, status`;
      } else {
        querySql = `UPDATE security_incidents SET data_principal_notice_sent_at = now(), version = version + 1 WHERE id = $2 AND tenant_id = $3 RETURNING id, cert_in_receipt_ref, dpbi_receipt_ref, data_principal_notice_sent_at, status`;
      }

      const params = body.regulator === 'DATA_PRINCIPAL_NOTICE' ? [id, claims.tenantId] : [body.receipt_ref, id, claims.tenantId];
      const execSql =
        body.regulator === 'DATA_PRINCIPAL_NOTICE'
          ? `UPDATE security_incidents SET data_principal_notice_sent_at = now(), version = version + 1 WHERE id = $1 AND tenant_id = $2 RETURNING id, cert_in_receipt_ref, dpbi_receipt_ref, data_principal_notice_sent_at, status`
          : querySql;

      const res = await client.query<{
        id: string;
        cert_in_receipt_ref: string | null;
        dpbi_receipt_ref: string | null;
        data_principal_notice_sent_at: string | null;
        status: string;
      }>(execSql, params);

      const row = res.rows[0];
      if (!row) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Security incident not found' });
      }

      await recordWormIctAudit(client, services.storage, {
        tenantId: claims.tenantId,
        correlationId: headers.correlationId,
        actorId: claims.sub,
        action: `INCIDENT_RECEIPT_${body.regulator}`,
        outcome: 'REPORTED',
        metadata: { incident_id: id, regulator: body.regulator },
      });

      return row;
    });

    return reply.status(200).send(updated);
  });

  app.get('/v2/governance/ict-logs', async (req, reply) => {
    const claims = extractAuthClaims(req);
    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Governance Ops with TOTP MFA required' });
    }

    const logs = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        region_code: string;
        action: string;
        outcome: string;
        worm_object_key: string;
        retain_until: string;
        created_at: string;
      }>(
        `SELECT id, region_code, action, outcome, worm_object_key, retain_until, created_at
           FROM ict_audit_logs
          WHERE tenant_id = $1
          ORDER BY created_at DESC
          LIMIT 50`,
        [claims.tenantId],
      );
      return res.rows;
    });

    return reply.status(200).send({ logs });
  });

  app.get('/v2/governance/incidents', async (req, reply) => {
    const claims = extractAuthClaims(req);
    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Governance Ops with TOTP MFA required' });
    }
    const incidents = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        severity: string;
        summary_code: string;
        detected_at: string;
        cert_in_due_at: string;
        cert_in_receipt_ref: string | null;
        dpbi_due_at: string;
        dpbi_receipt_ref: string | null;
        status: string;
      }>(
        `SELECT id, severity, summary_code, detected_at, cert_in_due_at, cert_in_receipt_ref, dpbi_due_at, dpbi_receipt_ref, status
           FROM security_incidents WHERE tenant_id = $1 ORDER BY detected_at DESC LIMIT 50`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ incidents });
  });

  app.get('/v2/governance/facilities', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const facilities = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        facility_type: string;
        name: string;
        kyc_status: string;
        license_number: string;
        license_expires_at: string;
      }>(
        `SELECT id, facility_type, name, kyc_status, license_number, license_expires_at
           FROM provider_facilities WHERE tenant_id = $1 ORDER BY name ASC`,
        [claims.tenantId],
      );
      return res.rows;
    });
    return reply.status(200).send({ facilities });
  });
}
