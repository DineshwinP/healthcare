'use client';

import React, { useState } from 'react';
import { FileSpreadsheet, CheckCircle2, HelpCircle, XCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';

export default function PayerTpaWorkspacePage() {
  const { session } = useAppState();
  const [claimCaseId, setClaimCaseId] = useState<string>('');
  const [notes, setNotes] = useState<string>('Verified under live CLAIM_REVIEW consent scope');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const submitDecision = async (decision: 'APPROVE' | 'QUERY' | 'REJECT'): Promise<void> => {
    if (!claimCaseId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ claim_case_id: string; status: string }>(
        'core',
        `/v2/payer/cases/${claimCaseId.trim()}/decision`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            decision,
            notes: notes.trim(),
          },
          isConfirmation: true,
        },
      );
      setMsg(`Claim ${res.claim_case_id} updated → ${res.status}`);
      setStatus('idle');
      announceAssertive(`Payer claim decision recorded: ${res.status}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#6D28D9] inline-flex items-center gap-2">
            <FileSpreadsheet className="w-6 h-6" aria-hidden="true" />
            <span>Payer / TPA Scoped Claim Review</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-purple-100 text-purple-900 text-xs font-extrabold">
            INV-08 · Live CLAIM_REVIEW Grant Enforced
          </span>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold">Payer Claim Case UUID</span>
          <input
            type="text"
            value={claimCaseId}
            onChange={(e) => setClaimCaseId(e.target.value)}
            placeholder="Claim Case UUID"
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
          />
        </label>

        <label className="block space-y-1">
          <span className="text-xs font-bold">Adjudication Notes</span>
          <textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="w-full p-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
        </label>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void submitDecision('APPROVE');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#047857] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Approve Claim</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void submitDecision('QUERY');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#B45309] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <HelpCircle className="w-4 h-4" aria-hidden="true" />
            <span>Raise Query</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void submitDecision('REJECT');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#DC2626] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <XCircle className="w-4 h-4" aria-hidden="true" />
            <span>Reject Claim</span>
          </button>
        </div>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {msg ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
