import { Decimal } from 'decimal.js';
import { AppError } from './errors.js';

Decimal.set({
  precision: 28,
  rounding: Decimal.ROUND_HALF_EVEN,
});

export interface TaxCalculationInput {
  grossUnitPriceMinor: bigint;
  quantity: number;
  discountMinor: bigint;
  gstRatePercent: number; // e.g., 0, 5, 12, 18
  taxInclusive: boolean;
  packEquivalentMrpMinor?: bigint; // total pack-equivalent MRP ceiling across `quantity`
  depositMinor?: bigint;
}

export interface TaxCalculationResult {
  baseMinor: bigint;
  discountMinor: bigint;
  taxMinor: bigint;
  totalMinor: bigint;
  depositMinor: bigint;
}

function roundHalfEvenToBigInt(value: Decimal): bigint {
  const rounded = value.toDecimalPlaces(0, Decimal.ROUND_HALF_EVEN);
  return BigInt(rounded.toFixed(0));
}

/**
 * Deterministic Pricing & GST Minor-Unit Engine (FR-PROV-CTRL-07, AC-02).
 * Uses exact decimal arithmetic with banker's (half-even) rounding before converting to integer paise.
 */
export function calculatePricingMinor(input: TaxCalculationInput): TaxCalculationResult {
  if (input.quantity <= 0 || !Number.isInteger(input.quantity)) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Quantity must be a positive integer',
      fieldErrors: [{ field: 'quantity', rule_id: 'QTY_POSITIVE', message: 'Quantity must be > 0' }],
    });
  }
  if (input.grossUnitPriceMinor < 0n || input.discountMinor < 0n) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Price and discount must be non-negative',
    });
  }

  const unitGross = new Decimal(input.grossUnitPriceMinor.toString());
  const qty = new Decimal(input.quantity);
  const discount = new Decimal(input.discountMinor.toString());
  const rate = new Decimal(input.gstRatePercent).div(100);
  const grossAfterDiscount = unitGross.mul(qty).minus(discount);

  if (grossAfterDiscount.isNegative()) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Discount cannot exceed gross line total',
      fieldErrors: [{ field: 'discount_minor', rule_id: 'DISCOUNT_EXCEEDS_GROSS', message: 'Discount exceeds gross' }],
    });
  }

  let baseMinor: bigint;
  let taxMinor: bigint;
  let totalMinor: bigint;

  if (input.taxInclusive) {
    const grossRounded = roundHalfEvenToBigInt(grossAfterDiscount);
    const baseDecimal = new Decimal(grossRounded.toString()).div(rate.plus(1));
    baseMinor = roundHalfEvenToBigInt(baseDecimal);
    taxMinor = grossRounded - baseMinor;
    totalMinor = grossRounded;
  } else {
    baseMinor = roundHalfEvenToBigInt(grossAfterDiscount);
    taxMinor = roundHalfEvenToBigInt(new Decimal(baseMinor.toString()).mul(rate));
    totalMinor = baseMinor + taxMinor;
  }

  // Enforce sale <= pack-equivalent MRP ceiling down to 1 paisa (INV-04 / FR-PROV-CTRL-07)
  if (input.packEquivalentMrpMinor !== undefined && totalMinor > input.packEquivalentMrpMinor) {
    throw new AppError({
      code: 'PHARM_CAP_EXCEEDED',
      message: `Total ${totalMinor.toString()} minor exceeds MRP ceiling ${input.packEquivalentMrpMinor.toString()}`,
      fieldErrors: [
        {
          field: 'sale_price_minor',
          rule_id: 'PHARM_CAP_EXCEEDED',
          message: 'Sale price exceeds pack-equivalent MRP ceiling',
        },
      ],
    });
  }

  const depositMinor = input.depositMinor ?? 0n;
  if (depositMinor < 0n) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Deposit cannot be negative',
    });
  }

  return {
    baseMinor,
    discountMinor: input.discountMinor,
    taxMinor,
    totalMinor,
    depositMinor,
  };
}

export interface RefillLedgerEntryInput {
  entryType: 'OPENING_COUNT' | 'PURCHASE_DELIVERED' | 'DOSE_CONFIRMED' | 'MANUAL_RECONCILE' | 'RETURN';
  deltaUnits: number;
  occurredAt: string; // ISO UTC
}

export interface RefillRunwayResult {
  status: 'FORECAST_READY' | 'COUNT_REQUIRED';
  optimisticUnits: number;
  conservativeUnits: number;
  optimisticDaysRemaining: number | null;
  conservativeDaysRemaining: number | null;
  reason?: string;
}

/**
 * Deterministic Refill Runway Engine (FR-REFILL-01, AC-15).
 * Anchors to latest MANUAL_RECONCILE timestamp and avoids double-subtracting confirmed vs unresolved scheduled doses.
 */
