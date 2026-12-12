import { CORE_API_URL, EMERGENCY_API_URL } from './api-client';

export interface WsFrame {
  type: 'CONNECTED' | 'DELTA' | 'REVOKE_CLEAR' | 'ERROR';
  channel?: string;
  event_type?: string;
  cursor?: number;
  current_cursor?: number;
  requires_snapshot?: boolean;
  payload_ref?: string;
  subject_member_id?: string;
  code?: string;
}

export interface ReconnectingWsOptions {
  target: 'core' | 'emergency';
  channel: string;
  token?: string | null;
  subjectMemberId?: string | null;
  initialCursor?: number;
  onFrame: (frame: WsFrame) => void;
  onSnapshotRequired: (reason: 'RECONNECT_GAP' | 'SEQ_GAP') => void;
  onRevokeClear: () => void;
  onStatusChange?: (status: 'CONNECTING' | 'OPEN' | 'CLOSED' | 'REVOKED') => void;
}

function toWsBase(httpBase: string): string {
  if (httpBase.startsWith('https://')) {
    return `wss://${httpBase.slice('https://'.length)}`;
  }
  if (httpBase.startsWith('http://')) {
    return `ws://${httpBase.slice('http://'.length)}`;
  }
  return httpBase;
}

export class ReconnectingWsClient {
  private readonly options: ReconnectingWsOptions;
  private socket: WebSocket | null = null;
  private lastCursor: number;
  private closedManually = false;
  private revoked = false;
  private attempt = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: ReconnectingWsOptions) {
    this.options = options;
    this.lastCursor = options.initialCursor ?? 0;
  }

  getCursor(): number {
    return this.lastCursor;
  }

  connect(): void {
    if (typeof window === 'undefined' || this.closedManually || this.revoked) {
      return;
    }

    const base = toWsBase(this.options.target === 'core' ? CORE_API_URL : EMERGENCY_API_URL);
    const params = new URLSearchParams({
      channel: this.options.channel,
      last_cursor: String(this.lastCursor),
    });
    if (this.options.token) {
      params.set('token', this.options.token);
    }
    if (this.options.subjectMemberId) {
      params.set('subject_member_id', this.options.subjectMemberId);
    }

    this.options.onStatusChange?.('CONNECTING');
    const ws = new WebSocket(`${base}/v2/ws?${params.toString()}`);
    this.socket = ws;

    ws.onopen = () => {
      this.attempt = 0;
      this.options.onStatusChange?.('OPEN');
    };

    ws.onmessage = (event) => {
      let frame: WsFrame;
      try {
        frame = JSON.parse(String(event.data)) as WsFrame;
      } catch {
        return;
      }

      if (frame.type === 'REVOKE_CLEAR') {
        this.revoked = true;
        this.options.onStatusChange?.('REVOKED');
        this.options.onRevokeClear();
        this.disconnect();
        return;
      }

      if (frame.type === 'CONNECTED') {
        const serverCursor = frame.current_cursor ?? 0;
        if (frame.requires_snapshot || (this.lastCursor > 0 && serverCursor > this.lastCursor)) {
          this.options.onSnapshotRequired('RECONNECT_GAP');
        }
        if (serverCursor > this.lastCursor) {
          this.lastCursor = serverCursor;
        }
        this.options.onFrame(frame);
        return;
      }

      if (frame.type === 'DELTA') {
        const cursor = frame.cursor ?? 0;
        if (cursor <= this.lastCursor) {
          // Discard stale or duplicate event frames
          return;
        }
        if (this.lastCursor > 0 && cursor > this.lastCursor + 1) {
          this.lastCursor = cursor;
          this.options.onSnapshotRequired('SEQ_GAP');
          return;
        }
        this.lastCursor = cursor;
        this.options.onFrame(frame);
      }
    };

    ws.onclose = () => {
      this.socket = null;
      if (this.revoked || this.closedManually) {
        return;
      }
      this.options.onStatusChange?.('CLOSED');
      const delayMs = Math.min(10_000, 1000 * 2 ** this.attempt);
      this.attempt += 1;
      this.reconnectTimer = setTimeout(() => {
        this.connect();
      }, delayMs);
    };
  }

  disconnect(): void {
    this.closedManually = true;
    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      try {
        this.socket.close();
      } catch {
        // ignore close failure
      }
      this.socket = null;
    }
  }
}
