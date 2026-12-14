import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import {
  calculateRefillRunway,
  type BiomarkerDeltaPoint,
  type BriefVerifiedFactInput,
  type ClinicalFactKind,
  type DoctorBriefSpecialty,
  type DoctorBriefSynthesisInput,
  type DuplicateSaltCollision,
  type EdgeExtractionItem,
  type PatientBriefSynthesisInput,
  type RefillRunwayResult,
  type SupportedBriefLocale,
} from '@aarogyatwin/contracts';
import type { AuthClaims } from '../../middleware/auth.js';
import { assertMemberAccessAndAudit } from '../../middleware/auth.js';

export function hasAmbiguousDecimal(item: EdgeExtractionItem): boolean {
  const candidates = [item.doseValue, item.strength, item.verbatimText].filter(Boolean) as string[];
  for (const text of candidates) {
    // Detect trailing/leading bare dots like ".5", "5.", spaced decimals "5 . 0", or comma decimals "2,5"
    if (/(^|\s)\.\d|\d\.(\s|$)|\d\s+\.\s*\d|\d,\d/.test(text)) {
      return true;
    }
  }
  return false;
}

export async function evaluateSafetyGate(
  client: PoolClient,
  item: EdgeExtractionItem,
): Promise<{ reviewStatus: 'AUTO_VERIFIED' | 'AMBER_REVIEW'; nullReason: string | null }> {
  if (item.nullReason) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: item.nullReason };
  }
  if (item.confidence < 0.85) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'LOW_CONFIDENCE' };
  }
  if (hasAmbiguousDecimal(item)) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'AMBIGUOUS_DECIMAL' };
  }

  const factType: ClinicalFactKind = item.factType ?? 'MEDICATION';
  if (factType !== 'MEDICATION') {
    if (factType === 'LAB_OBSERVATION' && !item.normalizedValue && !item.doseValue) {
      return { reviewStatus: 'AMBER_REVIEW', nullReason: 'MISSING_LAB_VALUE' };
    }
    return { reviewStatus: 'AUTO_VERIFIED', nullReason: null };
  }

  if (!item.strength || !item.doseValue || !item.doseUnit) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'MISSING_DOSE_STRENGTH' };
  }
  if (!item.candidateSalt) {
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'UNMAPPED_NFI_SALT' };
  }

  const saltRes = await client.query<{ salt_code: string }>(
    `SELECT salt_code FROM nfi_salts_catalog WHERE salt_code = $1 AND is_active = true`,
    [item.candidateSalt],
  );
  if ((saltRes.rowCount ?? 0) === 0) {
    // INV-07 / AC-04: Unmapped NFI-2026 salt MUST enter AMBER_REVIEW even at 0.99 confidence
    return { reviewStatus: 'AMBER_REVIEW', nullReason: 'UNMAPPED_NFI_SALT' };
  }

  return { reviewStatus: 'AUTO_VERIFIED', nullReason: null };
}

function getTimezoneOffsetMinutes(timeZone: string, date: Date): number {
  if (timeZone === 'Asia/Kolkata' || timeZone === 'Asia/Calcutta') return 330;
  try {
    const tzName = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
    })
      .formatToParts(date)
      .find((p) => p.type === 'timeZoneName')?.value;
    const m = tzName?.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (!m) return 330;
    const sign = m[1] === '-' ? -1 : 1;
    const hours = Number.parseInt(m[2] ?? '0', 10);
    const mins = Number.parseInt(m[3] ?? '0', 10);
    return sign * (hours * 60 + mins);
  } catch {
    return 330;
  }
}

function computeUtcForLocalTimeToday(hhmm: string, timeZone: string, dayOffset = 0): Date {
  const [hRaw, mRaw] = hhmm.split(':');
  const h = Number.parseInt(hRaw ?? '8', 10);
  const m = Number.parseInt(mRaw ?? '0', 10);
  const now = new Date();
  const offsetMin = getTimezoneOffsetMinutes(timeZone, now);
  const localWallNow = new Date(now.getTime() + offsetMin * 60_000);
  const utcMs =
    Date.UTC(
      localWallNow.getUTCFullYear(),
      localWallNow.getUTCMonth(),
      localWallNow.getUTCDate() + dayOffset,
      h,
      m,
      0,
      0,
    ) -
    offsetMin * 60_000;
  return new Date(utcMs);
}

