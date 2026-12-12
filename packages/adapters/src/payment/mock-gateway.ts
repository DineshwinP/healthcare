import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { PaymentGatewayPort } from '@aarogyatwin/contracts';

export class MockGatewayAdapter implements PaymentGatewayPort {
  private readonly webhookSecret: string;
  public readonly initiatedRefunds: Array<{
    refundId: string;
    gatewayPaymentId: string;
    amountMinor: bigint;
    idempotencyKey: string;
    reason: string;
  }> = [];

  constructor(webhookSecret = 'mock_gateway_hmac_secret_2026') {
    this.webhookSecret = webhookSecret;
  }

  async createHostedIntent(params: {
    quoteId: string;
    amountMinor: bigint;
    currency: 'INR';
    idempotencyKey: string;
  }): Promise<{ intentId: string; checkoutUrl: string; upiIntentUri: string }> {
    const intentId = `pi_mock_${params.idempotencyKey.slice(0, 12)}`;
    const rupees = (Number(params.amountMinor) / 100).toFixed(2);
    return {
      intentId,
      checkoutUrl: `https://checkout.mock.aarogyatwin.in/pay/${intentId}`,
      upiIntentUri: `upi://pay?pa=aarogya@icici&pn=AarogyaTwin&am=${rupees}&cu=${params.currency}&tr=${intentId}`,
    };
  }

  signWebhookPayload(rawBody: string): string {
    return createHmac('sha256', this.webhookSecret).update(rawBody).digest('hex');
  }

  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean {
    const expected = this.signWebhookPayload(rawBody);
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(signatureHeader, 'utf8');
    if (a.length !== b.length) {
      return false;
    }
    return timingSafeEqual(a, b);
  }

  async initiateRefund(params: {
    gatewayPaymentId: string;
    amountMinor: bigint;
    idempotencyKey: string;
    reason: string;
  }): Promise<{ refundId: string; status: 'PENDING' | 'PROCESSED' }> {
    const existing = this.initiatedRefunds.find((r) => r.idempotencyKey === params.idempotencyKey);
    if (existing) {
      return { refundId: existing.refundId, status: 'PROCESSED' };
    }
    const refundId = `rfnd_mock_${randomUUID().slice(0, 12)}`;
    this.initiatedRefunds.push({
      refundId,
      gatewayPaymentId: params.gatewayPaymentId,
      amountMinor: params.amountMinor,
      idempotencyKey: params.idempotencyKey,
      reason: params.reason,
    });
    return { refundId, status: 'PROCESSED' };
  }
}
