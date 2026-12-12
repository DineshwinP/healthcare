import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  AppError,
  CreateConsentGrantSchema,
  EmergencyCardUpsertSchema,
  NomineeActivateSchema,
} from '@aarogyatwin/contracts';
import { withSystemTx, withTenantTx } from '@aarogyatwin/db';
import type { CoreApiServices } from '../../context.js';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';
import { appendOutboxEvent, recordWormIctAudit } from '../../middleware/audit.js';

export function registerConsentRoutes(app: FastifyInstance, services: CoreApiServices): void {
  app.post('/v2/consent/grants', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateConsentGrantSchema.parse(req.body);

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant scope mismatch' });
    }

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_CONSENT_GRANT',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          // Verify caller owns the subject member's family
          const famCheck = await client.query<{ id: string }>(
            `SELECT fm.id
               FROM family_members fm
               JOIN families f ON f.id = fm.family_id
              WHERE fm.id = $1 AND fm.tenant_id = $2 AND (f.primary_user_id = $3 OR fm.user_id = $3)`,
            [body.subject_member_id, claims.tenantId, claims.sub],
          );
          if ((famCheck.rowCount ?? 0) === 0) {
            throw new AppError({ code: 'FORBIDDEN', message: 'Only patient or primary family owner can grant consent' });
          }

          const grantId = randomUUID();
          const canonicalObj = JSON.stringify({
            grant_id: grantId,
            subject_member_id: body.subject_member_id,
            grantee_actor_id: body.grantee_actor_id ?? null,
            purpose: body.purpose,
            scopes: body.scopes,
            expires_at: body.expires_at,
            notice_version: body.notice_version,
            is_dormant_nominee: body.is_dormant_nominee,
          });
          const digest = createHash('sha256').update(canonicalObj).digest();
          const digestHex = digest.toString('hex');

          // INV-11: Use SLH-DSA for long-horizon DPDP §14 nominee archival consent; ML-DSA-65 for active grants
          const envelope = body.is_dormant_nominee
            ? await services.pqc.signArchive(new Uint8Array(digest))
            : await services.pqc.signTx(new Uint8Array(digest));

          const sigId = randomUUID();
          await client.query(
            `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              sigId,
              claims.tenantId,
              body.is_dormant_nominee ? 'DPDP_NOMINEE_GRANT' : 'CONSENT_GRANT',
              grantId,
              envelope.algorithm,
              envelope.keyVersion,
              digestHex,
              envelope.signatureB64,
            ],
          );

          const nomineeStatus = body.is_dormant_nominee ? 'DORMANT' : 'NONE';
          await client.query(
            `INSERT INTO consent_grants
              (id, tenant_id, subject_member_id, grantee_actor_id, grantee_role_id, case_id, encounter_id,
               purpose, scopes, starts_at, expires_at, nominee_status, notice_version, sig_algorithm, signature_ref)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()), $11::timestamptz, $12, $13, $14, $15)`,
            [
              grantId,
              claims.tenantId,
              body.subject_member_id,
              body.grantee_actor_id ?? null,
              body.grantee_role_id ?? null,
              body.case_id ?? null,
              body.encounter_id ?? null,
              body.purpose,
              body.scopes,
              body.starts_at ?? null,
              body.expires_at,
              nomineeStatus,
              body.notice_version,
              envelope.algorithm,
              sigId,
            ],
          );

          await appendOutboxEvent(client, {
            tenantId: claims.tenantId,
            aggregateId: grantId,
            topic: 'consent.granted.v1',
            payloadRef: grantId,
            correlationId: headers.correlationId,
          });

          return {
            status: 201,
            body: {
              grant_id: grantId,
              grant_version: 1,
              nominee_status: nomineeStatus,
              algorithm_id: envelope.algorithm,
              key_version: envelope.keyVersion,
              signature_ref: sigId,
            },
          };
        },
      );
    });

    return reply.status(result.status).send(result.body);
  });

  app.delete('/v2/consent/grants/:id', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { id } = req.params as { id: string };

    if (claims.tenantId !== headers.tenantId) {
      throw new AppError({ code: 'FORBIDDEN', message: 'Tenant scope mismatch' });
    }

    const revoked = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const check = await client.query<{ id: string; subject_member_id: string }>(
        `SELECT cg.id, cg.subject_member_id
           FROM consent_grants cg
           JOIN family_members fm ON fm.id = cg.subject_member_id
           JOIN families f ON f.id = fm.family_id
          WHERE cg.id = $1 AND cg.tenant_id = $2
            AND (f.primary_user_id = $3 OR fm.user_id = $3 OR cg.grantee_actor_id = $3)`,
        [id, claims.tenantId, claims.sub],
      );
      const row = check.rows[0];
      if (!row) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Grant not found or unauthorized' });
      }

      const upd = await client.query<{ grant_version: number; revoked_at: string }>(
        `UPDATE consent_grants
            SET revoked_at = COALESCE(revoked_at, now()),
                grant_version = grant_version + 1,
                version = version + 1
          WHERE id = $1 AND tenant_id = $2
          RETURNING grant_version, revoked_at`,
        [id, claims.tenantId],
      );

      await appendOutboxEvent(client, {
        tenantId: claims.tenantId,
        aggregateId: id,
        topic: 'consent.revoked.v1',
        sequence: upd.rows[0]?.grant_version ?? 2,
        payloadRef: id,
        correlationId: headers.correlationId,
      });

      return {
        grant_id: id,
        subject_member_id: row.subject_member_id,
        grant_version: upd.rows[0]?.grant_version,
        revoked_at: upd.rows[0]?.revoked_at,
      };
    });

    // INV-08: Immediately clear active WebSocket subscriptions for the subject member
    services.wsHub.revokeMemberStreams(claims.tenantId, revoked.subject_member_id);

    return reply.status(200).send(revoked);
  });

  app.post('/v1/consent/nominee-activate', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = NomineeActivateSchema.parse(req.body);

    const resp = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const upd = await client.query<{ id: string; nominee_status: string }>(
        `UPDATE consent_grants
            SET nominee_status = 'PENDING_REVIEW',
                version = version + 1
          WHERE id = $1
            AND tenant_id = $2
            AND subject_member_id = $3
            AND grantee_actor_id = $4
            AND nominee_status = 'DORMANT'
            AND revoked_at IS NULL
          RETURNING id, nominee_status`,
        [body.grant_id, claims.tenantId, body.subject_member_id, claims.sub],
      );

      const row = upd.rows[0];
      if (!row) {
        throw new AppError({
          code: 'FORBIDDEN',
          message: 'Nominee grant not found in DORMANT state for this actor',
        });
      }

      await recordWormIctAudit(client, services.storage, {
        tenantId: claims.tenantId,
        correlationId: headers.correlationId,
        actorId: claims.sub,
        action: 'DPDP_NOMINEE_ACTIVATION_REQUEST',
        outcome: 'OPENED',
        metadata: { grant_id: body.grant_id, evidence_ref: body.evidence_ref },
      });

      return {
        grant_id: row.id,
        nominee_status: row.nominee_status,
        requires_two_person_ops_review: true,
      };
    });

    return reply.status(202).send(resp);
  });

  app.post('/v2/governance/nominees/:grantId/approve', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const { grantId } = req.params as { grantId: string };

    if (claims.role !== 'GOVERNANCE_OPS' || !claims.mfaVerified) {
      throw new AppError({
        code: 'FORBIDDEN',
        message: 'Governance Ops with verified TOTP MFA required',
      });
    }

    const result = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        nominee_status: string;
        nominee_approver_1_id: string | null;
        nominee_approver_2_id: string | null;
      }>(
        `SELECT id, nominee_status, nominee_approver_1_id, nominee_approver_2_id
           FROM consent_grants
          WHERE id = $1 AND tenant_id = $2
          FOR UPDATE`,
        [grantId, claims.tenantId],
      );

      const row = res.rows[0];
      if (!row) {
        throw new AppError({ code: 'NOT_FOUND', message: 'Nominee grant not found' });
      }
      if (row.nominee_status !== 'PENDING_REVIEW') {
        throw new AppError({
          code: 'DOMAIN_RULE_VIOLATION',
          message: `Grant is in ${row.nominee_status} status, expected PENDING_REVIEW`,
        });
      }

      if (!row.nominee_approver_1_id) {
        await client.query(
          `UPDATE consent_grants SET nominee_approver_1_id = $1, version = version + 1 WHERE id = $2`,
          [claims.sub, grantId],
        );
        return {
          grant_id: grantId,
          nominee_status: 'PENDING_REVIEW',
          approvals_recorded: 1,
          approvals_required: 2,
        };
      }

      if (row.nominee_approver_1_id === claims.sub) {
        throw new AppError({
          code: 'TWO_PERSON_APPROVAL_REQUIRED',
          message: 'Second approval must come from a distinct Governance operator',
        });
      }

      // 2nd distinct Governance operator: activate with SLH-DSA receipt!
      const activationDigest = createHash('sha256')
        .update(`ACTIVATE:${grantId}:${row.nominee_approver_1_id}:${claims.sub}`)
        .digest();
      const archiveSig = await services.pqc.signArchive(new Uint8Array(activationDigest));
      const sigId = randomUUID();

      await client.query(
        `INSERT INTO pqc_signatures (id, tenant_id, payload_kind, resource_id, algorithm_id, key_version, digest_sha256, signature_b64)
         VALUES ($1, $2, 'DPDP_NOMINEE_ACTIVATION', $3, $4, $5, $6, $7)`,
        [
          sigId,
          claims.tenantId,
          grantId,
          archiveSig.algorithm,
          archiveSig.keyVersion,
          activationDigest.toString('hex'),
          archiveSig.signatureB64,
        ],
      );

      await client.query(
        `UPDATE consent_grants
            SET nominee_approver_2_id = $1,
                nominee_status = 'ACTIVE',
                sig_algorithm = $2,
                signature_ref = $3,
                version = version + 1
          WHERE id = $4`,
        [claims.sub, archiveSig.algorithm, sigId, grantId],
      );

      await recordWormIctAudit(client, services.storage, {
        tenantId: claims.tenantId,
        correlationId: headers.correlationId,
        actorId: claims.sub,
        action: 'DPDP_NOMINEE_ACTIVATED',
        outcome: 'ALLOW',
        metadata: { grant_id: grantId, approver_1: row.nominee_approver_1_id, approver_2: claims.sub },
      });

      return {
        grant_id: grantId,
        nominee_status: 'ACTIVE',
        approvals_recorded: 2,
        approvals_required: 2,
        algorithm_id: archiveSig.algorithm,
        key_version: archiveSig.keyVersion,
        signature_ref: sigId,
      };
    });

    return reply.status(200).send(result);
  });

  app.post('/v2/public/card', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = EmergencyCardUpsertSchema.parse(req.body);

    const card = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: body.member_id,
        requiredScope: 'EMERGENCY_SHARE',
        resourceType: 'EMERGENCY_QR_CARD',
        resourceId: body.member_id,
        action: 'UPSERT',
        correlationId: headers.correlationId,
      });

      const rotatingToken = randomBytes(24).toString('base64url');
      const tokenHash = createHash('sha256').update(rotatingToken).digest('hex');

      const res = await client.query<{ id: string; last_verified_at: string }>(
        `INSERT INTO emergency_qr_cards
          (tenant_id, member_id, rotating_token_hash, blood_group, severe_allergies, high_alert_meds, implants, ice_contacts, last_verified_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, now())
         ON CONFLICT (member_id) DO UPDATE SET
           rotating_token_hash = EXCLUDED.rotating_token_hash,
           blood_group = EXCLUDED.blood_group,
           severe_allergies = EXCLUDED.severe_allergies,
           high_alert_meds = EXCLUDED.high_alert_meds,
           implants = EXCLUDED.implants,
           ice_contacts = EXCLUDED.ice_contacts,
           revoked_at = NULL,
           last_verified_at = now(),
           version = emergency_qr_cards.version + 1
         RETURNING id, last_verified_at`,
        [
          claims.tenantId,
          body.member_id,
          tokenHash,
          body.blood_group,
          body.severe_allergies,
          body.high_alert_meds,
          body.implants,
          JSON.stringify(body.ice_contacts),
        ],
      );

      return {
        card_id: res.rows[0]?.id,
        rotating_token: rotatingToken,
        last_verified_at: res.rows[0]?.last_verified_at,
      };
    });

    return reply.status(200).send(card);
  });

  // Public zero-login Emergency QR Card lookup (returns ONLY patient-selected emergency fields + ICE)
  app.get('/v2/public/card/:rotatingToken', async (req, reply) => {
    const { rotatingToken } = req.params as { rotatingToken: string };
    const tokenHash = createHash('sha256').update(rotatingToken).digest('hex');

    const card = await withSystemTx(async (client) => {
      const res = await client.query<{
        blood_group: string | null;
        severe_allergies: string[];
        high_alert_meds: string[];
        implants: string[];
        ice_contacts: unknown[];
        last_verified_at: string;
      }>(
        `SELECT blood_group, severe_allergies, high_alert_meds, implants, ice_contacts, last_verified_at
           FROM emergency_qr_cards
          WHERE rotating_token_hash = $1 AND revoked_at IS NULL`,
        [tokenHash],
      );
      return res.rows[0] ?? null;
    });

    if (!card) {
      throw new AppError({ code: 'NOT_FOUND', message: 'Emergency QR card not found or revoked' });
    }

    return reply.status(200).send(card);
  });

  app.get('/v2/family/members/:memberId/summary', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { memberId } = req.params as { memberId: string };
    const corrRaw = req.headers['x-correlation-id'];
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const correlationId = typeof corrRaw === 'string' && uuidRe.test(corrRaw) ? corrRaw : randomUUID();

    const summary = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const access = await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: memberId,
        requiredScope: 'VIEW',
        resourceType: 'TWIN_SUMMARY',
        resourceId: memberId,
        action: 'READ',
        correlationId,
      });

      const memberRes = await client.query<{
        id: string;
        full_name: string;
        care_timezone: string;
        is_minor: boolean;
        tracking_disabled: boolean;
      }>(
        `SELECT id, full_name, care_timezone, is_minor, tracking_disabled
           FROM family_members
          WHERE id = $1 AND tenant_id = $2`,
        [memberId, claims.tenantId],
      );
      return { member: memberRes.rows[0], grant_id: access.grantId };
    });

    return reply.status(200).send(summary);
  });

  app.get('/v2/family/members/:memberId/attachment-resolver', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const { memberId } = req.params as { memberId: string };
    const corrRaw = req.headers['x-correlation-id'];
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const correlationId = typeof corrRaw === 'string' && uuidRe.test(corrRaw) ? corrRaw : randomUUID();

    const resolved = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const access = await assertMemberAccessAndAudit(client, {
        claims,
        subjectMemberId: memberId,
        requiredScope: 'VIEW',
        resourceType: 'ATTACHMENT_RESOLVER',
        resourceId: memberId,
        action: 'RESOLVE',
        correlationId,
      });
      return {
        member_id: memberId,
        grant_id: access.grantId,
        resolver_ttl_s: 30,
        issued_at: new Date().toISOString(),
      };
    });

    return reply.status(200).send(resolved);
  });

  app.get('/v2/consent/grants', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const grants = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      const res = await client.query<{
        id: string;
        subject_member_id: string;
        grantee_actor_id: string | null;
        purpose: string;
        scopes: string[];
        expires_at: string;
        revoked_at: string | null;
        nominee_status: string;
        sig_algorithm: string;
      }>(
        `SELECT cg.id, cg.subject_member_id, cg.grantee_actor_id, cg.purpose, cg.scopes,
                cg.expires_at, cg.revoked_at, cg.nominee_status, cg.sig_algorithm
           FROM consent_grants cg
           JOIN family_members fm ON fm.id = cg.subject_member_id
           JOIN families f ON f.id = fm.family_id
          WHERE cg.tenant_id = $1
            AND (f.primary_user_id = $2 OR fm.user_id = $2 OR cg.grantee_actor_id = $2 OR $3 = 'GOVERNANCE_OPS')
          ORDER BY cg.created_at DESC
          LIMIT 100`,
        [claims.tenantId, claims.sub, claims.role],
      );
      return res.rows;
    });
    return reply.status(200).send({ grants });
  });
}