/**
 * Generates active daily dose_occurrences and seeds opening refill_stock_ledger
 * whenever a prescription fact is verified/confirmed into an active medication_order.
 */
export async function materializePillboxAndLedgerForOrder(
  client: PoolClient,
  params: {
    tenantId: string;
    memberId: string;
    medicationOrderId: string;
    scheduleTimes: string[];
    scheduleTimezone: string;
    doseValue: number;
    durationDays?: number;
    openingUnits?: number;
  },
): Promise<{ occurrencesCreated: number; openingUnitsRecorded: number | null }> {
  let created = 0;
  const nowMs = Date.now();
  const cleanTimes = params.scheduleTimes.length > 0 ? params.scheduleTimes : ['08:00'];

  for (const dayOffset of [0, 1]) {
    for (const hhmm of cleanTimes) {
      const scheduledAt = computeUtcForLocalTimeToday(hhmm, params.scheduleTimezone, dayOffset);
      const graceAt = new Date(scheduledAt.getTime() + 60 * 60_000);
      const initialStatus = dayOffset === 0 && scheduledAt.getTime() <= nowMs ? 'DUE' : 'SCHEDULED';

      const ins = await client.query<{ id: string }>(
        `INSERT INTO dose_occurrences
          (id, tenant_id, medication_order_id, member_id, scheduled_at, effective_grace_at, status)
         VALUES ($1, $2, $3, $4, $5::timestamptz, $6::timestamptz, $7)
         ON CONFLICT (medication_order_id, scheduled_at) DO NOTHING
         RETURNING id`,
        [
          randomUUID(),
          params.tenantId,
          params.medicationOrderId,
          params.memberId,
          scheduledAt.toISOString(),
          graceAt.toISOString(),
          initialStatus,
        ],
      );
      if ((ins.rowCount ?? 0) > 0) created += 1;
    }
  }

  let openingUnitsRecorded: number | null = null;
  const resolvedUnits =
    params.openingUnits ??
    (params.durationDays ? params.durationDays * params.doseValue * cleanTimes.length : undefined);

  if (resolvedUnits !== undefined && resolvedUnits > 0) {
    await client.query(
      `INSERT INTO refill_stock_ledger
        (id, tenant_id, member_id, medication_order_id, entry_type, delta_units, source_ref_id)
       VALUES ($1, $2, $3, $4, 'OPENING_COUNT', $5, $6)
       ON CONFLICT (entry_type, source_ref_id) DO NOTHING`,
      [randomUUID(), params.tenantId, params.memberId, params.medicationOrderId, resolvedUnits, params.medicationOrderId],
    );
    openingUnitsRecorded = resolvedUnits;
  }

  return { occurrencesCreated: created, openingUnitsRecorded };
}

export interface MemberSnapshotResult {
  grantId: string | null;
  member: {
    id: string;
    fullName: string;
    dob: string;
    relationship: string;
    careTimezone: string;
    bloodGroup: string | null;
    allergies: string[];
  };
  facts: BriefVerifiedFactInput[];
  activeOrders: Array<{
    orderId: string;
    nfiSaltCode: string;
    brandName: string;
    strength: string;
    frequencyCode: string;
    mealTiming: string;
    scheduleTimes: string[];
    doseValue: number;
    isPrn: boolean;
    status: string;
  }>;
  pillboxToday: { taken: number; total: number; pendingBrands: string[] };
  duplicateSaltAlerts: DuplicateSaltCollision[];
  biomarkerDeltas: BiomarkerDeltaPoint[];
  caregiverFlags: Array<{
    flagId: string;
    flagKind: string;
    nfiSaltCode: string | null;
    summary: string;
    status: string;
    createdAt: string;
  }>;
  sharedDocuments: Array<{
    documentId: string;
    title: string | null;
    documentDate: string | null;
    sourceKind: string;
    modelVersion: string | null;
    inferenceBackend: string | null;
  }>;
  refillSummaries: Array<{
    medicationOrderId: string;
    brandName: string;
    nfiSaltCode: string;
    strength: string;
    forecast: RefillRunwayResult;
  }>;
  amberCount: number;
}

