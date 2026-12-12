import { randomUUID } from 'node:crypto';
import type { TelephonyBridgePort } from '@aarogyatwin/contracts';

export interface RecordedBridgeAction {
  kind: 'RING' | 'BRIDGE_OPEN' | 'BRIDGE_TERMINATE';
  caseId?: string;
  attemptId?: string;
  callSid?: string;
  bridgeId?: string;
  occurredAt: string;
}

export class MockTelephonyAdapter implements TelephonyBridgePort {
  public readonly activeBridges = new Set<string>();
  public readonly history: RecordedBridgeAction[] = [];
  public readonly providerName: string;

  constructor(providerName = 'mock_exotel') {
    this.providerName = providerName;
  }

  async triggerMaskedRing(params: {
    caseId: string;
    attemptId: string;
    targetRef: string;
  }): Promise<{ callSid: string }> {
    const callSid = `${this.providerName}_ring_${randomUUID()}`;
    this.history.push({
      kind: 'RING',
      caseId: params.caseId,
      attemptId: params.attemptId,
      callSid,
      occurredAt: new Date().toISOString(),
    });
    return { callSid };
  }

  async openMaskedBridge(params: {
    caseId: string;
    partyARef: string;
    partyBRef: string;
  }): Promise<{ bridgeId: string }> {
    const bridgeId = `${this.providerName}_br_${randomUUID()}`;
    this.activeBridges.add(bridgeId);
    this.history.push({
      kind: 'BRIDGE_OPEN',
      caseId: params.caseId,
      bridgeId,
      occurredAt: new Date().toISOString(),
    });
    return { bridgeId };
  }

  async terminateBridge(bridgeId: string): Promise<void> {
    this.activeBridges.delete(bridgeId);
    this.history.push({
      kind: 'BRIDGE_TERMINATE',
      bridgeId,
      occurredAt: new Date().toISOString(),
    });
  }
}
