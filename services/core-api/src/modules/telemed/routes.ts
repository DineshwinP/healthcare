import type { FastifyInstance } from 'fastify';
import { createHmac, randomUUID } from 'node:crypto';
import { CreateTelemedSessionSchema } from '@aarogyatwin/contracts';
import { withTenantTx } from '@aarogyatwin/db';
import { assertMemberAccessAndAudit, extractAuthClaims } from '../../middleware/auth.js';
import { parseMutatingHeaders, runWithIdempotency } from '../../middleware/idempotency.js';

function mintLiveKitJwt(room: string, identity: string, ttlSeconds = 300): string {
  const apiKey = process.env.LIVEKIT_API_KEY ?? 'devkey';
  const apiSecret = process.env.LIVEKIT_API_SECRET ?? 'secret';
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const now = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: apiKey,
      sub: identity,
      nbf: now,
      exp: now + ttlSeconds,
      video: { roomJoin: true, room },
    }),
  ).toString('base64url');
  const sig = createHmac('sha256', apiSecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

export function registerTelemedRoutes(app: FastifyInstance): void {
  app.post('/v2/telemed/sessions', async (req, reply) => {
    const claims = extractAuthClaims(req);
    const headers = parseMutatingHeaders(req);
    const body = CreateTelemedSessionSchema.parse(req.body);

    const out = await withTenantTx({ tenantId: claims.tenantId, actorId: claims.sub }, async (client) => {
      return runWithIdempotency(
        client,
        {
          tenantId: claims.tenantId,
          actorScope: claims.sub,
          operation: 'CREATE_TELEMED_SESSION',
          idempotencyKey: headers.idempotencyKey,
          requestBody: body,
        },
        async () => {
          await assertMemberAccessAndAudit(client, {
            claims,
            subjectMemberId: body.member_id,
            requiredScope: 'BOOK',
            resourceType: 'TELEMED_SESSION',
            resourceId: body.practitioner_id,
            action: 'CREATE',
            correlationId: headers.correlationId,
          });

          const sessionId = randomUUID();
          const roomId = `telemed-${sessionId.slice(0, 8)}`;
          await client.query(
            `INSERT INTO telemed_sessions (id, tenant_id, member_id, practitioner_id, mode, room_id, status, scheduled_at)
             VALUES ($1, $2, $3, $4, $5, $6, 'READY', COALESCE($7::timestamptz, now()))`,
            [sessionId, claims.tenantId, body.member_id, body.practitioner_id, body.mode, roomId, body.scheduled_at ?? null],
          );

          return {
            status: 201,
            body: {
              session_id: sessionId,
              room_id: roomId,
              mode: body.mode,
              expires_at: new Date(Date.now() + 300_000).toISOString(),
            },
          };
        },
      );
    });

    // Always mint ephemeral media access credentials outside idempotency_records (never cached!)
    const livekitUrl = process.env.LIVEKIT_URL ?? 'ws://localhost:7880';
    const roomId = String((out.body as { room_id: string }).room_id);
    const ephemeralCred = mintLiveKitJwt(roomId, claims.sub, 300);

    return reply.status(out.status).send({
      ...out.body,
      livekit_url: livekitUrl,
      token: ephemeralCred,
    });
  });
}
