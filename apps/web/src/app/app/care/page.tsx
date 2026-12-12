'use client';

import React, { useState } from 'react';
import { HeartHandshake, Clock } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

interface CareQuoteResponse {
  quote_id: string;
  expires_at: string;
  day_minutes: number;
  night_minutes: number;
  total_minor: string;
  rate_segments: Array<{
    period: string;
    minutes: number;
    hourlyRateMinor: string;
    amountMinor: string;
  }>;
}

export default function ConsumerCarePage() {
  const { session, activeMemberId, activeMember } = useAppState();
  const [careTier, setCareTier] = useState<'GERIATRIC_ADL' | 'HOME_IV_RN'>('GERIATRIC_ADL');
  const [workerRole, setWorkerRole] = useState<'ATTENDANT' | 'RN'>('ATTENDANT');
  const [rnOrderId, setRnOrderId] = useState<string>('');
  const [startAt, setStartAt] = useState<string>('2026-12-12T14:30:00Z');
  const [endAt, setEndAt] = useState<string>('2026-12-13T02:30:00Z');
  const [quote, setQuote] = useState<CareQuoteResponse | null>(null);
  const [shiftRes, setShiftRes] = useState<{ shift_id: string; checkin_otp: string } | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleGetQuote = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<CareQuoteResponse>('core', '/v2/care/quotes', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          facility_id: PILOT_IDS.FAC_CARE_1,
          care_tier: careTier,
          required_worker_role: workerRole,
          ...(rnOrderId.trim() ? { rn_order_id: rnOrderId.trim() } : {}),
          local_timezone: activeMember.care_timezone || 'Asia/Kolkata',
          start_at: startAt,
          end_at: endAt,
        },
        isConfirmation: true,
      });
      setQuote(res);
      setShiftRes(null);
      setStatus('idle');
      announceAssertive(
        `Care quote calculated: ${res.day_minutes} day minutes, ${res.night_minutes} night minutes.`,
      );
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleBookShift = async (): Promise<void> => {
    if (!quote) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ shift_id: string; checkin_otp: string }>(
        'core',
        '/v2/care/shifts',
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            quote_id: quote.quote_id,
            member_id: activeMemberId,
            ...(rnOrderId.trim() ? { rn_order_id: rnOrderId.trim() } : {}),
          },
          isConfirmation: true,
        },
      );
      setShiftRes(res);
      setStatus('idle');
      announceAssertive('Home care shift booked with OTP verification.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <HeartHandshake className="w-6 h-6" aria-hidden="true" />
            <span>Home Nursing &amp; Eldercare Booking · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            AC-08 · IST 20:00–08:00 Minute Splitter &amp; RN/Attendant Isolation
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Care Tier</span>
            <select
              value={careTier}
              onChange={(e) => {
                const next = e.target.value as 'GERIATRIC_ADL' | 'HOME_IV_RN';
                setCareTier(next);
                setWorkerRole(next === 'HOME_IV_RN' ? 'RN' : 'ATTENDANT');
              }}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            >
              <option value="GERIATRIC_ADL">Geriatric ADL (Attendant)</option>
              <option value="HOME_IV_RN">Home IV Therapy (RN + Active Signed Order)</option>
            </select>
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold">Signed Medication Order UUID (Required for RN)</span>
            <input
              type="text"
              value={rnOrderId}
              onChange={(e) => setRnOrderId(e.target.value)}
              placeholder="Required only for HOME_IV_RN"
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold">Shift Start (UTC ISO)</span>
            <input
              type="text"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold">Shift End (UTC ISO)</span>
            <input
              type="text"
              value={endAt}
              onChange={(e) => setEndAt(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => {
            void handleGetQuote();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <Clock className="w-4 h-4" aria-hidden="true" />
          <span>Calculate IST Day/Night Split Quote</span>
        </button>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}

      {quote ? (
        <section className="rounded-2xl border border-[#0B6E6E] bg-[#E6F4F4] p-5 space-y-3">
          <h2 className="font-extrabold text-base text-[#075353]">
            Split Quote: {quote.day_minutes} Day Min + {quote.night_minutes} Night Min · Total ₹
            {(Number(quote.total_minor) / 100).toFixed(2)}
          </h2>
          <button
            type="button"
            onClick={() => {
              void handleBookShift();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm cursor-pointer"
          >
            Confirm Shift &amp; Generate Check-In OTP
          </button>
          {shiftRes ? (
            <p className="text-xs font-bold bg-white p-3 rounded-xl border border-emerald-300 text-[#047857]">
              Shift {shiftRes.shift_id} confirmed · Check-in OTP: {shiftRes.checkin_otp}
            </p>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
