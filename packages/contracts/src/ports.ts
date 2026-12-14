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

export type ClinicalFactKind =
  | 'MEDICATION'
  | 'LAB_OBSERVATION'
  | 'ALLERGY'
  | 'DIAGNOSIS_REPORTED'
  | 'PROCEDURE';

export type MealTimingRule = 'BEFORE_MEAL' | 'AFTER_MEAL' | 'WITH_MEAL' | 'ANYTIME';

export interface EdgeExtractionItem {
  pageNum: number;
  bbox: EdgeExtractionBoundingBox;
  verbatimText: string;
  factType?: ClinicalFactKind;
  candidateSalt?: string;
  brandName?: string;
  strength?: string;
  form?: string;
  doseValue?: string;
  doseUnit?: string;
  route?: string;
  frequency?: string;
  mealTiming?: MealTimingRule;
  scheduleTimes?: string[];
  durationDays?: number;
  totalUnits?: number;
  prescriberName?: string;
  facilityName?: string;
  normalizedValue?: string;
  ucumUnit?: string;
  confidence: number;
  nullReason?: string;
}

export type DoctorBriefSpecialty = 'cardiology' | 'general' | 'orthopedics' | 'emergency' | 'all';

export interface BriefVerifiedFactInput {
  factId: string;
  documentId: string | null;
  factType: ClinicalFactKind;
  evidenceKind: 'DOCUMENT_BOX' | 'SIGNED_RESOURCE' | 'STRUCTURED_FIELD';
  verbatimText: string;
  normalizedCode: string | null;
  normalizedValue: string | null;
  ucumUnit: string | null;
  reviewStatus: string;
  createdAt: string;
  metadata?: Record<string, unknown>;
}

export interface DuplicateSaltCollision {
  nfiSaltCode: string;
  genericName: string;
  items: Array<{
    sourceId: string;
    label: string;
    prescriberOrSource: string;
    documentId: string | null;
  }>;
}

export interface BiomarkerDeltaPoint {
  code: string;
  label: string;
  unit: string;
  latestValue: string;
  previousValue: string | null;
  deltaLabel: string;
  thresholdValue: number | null;
  thresholdLabel: string | null;
  isDrifting: boolean;
  series: Array<{ label: string; value: number; recordedAt: string; docId: string | null }>;
  docId: string | null;
}

export interface DoctorBriefSynthesisInput {
  memberName: string;
  dob: string;
  bloodGroup: string | null;
  careTimezone: string;
  specialty: DoctorBriefSpecialty;
  verifiedFacts: BriefVerifiedFactInput[];
  activeOrders: Array<{
    orderId: string;
    nfiSaltCode: string;
    brandName: string;
    strength: string;
    frequencyCode: string;
    mealTiming: string;
    scheduleTimes: string[];
  }>;
  allergies: string[];
  duplicateSaltAlerts: DuplicateSaltCollision[];
  biomarkerDeltas: BiomarkerDeltaPoint[];
  caregiverFlags: Array<{
    flagId: string;
    flagKind: string;
    summary: string;
    createdAt: string;
  }>;
  sharedDocuments: Array<{
    documentId: string;
    title: string | null;
    documentDate: string | null;
    sourceKind: string;
  }>;
}

export interface DoctorBriefSynthesisOutput {
  modelVersion: string;
  inferenceBackend: string;
  specialty: DoctorBriefSpecialty;
  synthesisSummary: string;
  criticalWarnings: string[];
  prioritizedMedications: Array<{
    salt: string;
    detail: string;
    riskTag: string | null;
    docRef: string;
  }>;
  clinicalQuestions: string[];
  disclaimer: string;
}

export type SupportedBriefLocale = 'en' | 'te' | 'hi' | 'ta' | 'mr' | 'kn' | 'bn' | 'gu' | 'ml';

export interface PatientBriefSynthesisInput {
  memberName: string;
  locale: SupportedBriefLocale;
  verifiedFacts: BriefVerifiedFactInput[];
  activeOrders: Array<{
    orderId: string;
    nfiSaltCode: string;
    brandName: string;
    strength: string;
    frequencyCode: string;
    mealTiming: string;
    scheduleTimes: string[];
  }>;
  pillboxToday: { taken: number; total: number; pendingBrands: string[] };
  duplicateSaltAlerts: DuplicateSaltCollision[];
  biomarkerDeltas: BiomarkerDeltaPoint[];
  caregiverFlagsCount: number;
}

export interface PatientBriefSynthesisOutput {
  modelVersion: string;
  inferenceBackend: string;
  locale: SupportedBriefLocale;
  plainSummary: string;
  medicationInstructions: Array<{
    title: string;
    instruction: string;
    docRef: string;
  }>;
  driftPrompts: string[];
  caregiverNotice: string | null;
  disclaimer: string;
}

export interface EdgeInferencePort {
  extractDocument(params: {
    documentId: string;
    mimeType: string;
    bytes: Uint8Array;
    rawText?: string;
    sourceTitle?: string;
  }): Promise<{
    modelVersion: string;
    backend?: string;
    rawExtractedText?: string;
    extractions: EdgeExtractionItem[];
  }>;
  synthesizeDoctorBrief?(input: DoctorBriefSynthesisInput): Promise<DoctorBriefSynthesisOutput>;
  synthesizePatientBrief?(input: PatientBriefSynthesisInput): Promise<PatientBriefSynthesisOutput>;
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