const BIOMARKER_SPECS: Record<string, { label: string; defaultUnit: string; threshold: number | null; thresholdLabel: string | null }> = {
  '4548-4': { label: 'HbA1c (Glycated Hemoglobin)', defaultUnit: '%', threshold: 6.5, thresholdLabel: '6.5% Threshold' },
  '2160-0': { label: 'Serum Creatinine', defaultUnit: 'mg/dL', threshold: 1.3, thresholdLabel: '1.30 mg/dL Upper Ref' },
  '2345-7': { label: 'Fasting Glucose', defaultUnit: 'mg/dL', threshold: 126, thresholdLabel: '126 mg/dL Threshold' },
};

function buildBiomarkerDeltas(facts: BriefVerifiedFactInput[]): BiomarkerDeltaPoint[] {
  const byCode = new Map<string, BriefVerifiedFactInput[]>();
  for (const f of facts) {
    if (f.factType !== 'LAB_OBSERVATION' || !f.normalizedCode || !f.normalizedValue) continue;
    const numericVal = Number.parseFloat(f.normalizedValue);
    if (!Number.isFinite(numericVal)) continue;
    const bucket = byCode.get(f.normalizedCode) ?? [];
    bucket.push(f);
    byCode.set(f.normalizedCode, bucket);
  }

  const out: BiomarkerDeltaPoint[] = [];
  for (const [code, list] of byCode.entries()) {
    const sorted = [...list].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());
    const spec = BIOMARKER_SPECS[code] ?? {
      label: `Biomarker ${code}`,
      defaultUnit: sorted[0]?.ucumUnit ?? '',
      threshold: null,
      thresholdLabel: null,
    };

    const series = sorted.map((item) => {
      const metaDate = typeof item.metadata?.recordedDate === 'string' ? item.metadata.recordedDate : null;
      const dt = new Date(metaDate ?? item.createdAt);
      const label = dt.toLocaleDateString('en-US', { month: 'short', year: '2-digit' });
      return {
        label,
        value: Number.parseFloat(item.normalizedValue ?? '0'),
        recordedAt: metaDate ?? item.createdAt,
        docId: item.documentId,
      };
    });

    const latest = series[series.length - 1]!;
    const prev = series.length >= 2 ? series[series.length - 2]! : null;
    const first = series[0]!;
    const diff = series.length >= 2 ? Number((latest.value - first.value).toFixed(2)) : 0;
    const unit = sorted[sorted.length - 1]?.ucumUnit ?? spec.defaultUnit;
    const deltaSign = diff > 0 ? `+${diff}` : `${diff}`;
    const exceedsThreshold = spec.threshold !== null && latest.value >= spec.threshold;
    const upwardDrift = series.length >= 2 && latest.value > first.value;

    out.push({
      code,
      label: spec.label,
      unit,
      latestValue: String(latest.value),
      previousValue: prev ? String(first.value) : null,
      deltaLabel: series.length >= 2 ? `${first.value}${unit} -> ${latest.value}${unit} (${deltaSign}${unit})` : `${latest.value}${unit}`,
      thresholdValue: spec.threshold,
      thresholdLabel: spec.thresholdLabel,
      isDrifting: exceedsThreshold || upwardDrift,
      series,
      docId: latest.docId,
    });
  }

  return out;
}

