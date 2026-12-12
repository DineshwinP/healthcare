'use client';

import React, { useState } from 'react';
import { PackageCheck, RefreshCw } from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';

interface RefillLedgerResponse {
  medication_order_id: string;
  optimistic_units: number;
  conservative_units: number;
  optimistic_days_remaining: number | null;
  conservative_days_remaining: number | null;
  runway_status: string;
  entries: Array<{
    id: string;
    entry_type: string;
    delta_units: string;
    created_at: string;
  }>;
}

export default function RefillsPage() {
  const { session, activeMemberId, activeMember } = useAppState();
  const [medOrderId, setMedOrderId] = useState<string>('');
  const [countedUnits, setCountedUnits] = useState<string>('14');
  const [ledger, setLedger] = useState<RefillLedgerResponse | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const loadLedger = async (): Promise<void> => {
    if (!medOrderId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<RefillLedgerResponse>(
        'core',
        `/v2/refills/ledger?member_id=${encodeURIComponent(activeMemberId)}&medication_order_id=${encodeURIComponent(medOrderId.trim())}`,
        { token: session?.accessToken ?? null },
      );
      setLedger(res);
      setStatus('success');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleReconcile = async (): Promise<void> => {
    if (!medOrderId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('core', '/v2/refills/reconcile', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          medication_order_id: medOrderId.trim(),
          counted_units: Number.parseFloat(countedUnits) || 0,
          reconcile_ref_id: generateUuid(),
        },
        isConfirmation: true,
      });
      announceAssertive('Manual pill count reconciled in append-only refill ledger.');
      await loadLedger();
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
            <PackageCheck className="w-6 h-6" aria-hidden="true" />
            <span>Append-Only Refill Stock Ledger · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            AC-15 · Optimistic vs Conservative Runway
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Medication Order UUID</span>
            <input
              type="text"
              value={medOrderId}
              onChange={(e) => setMedOrderId(e.target.value)}
              placeholder="Paste active medication_order_id UUID"
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Manual Strip Count Reconcile (Units)</span>
            <input
              type="number"
              value={countedUnits}
              onChange={(e) => setCountedUnits(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void loadLedger();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Load Refill Runway</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void handleReconcile();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm cursor-pointer"
          >
            Anchor Manual Strip Count
          </button>
        </div>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}

      {ledger ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-extrabold text-base">Runway Forecast</h2>
            <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-extrabold">
              Status: {ledger.runway_status}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-xl bg-[var(--bg-subtle)] p-4">
              <p className="text-xs font-bold text-[var(--text-secondary)]">Optimistic Balance</p>
              <p className="text-xl font-black">{ledger.optimistic_units} units</p>
              <p className="text-xs font-semibold">
                Days Left: {ledger.optimistic_days_remaining ?? 'COUNT_REQUIRED'}
              </p>
            </div>
            <div className="rounded-xl bg-[var(--bg-subtle)] p-4">
              <p className="text-xs font-bold text-[var(--text-secondary)]">Conservative Balance</p>
              <p className="text-xl font-black">{ledger.conservative_units} units</p>
              <p className="text-xs font-semibold">
                Days Left: {ledger.conservative_days_remaining ?? 'COUNT_REQUIRED'}
              </p>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