export function calculateRefillRunway(params: {
  entries: RefillLedgerEntryInput[];
  unresolvedScheduledSinceAnchorCount: number;
  doseUnitsPerOccurrence: number;
  dailyScheduledUnits: number;
  isPrn: boolean;
  knownCadence: boolean;
}): RefillRunwayResult {
  if (params.isPrn || !params.knownCadence || params.dailyScheduledUnits <= 0) {
    return {
      status: 'COUNT_REQUIRED',
      optimisticUnits: 0,
      conservativeUnits: 0,
      optimisticDaysRemaining: null,
      conservativeDaysRemaining: null,
      reason: params.isPrn ? 'PRN_MEDICATION' : 'UNKNOWN_CADENCE',
    };
  }

  const sorted = [...params.entries].sort(
    (a, b) => new Date(a.occurredAt).getTime() - new Date(b.occurredAt).getTime(),
  );

  let lastReconcileIdx = -1;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    if (sorted[i]?.entryType === 'MANUAL_RECONCILE') {
      lastReconcileIdx = i;
      break;
    }
  }

  const relevant = lastReconcileIdx >= 0 ? sorted.slice(lastReconcileIdx) : sorted;
  let optimisticUnits = 0;

  for (const entry of relevant) {
    switch (entry.entryType) {
      case 'MANUAL_RECONCILE':
        optimisticUnits = entry.deltaUnits;
        break;
      case 'OPENING_COUNT':
      case 'PURCHASE_DELIVERED':
        optimisticUnits += Math.abs(entry.deltaUnits);
        break;
      case 'DOSE_CONFIRMED':
      case 'RETURN':
        optimisticUnits -= Math.abs(entry.deltaUnits);
        break;
    }
  }

  const pendingUnits = Math.max(0, params.unresolvedScheduledSinceAnchorCount) * params.doseUnitsPerOccurrence;
  const conservativeUnits = optimisticUnits - pendingUnits;

  if (optimisticUnits < 0) {
    return {
      status: 'COUNT_REQUIRED',
      optimisticUnits,
      conservativeUnits,
      optimisticDaysRemaining: null,
      conservativeDaysRemaining: null,
      reason: 'NEGATIVE_STOCK_BALANCE',
    };
  }

  const optimisticDaysRemaining = Math.floor(optimisticUnits / params.dailyScheduledUnits);
  const conservativeDaysRemaining =
    conservativeUnits >= 0 ? Math.floor(conservativeUnits / params.dailyScheduledUnits) : 0;

  return {
    status: 'FORECAST_READY',
    optimisticUnits,
    conservativeUnits,
    optimisticDaysRemaining,
    conservativeDaysRemaining,
  };
}

export interface CareShiftRateSegment {
  band: 'DAY' | 'NIGHT';
  startUtc: string;
  endUtc: string;
  minutes: number;
  hourlyRateMinor: bigint;
  amountMinor: bigint;
}

function getLocalMinuteOfDay(utcMs: number, timeZone: string): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(new Date(utcMs));
  const hourStr = parts.find((p) => p.type === 'hour')?.value ?? '00';
  const minStr = parts.find((p) => p.type === 'minute')?.value ?? '00';
  const hour = Number.parseInt(hourStr, 10) % 24;
  const minute = Number.parseInt(minStr, 10);
  return hour * 60 + minute;
}

/**
 * Care-Shift Timezone Minute Splitter (FR-CARE-01, AC-08).
 * Day window: [dayStartHour:00, nightStartHour:00) in `localTimezone`; Night window: remainder.
 */
export function splitCareShiftMinutes(params: {
  startUtc: string;
  endUtc: string;
  localTimezone: string;
  dayHourlyRateMinor: bigint;
  nightHourlyRateMinor: bigint;
  dayStartHour?: number; // default 8 (08:00)
  nightStartHour?: number; // default 22 (22:00)
}): { segments: CareShiftRateSegment[]; totalMinutes: number; dayMinutes: number; nightMinutes: number; totalMinor: bigint } {
  const startMs = new Date(params.startUtc).getTime();
  const endMs = new Date(params.endUtc).getTime();
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Care shift end must be strictly after start',
    });
  }
  const diffMs = endMs - startMs;
  if (diffMs % 60_000 !== 0) {
    throw new AppError({
      code: 'DOMAIN_RULE_VIOLATION',
      message: 'Care shift boundaries must align to whole minutes',
    });
  }

  const dayStartMin = (params.dayStartHour ?? 8) * 60;
  const nightStartMin = (params.nightStartHour ?? 22) * 60;
  const totalMinutes = diffMs / 60_000;

  const segments: CareShiftRateSegment[] = [];
  let currentBand: 'DAY' | 'NIGHT' | null = null;
  let segmentStartMs = startMs;
  let segmentMinutes = 0;
  let dayMinutes = 0;
  let nightMinutes = 0;

  const pushSegment = (band: 'DAY' | 'NIGHT', segStart: number, segEnd: number, mins: number) => {
    const rate = band === 'DAY' ? params.dayHourlyRateMinor : params.nightHourlyRateMinor;
    const amount = roundHalfEvenToBigInt(new Decimal(rate.toString()).mul(mins).div(60));
    segments.push({
      band,
      startUtc: new Date(segStart).toISOString(),
      endUtc: new Date(segEnd).toISOString(),
      minutes: mins,
      hourlyRateMinor: rate,
      amountMinor: amount,
    });
  };

  for (let i = 0; i < totalMinutes; i += 1) {
    const tMs = startMs + i * 60_000;
    const localMin = getLocalMinuteOfDay(tMs, params.localTimezone);
    const band: 'DAY' | 'NIGHT' = localMin >= dayStartMin && localMin < nightStartMin ? 'DAY' : 'NIGHT';
    if (band === 'DAY') dayMinutes += 1;
    else nightMinutes += 1;

    if (currentBand === null) {
      currentBand = band;
      segmentStartMs = tMs;
      segmentMinutes = 1;
    } else if (band === currentBand) {
      segmentMinutes += 1;
    } else {
      pushSegment(currentBand, segmentStartMs, tMs, segmentMinutes);
      currentBand = band;
      segmentStartMs = tMs;
      segmentMinutes = 1;
    }
  }

  if (currentBand !== null && segmentMinutes > 0) {
    pushSegment(currentBand, segmentStartMs, endMs, segmentMinutes);
  }

  const totalMinor = segments.reduce((acc, s) => acc + s.amountMinor, 0n);

  return {
    segments,
    totalMinutes,
    dayMinutes,
    nightMinutes,
    totalMinor,
  };
}