export async function buildMemberClinicalSnapshot(
  client: PoolClient,
  params: {
    claims: AuthClaims;
    memberId: string;
    correlationId: string;
    resourceType: string;
  },
): Promise<MemberSnapshotResult> {
  // INV-08: Server-side live consent grant validation & audit event
  const access = await assertMemberAccessAndAudit(client, {
    claims: params.claims,
    subjectMemberId: params.memberId,
    requiredScope: 'VIEW',
    resourceType: params.resourceType,
    resourceId: params.memberId,
    action: 'READ',
    correlationId: params.correlationId,
  });

  const memRes = await client.query<{
    id: string;
    full_name: string;
    dob: string;
    relationship: string;
    care_timezone: string;
  }>(
    `SELECT id, full_name, dob::text, relationship, care_timezone
       FROM family_members
      WHERE id = $1 AND tenant_id = $2`,
    [params.memberId, params.claims.tenantId],
  );
  const mem = memRes.rows[0]!;

  const qrRes = await client.query<{
    blood_group: string | null;
    severe_allergies: string[];
  }>(
    `SELECT blood_group, severe_allergies
       FROM emergency_qr_cards
      WHERE member_id = $1 AND tenant_id = $2 AND revoked_at IS NULL
      LIMIT 1`,
    [params.memberId, params.claims.tenantId],
  );
  const qr = qrRes.rows[0];

  const factsRes = await client.query<{
    id: string;
    document_id: string | null;
    fact_type: ClinicalFactKind;
    evidence_kind: 'DOCUMENT_BOX' | 'SIGNED_RESOURCE' | 'STRUCTURED_FIELD';
    verbatim_text: string;
    normalized_code: string | null;
    normalized_value: string | null;
    ucum_unit: string | null;
    review_status: string;
    created_at: string;
    metadata_jsonb: Record<string, unknown> | null;
  }>(
    `SELECT id, document_id, fact_type, evidence_kind, verbatim_text, normalized_code,
            normalized_value, ucum_unit, review_status, created_at::text, metadata_jsonb
       FROM clinical_facts
      WHERE tenant_id = $1 AND member_id = $2 AND review_status <> 'REJECTED'
      ORDER BY created_at ASC`,
    [params.claims.tenantId, params.memberId],
  );

  const facts: BriefVerifiedFactInput[] = factsRes.rows.map((r) => ({
    factId: r.id,
    documentId: r.document_id,
    factType: r.fact_type,
    evidenceKind: r.evidence_kind,
    verbatimText: r.verbatim_text,
    normalizedCode: r.normalized_code,
    normalizedValue: r.normalized_value,
    ucumUnit: r.ucum_unit,
    reviewStatus: r.review_status,
    createdAt: r.created_at,
    metadata: r.metadata_jsonb ?? {},
  }));

  const ordersRes = await client.query<{
    id: string;
    nfi_salt_code: string;
    brand_name: string;
    strength: string;
    frequency_code: string;
    meal_timing: string;
    schedule_times: string[];
    dose_value: string;
    is_prn: boolean;
    status: string;
  }>(
    `SELECT id, nfi_salt_code, brand_name, strength, frequency_code, meal_timing,
            schedule_times, dose_value::text, is_prn, status
       FROM medication_orders
      WHERE tenant_id = $1 AND member_id = $2 AND status = 'ACTIVE'
      ORDER BY created_at DESC`,
    [params.claims.tenantId, params.memberId],
  );

  const activeOrders = ordersRes.rows.map((o) => ({
    orderId: o.id,
    nfiSaltCode: o.nfi_salt_code,
    brandName: o.brand_name,
    strength: o.strength,
    frequencyCode: o.frequency_code,
    mealTiming: o.meal_timing,
    scheduleTimes: o.schedule_times,
    doseValue: Number.parseFloat(o.dose_value) || 1,
    isPrn: o.is_prn,
    status: o.status,
  }));

  // Today's pillbox adherence summary
  const occRes = await client.query<{
    status: string;
    brand_name: string;
  }>(
    `SELECT d.status, m.brand_name
       FROM dose_occurrences d
       JOIN medication_orders m ON m.id = d.medication_order_id
      WHERE d.tenant_id = $1
        AND d.member_id = $2
        AND d.scheduled_at >= (date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')
        AND d.scheduled_at < ((date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') + INTERVAL '1 day') AT TIME ZONE 'Asia/Kolkata')`,
    [params.claims.tenantId, params.memberId],
  );
  const takenCount = occRes.rows.filter((o) => o.status === 'TAKEN').length;
  const pendingBrands = [
    ...new Set(occRes.rows.filter((o) => o.status !== 'TAKEN').map((o) => o.brand_name)),
  ];

  // Duplicate generic salt collision detection across active orders + non-rejected med facts
  const saltCatalogRes = await client.query<{ salt_code: string; generic_name: string }>(
    `SELECT salt_code, generic_name FROM nfi_salts_catalog WHERE is_active = true`,
  );
  const saltNames = new Map(saltCatalogRes.rows.map((s) => [s.salt_code, s.generic_name]));

  const saltEntries = new Map<
    string,
    Array<{ sourceId: string; label: string; prescriberOrSource: string; documentId: string | null }>
  >();

  for (const ord of activeOrders) {
    const arr = saltEntries.get(ord.nfiSaltCode) ?? [];
    arr.push({
      sourceId: ord.orderId,
      label: `${ord.brandName} (${ord.strength})`,
      prescriberOrSource: `Active Rx (${ord.frequencyCode})`,
      documentId: null,
    });
    saltEntries.set(ord.nfiSaltCode, arr);
  }
  for (const f of facts) {
    if (f.factType !== 'MEDICATION' || !f.normalizedCode) continue;
    const arr = saltEntries.get(f.normalizedCode) ?? [];
    // Only add distinct prescribers/documents or verbatim brand differences not already matching identical text
    const brandHint = typeof f.metadata?.brandName === 'string' ? f.metadata.brandName : f.verbatimText.slice(0, 48);
    const prescriber =
      typeof f.metadata?.prescriberName === 'string'
        ? f.metadata.prescriberName
        : f.evidenceKind === 'DOCUMENT_BOX'
          ? 'Uploaded Prescription'
          : 'Structured Record';
    if (!arr.some((x) => x.documentId && f.documentId && x.documentId === f.documentId && x.label === brandHint)) {
      arr.push({
        sourceId: f.factId,
        label: brandHint,
        prescriberOrSource: prescriber,
        documentId: f.documentId,
      });
    }
    saltEntries.set(f.normalizedCode, arr);
  }

  const duplicateSaltAlerts: DuplicateSaltCollision[] = [];
  for (const [code, items] of saltEntries.entries()) {
    // Count only distinct clinical entries (e.g. different brand strings or prescribers)
    const distinctLabels = new Set(items.map((i) => `${i.label.toLowerCase()}::${i.prescriberOrSource.toLowerCase()}`));
    if (items.length >= 2 && distinctLabels.size >= 2) {
      duplicateSaltAlerts.push({
        nfiSaltCode: code,
        genericName: saltNames.get(code) ?? code,
        items,
      });
    }
  }

  // Open caregiver flags
  const flagRes = await client.query<{
    id: string;
    flag_kind: string;
    nfi_salt_code: string | null;
    summary: string;
    status: string;
    created_at: string;
  }>(
    `SELECT id, flag_kind, nfi_salt_code, summary, status, created_at::text
       FROM caregiver_review_flags
      WHERE tenant_id = $1 AND member_id = $2 AND status <> 'RESOLVED'
      ORDER BY created_at DESC`,
    [params.claims.tenantId, params.memberId],
  );

  // Shared documents for Doctor Brief
  const docsRes = await client.query<{
    id: string;
    title: string | null;
    document_date: string | null;
    source_kind: string;
    model_version: string | null;
    inference_backend: string | null;
  }>(
    `SELECT id, title, document_date::text, source_kind, model_version, inference_backend
       FROM clinical_documents
      WHERE tenant_id = $1 AND member_id = $2 AND share_with_brief = true
      ORDER BY created_at DESC
      LIMIT 25`,
    [params.claims.tenantId, params.memberId],
  );

  // Per-order refill runway
  const refillSummaries: MemberSnapshotResult['refillSummaries'] = [];
  for (const ord of activeOrders.slice(0, 6)) {
    const ledgerRes = await client.query<{
      entry_type: 'OPENING_COUNT' | 'PURCHASE_DELIVERED' | 'DOSE_CONFIRMED' | 'MANUAL_RECONCILE' | 'RETURN';
      delta_units: string;
      created_at: string;
    }>(
      `SELECT entry_type, delta_units::text, created_at::text
         FROM refill_stock_ledger
        WHERE tenant_id = $1 AND member_id = $2 AND medication_order_id = $3
        ORDER BY created_at ASC`,
      [params.claims.tenantId, params.memberId, ord.orderId],
    );
    const entries = ledgerRes.rows.map((r) => ({
      entryType: r.entry_type,
      deltaUnits: Number.parseFloat(r.delta_units),
      occurredAt: r.created_at,
    }));
    let latestReconcile = '1970-01-01T00:00:00Z';
    for (const e of entries) {
      if (e.entryType === 'MANUAL_RECONCILE') latestReconcile = e.occurredAt;
    }
    const pendingRes = await client.query<{ cnt: string }>(
      `SELECT COUNT(*)::text AS cnt
         FROM dose_occurrences
        WHERE tenant_id = $1
          AND medication_order_id = $2
          AND status IN ('SCHEDULED','DUE','SNOOZED')
          AND scheduled_at >= $3::timestamptz`,
      [params.claims.tenantId, ord.orderId, latestReconcile],
    );
    const forecast = calculateRefillRunway({
      entries,
      unresolvedScheduledSinceAnchorCount: Number.parseInt(pendingRes.rows[0]?.cnt ?? '0', 10),
      doseUnitsPerOccurrence: ord.doseValue,
      dailyScheduledUnits: ord.doseValue * ord.scheduleTimes.length,
      isPrn: ord.isPrn,
      knownCadence: ord.scheduleTimes.length > 0 && ord.status === 'ACTIVE',
    });
    refillSummaries.push({
      medicationOrderId: ord.orderId,
      brandName: ord.brandName,
      nfiSaltCode: ord.nfiSaltCode,
      strength: ord.strength,
      forecast,
    });
  }

  const factAllergies = facts.filter((f) => f.factType === 'ALLERGY').map((f) => f.verbatimText);
  const allergies = [...new Set([...(qr?.severe_allergies ?? []), ...factAllergies])];
  const biomarkerDeltas = buildBiomarkerDeltas(facts);
  const amberCount = facts.filter((f) => f.reviewStatus === 'AMBER_REVIEW').length;

  return {
    grantId: access.grantId,
    member: {
      id: mem.id,
      fullName: mem.full_name,
      dob: mem.dob,
      relationship: mem.relationship,
      careTimezone: mem.care_timezone,
      bloodGroup: qr?.blood_group ?? null,
      allergies,
    },
    facts,
    activeOrders,
    pillboxToday: {
      taken: takenCount,
      total: occRes.rows.length,
      pendingBrands,
    },
    duplicateSaltAlerts,
    biomarkerDeltas,
    caregiverFlags: flagRes.rows.map((r) => ({
      flagId: r.id,
      flagKind: r.flag_kind,
      nfiSaltCode: r.nfi_salt_code,
      summary: r.summary,
      status: r.status,
      createdAt: r.created_at,
    })),
    sharedDocuments: docsRes.rows.map((d) => ({
      documentId: d.id,
      title: d.title,
      documentDate: d.document_date,
      sourceKind: d.source_kind,
      modelVersion: d.model_version,
      inferenceBackend: d.inference_backend,
    })),
    refillSummaries,
    amberCount,
  };
}

