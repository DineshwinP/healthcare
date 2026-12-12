import type { FastifyInstance } from 'fastify';
import type { WebSocket } from 'ws';
import type { UserRole } from '@aarogyatwin/contracts';
import { checkLiveConsentGrant, verifyAccessToken } from '../middleware/auth.js';

interface WsSubscription {
  socket: WebSocket;
  tenantId: string;
  actorId: string;
  role: UserRole;
  subjectMemberId: string | null;
  grantId: string | null;
  channel: string;
  cursor: number;
}

export class WsHub {
  private readonly subs = new Set<WsSubscription>();
  private globalCursor = 1;

  registerRoutes(app: FastifyInstance): void {
    app.get('/v2/ws', { websocket: true }, async (socket, req) => {
      const query = req.query as {
        token?: string;
        channel?: string;
        subject_member_id?: string;
        last_cursor?: string;
      };

      if (!query.token || !query.channel) {
        socket.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED' }));
        socket.close(1008, 'Missing token or channel');
        return;
      }

      let claims;
      try {
        claims = verifyAccessToken(query.token);
      } catch {
        socket.send(JSON.stringify({ type: 'ERROR', code: 'UNAUTHORIZED' }));
        socket.close(1008, 'Invalid token');
        return;
      }

      if (query.subject_member_id) {
        const ok = await checkLiveConsentGrant({
          tenantId: claims.tenantId,
          actorId: claims.sub,
          role: claims.role,
          subjectMemberId: query.subject_member_id,
          requiredScope: 'VIEW',
        });
        if (!ok) {
          socket.send(JSON.stringify({ type: 'REVOKE_CLEAR', code: 'FORBIDDEN' }));
          socket.close(1008, 'Consent denied');
          return;
        }
      }

      const sub: WsSubscription = {
        socket,
        tenantId: claims.tenantId,
        actorId: claims.sub,
        role: claims.role,
        subjectMemberId: query.subject_member_id ?? null,
        grantId: null,
        channel: query.channel,
        cursor: Number.parseInt(query.last_cursor ?? '0', 10) || 0,
      };
      this.subs.add(sub);

      socket.send(
        JSON.stringify({
          type: 'CONNECTED',
          channel: sub.channel,
          current_cursor: this.globalCursor,
          requires_snapshot: sub.cursor > 0 && sub.cursor < this.globalCursor,
        }),
      );

      socket.on('close', () => {
        this.subs.delete(sub);
      });
    });
  }

  async publishChannelFrame(params: {
    channel: string;
    tenantId: string;
    subjectMemberId?: string;
    payloadRef: string;
    eventType: string;
  }): Promise<void> {
    this.globalCursor += 1;
    const seq = this.globalCursor;

    for (const sub of [...this.subs]) {
      if (sub.tenantId !== params.tenantId || sub.channel !== params.channel) {
        continue;
      }
      if (sub.subjectMemberId) {
        const stillAllowed = await checkLiveConsentGrant({
          tenantId: sub.tenantId,
          actorId: sub.actorId,
          role: sub.role,
          subjectMemberId: sub.subjectMemberId,
          requiredScope: 'VIEW',
        });
        if (!stillAllowed) {
          try {
            sub.socket.send(JSON.stringify({ type: 'REVOKE_CLEAR', cursor: seq }));
            sub.socket.close(1008, 'Consent revoked');
          } catch {
            // ignore closed socket
          }
          this.subs.delete(sub);
          continue;
        }
      }
      try {
        sub.socket.send(
          JSON.stringify({
            type: 'DELTA',
            event_type: params.eventType,
            channel: params.channel,
            cursor: seq,
            payload_ref: params.payloadRef,
          }),
        );
      } catch {
        this.subs.delete(sub);
      }
    }
  }

  revokeMemberStreams(tenantId: string, subjectMemberId: string): number {
    let closedCount = 0;
    for (const sub of [...this.subs]) {
      if (sub.tenantId === tenantId && sub.subjectMemberId === subjectMemberId) {
        try {
          sub.socket.send(JSON.stringify({ type: 'REVOKE_CLEAR', subject_member_id: subjectMemberId }));
          sub.socket.close(1008, 'Consent revoked');
        } catch {
          // ignore
        }
        this.subs.delete(sub);
        closedCount += 1;
      }
    }
    return closedCount;
  }

  closeAll(): void {
    for (const sub of [...this.subs]) {
      try {
        sub.socket.close(1001, 'Server shutdown');
      } catch {
        // ignore
      }
      this.subs.delete(sub);
    }
  }
}
