// INV-12 Typed External Adapter Ports — Zero vendor coupling in domain code.

export interface GeoCoordinates {
  lat: number;
  lon: number;
}

export interface RouteETAResult {
  distance_m: number;
  eta_s: number;
  source: string;
  as_of: string;
}

export interface MapsRoutingPort {
  geocode(landmark: string, locale: string): Promise<GeoCoordinates | null>;
  routeETA(origin: GeoCoordinates, dest: GeoCoordinates): Promise<RouteETAResult | null>;
}

export interface TelephonyBridgePort {
  triggerMaskedRing(params: {
    caseId: string;
    attemptId: string;
    targetRef: string;
  }): Promise<{ callSid: string }>;
  openMaskedBridge(params: {
    caseId: string;
    partyARef: string;
    partyBRef: string;
  }): Promise<{ bridgeId: string }>;
  terminateBridge(bridgeId: string): Promise<void>;
}

export interface EdgeExtractionBoundingBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
}

export interface EdgeExtractionItem {
  pageNum: number;
  bbox: EdgeExtractionBoundingBox;
  verbatimText: string;
  candidateSalt?: string;
  strength?: string;
  doseValue?: string;
  doseUnit?: string;
  route?: string;
  frequency?: string;
  confidence: number;
  nullReason?: string;
}

export interface EdgeInferencePort {
  extractDocument(params: {
    documentId: string;
    mimeType: string;
    bytes: Uint8Array;
  }): Promise<{
    modelVersion: string;
    extractions: EdgeExtractionItem[];
  }>;
}

export interface PaymentGatewayPort {
  createHostedIntent(params: {
    quoteId: string;
    amountMinor: bigint;
    currency: 'INR';
    idempotencyKey: string;
  }): Promise<{ intentId: string; checkoutUrl: string; upiIntentUri: string }>;
  verifyWebhookSignature(rawBody: string, signatureHeader: string): boolean;
  initiateRefund(params: {
    gatewayPaymentId: string;
    amountMinor: bigint;
    idempotencyKey: string;
    reason: string;
  }): Promise<{ refundId: string; status: 'PENDING' | 'PROCESSED' }>;
}

export interface PQCSignatureEnvelope {
  algorithm: string;
  keyVersion: string;
  signatureB64: string;
}

export interface PQCKeySignerPort {
  signTx(canonicalDigest: Uint8Array): Promise<{
    algorithm: 'ML-DSA-65';
    keyVersion: string;
    signatureB64: string;
  }>;
  verifyTx(canonicalDigest: Uint8Array, envelope: PQCSignatureEnvelope): Promise<boolean>;
  signArchive(canonicalDigest: Uint8Array): Promise<{
    algorithm: 'SLH-DSA-SHA2-128f';
    keyVersion: string;
    signatureB64: string;
  }>;
  verifyArchive(canonicalDigest: Uint8Array, envelope: PQCSignatureEnvelope): Promise<boolean>;
  wrapRecordDEK(plainDek: Uint8Array, contextAad: string): Promise<string>;
  unwrapRecordDEK(wrappedDek: string, contextAad: string): Promise<Uint8Array>;
}