export function buildDoctorSynthesisInput(
  snap: MemberSnapshotResult,
  specialty: DoctorBriefSpecialty,
): DoctorBriefSynthesisInput {
  return {
    memberName: snap.member.fullName,
    dob: snap.member.dob,
    bloodGroup: snap.member.bloodGroup,
    careTimezone: snap.member.careTimezone,
    specialty,
    verifiedFacts: snap.facts,
    activeOrders: snap.activeOrders,
    allergies: snap.member.allergies,
    duplicateSaltAlerts: snap.duplicateSaltAlerts,
    biomarkerDeltas: snap.biomarkerDeltas,
    caregiverFlags: snap.caregiverFlags,
    sharedDocuments: snap.sharedDocuments,
  };
}

export function buildPatientSynthesisInput(
  snap: MemberSnapshotResult,
  locale: SupportedBriefLocale,
): PatientBriefSynthesisInput {
  return {
    memberName: snap.member.fullName,
    locale,
    verifiedFacts: snap.facts,
    activeOrders: snap.activeOrders,
    pillboxToday: snap.pillboxToday,
    duplicateSaltAlerts: snap.duplicateSaltAlerts,
    biomarkerDeltas: snap.biomarkerDeltas,
    caregiverFlagsCount: snap.caregiverFlags.length,
  };
}
