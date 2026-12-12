import { describe, expect, it } from 'vitest';
import {
  AppError,
  calculatePricingMinor,
  calculateRefillRunway,
  splitCareShiftMinutes,
  SosDoctorSearchSchema,
} from '../src/index.js';

describe('@aarogyatwin/contracts deterministic math & strict schemas', () => {
  it('computes tax-exclusive and tax-inclusive GST with banker rounding and enforces MRP ceiling', () => {
    const incl = calculatePricingMinor({
      grossUnitPriceMinor: 1000n,
      quantity: 1,
      discountMinor: 0n,
      gstRatePercent: 12,
      taxInclusive: true,
      packEquivalentMrpMinor: 1000n,
    });
    expect(incl.totalMinor).toBe(1000n);
    expect(incl.baseMinor + incl.taxMinor).toBe(1000n);

    expect(() =>
      calculatePricingMinor({
        grossUnitPriceMinor: 1001n,
        quantity: 1,
        discountMinor: 0n,
        gstRatePercent: 0,
        taxInclusive: true,
        packEquivalentMrpMinor: 1000n,
      }),
    ).toThrow(AppError);
  });

  it('splits 20:00-08:00 Asia/Kolkata care shift into 2h day and 10h night', () => {
    const res = splitCareShiftMinutes({
      startUtc: '2026-12-12T14:30:00Z', // 20:00 IST
      endUtc: '2026-12-13T02:30:00Z',   // 08:00 IST
      localTimezone: 'Asia/Kolkata',
      dayHourlyRateMinor: 30000n,
      nightHourlyRateMinor: 45000n,
    });
    expect(res.dayMinutes).toBe(120);
    expect(res.nightMinutes).toBe(600);
    expect(res.totalMinor).toBe(60000n + 450000n);
  });

  it('computes optimistic vs conservative refill runway and returns COUNT_REQUIRED for PRN', () => {
    const fixed = calculateRefillRunway({
      entries: [
        { entryType: 'OPENING_COUNT', deltaUnits: 10, occurredAt: '2026-12-01T00:00:00Z' },
        { entryType: 'DOSE_CONFIRMED', deltaUnits: 2, occurredAt: '2026-12-02T00:00:00Z' },
      ],
      unresolvedScheduledSinceAnchorCount: 1,
      doseUnitsPerOccurrence: 1,
      dailyScheduledUnits: 2,
      isPrn: false,
      knownCadence: true,
    });
    expect(fixed.status).toBe('FORECAST_READY');
    expect(fixed.optimisticUnits).toBe(8);
    expect(fixed.conservativeUnits).toBe(7);

    const prn = calculateRefillRunway({
      entries: [],
      unresolvedScheduledSinceAnchorCount: 0,
      doseUnitsPerOccurrence: 1,
      dailyScheduledUnits: 1,
      isPrn: true,
      knownCadence: true,
    });
    expect(prn.status).toBe('COUNT_REQUIRED');
  });

  it('rejects unknown/ad fields in SosDoctorSearchSchema (INV-01)', () => {
    const parsed = SosDoctorSearchSchema.safeParse({
      locale: 'en',
      radius_m: 5000,
      ad_boost: true,
    });
    expect(parsed.success).toBe(false);
  });
});
