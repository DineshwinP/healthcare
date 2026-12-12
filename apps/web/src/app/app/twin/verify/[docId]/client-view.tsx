'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle2, ShieldAlert, ArrowLeft } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { AmberReviewBanner } from '@/components/AmberReviewBanner';
import { useAppState } from '@/components/AppProviders';
import type { ClinicalFactRecord } from '@/lib/types';

const NFI_SALTS = [
  'NFI-MET-500',
  'NFI-ATRV-10',
  'NFI-AMLO-5',
  'NFI-AMOX-500',
  'NFI-PARA-650',
  'NFI-INSU-GLAR',
  'NFI-CEFTR-1G',
] as const;

export function VerifyTwinDocumentClientView({ docId }: { docId: string }) {
  const { session, activeMemberId } = useAppState();
  const [selectedFactId, setSelectedFactId] = useState<string>('');
  const [saltCode, setSaltCode] = useState<string>('NFI-MET-500');
  const [strength, setStrength] = useState<string>('500mg');
  const [doseValue, setDoseValue] = useState<string>('1');
  const [doseUnit, setDoseUnit] = useState<string>('tablet');
  const [activatePillbox, setActivatePillbox] = useState<boolean>(true);
  const [reason, setReason] = useState<string>('Verified against handwritten prescription box');
  const [actionStatus, setActionStatus] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [actionResult, setActionResult] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const factsQuery = useQuery<{ facts: ClinicalFactRecord[] }>({
    queryKey: ['twin-verify-facts', activeMemberId, docId],
    queryFn: () =>
      apiFetch<{ facts: ClinicalFactRecord[] }>(
        'core',
        `/v2/twin/facts?member_id=${encodeURIComponent(activeMemberId)}`,
        {
          token: session?.accessToken ?? null,
        },
      ),
    enabled: Boolean(session?.accessToken),
  });

  const matchingFacts = (factsQuery.data?.facts ?? []).filter(
    (f) => docId === 'unattached' || f.document_id === docId || f.id === selectedFactId,
  );
  const activeFact =
    matchingFacts.find((f) => f.id === selectedFactId) ?? matchingFacts[0] ?? null;

  const submitFactPatch = async (action: 'CONFIRM' | 'CORRECT' | 'REJECT'): Promise<void> => {
    if (!activeFact) {
      return;
    }
    setActionStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{
        fact_id: string;
        review_status: string;
        medication_order_id: string | null;
      }>('core', `/v2/twin/facts/${activeFact.id}`, {
        method: 'PATCH',
        token: session?.accessToken ?? null,
        body: {
          action,
          ...(action !== 'REJECT'
            ? {
                normalized_code: saltCode,
                strength: strength.trim(),
                dose_value: Number.parseFloat(doseValue) || 1,
                dose_unit: doseUnit.trim(),
                activate_pillbox: activatePillbox,
                correction_reason: reason.trim(),
              }
            : {}),
        },
        isConfirmation: true,
      });

      setActionResult(
        `Fact ${res.fact_id.slice(0, 8)}… → ${res.review_status}${
          res.medication_order_id ? ` · Pillbox Order Activated: ${res.medication_order_id}` : ''
        }`,
      );
      setActionStatus('success');
      announceAssertive(`Fact ${action.toLowerCase()}ed. Status: ${res.review_status}.`);
      await factsQuery.refetch();
    } catch (err) {
      setErrorObj(err);
      setActionStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <Link
          href="/app/twin"
          className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] font-bold text-sm inline-flex items-center gap-2"
        >
          <ArrowLeft className="w-4 h-4" aria-hidden="true" />
          <span>Back to Health Twin</span>
        </Link>
        <span className="text-xs font-mono bg-slate-100 px-3 py-1.5 rounded-full">
          Document: {docId}
        </span>
      </div>

      <StateBoundary
        status={
          !session?.accessToken
            ? 'empty'
            : factsQuery.isLoading
              ? 'loading'
              : factsQuery.isError
                ? 'error'
                : matchingFacts.length === 0
                  ? 'empty'
                  : 'success'
        }
        error={factsQuery.error}
        emptyTitle="No facts found for this document"
        emptyActionLabel="Return to Twin"
        onEmptyAction={() => {
          if (typeof window !== 'undefined') window.location.href = '/app/twin';
        }}
      >
        {activeFact ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h1 className="text-lg font-extrabold text-[#075353]">
                Verify &amp; Map Extracted Fact
              </h1>
              <select
                aria-label="Select extracted fact"
                value={activeFact.id}
                onChange={(e) => setSelectedFactId(e.target.value)}
                className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-xs"
              >
                {matchingFacts.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.fact_type}: {f.verbatim_text.slice(0, 40)} ({f.review_status})
                  </option>
                ))}
              </select>
            </div>

            {activeFact.review_status === 'AMBER_REVIEW' ? (
              <AmberReviewBanner
                factId={activeFact.id}
                nullReason={activeFact.null_reason}
                confidence={activeFact.confidence}
                verbatimText={activeFact.verbatim_text}
              />
            ) : null}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-bold">NFI-2026 Salt Code</span>
                <select
                  data-testid="verify-salt-select"
                  value={saltCode}
                  onChange={(e) => setSaltCode(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
                >
                  {NFI_SALTS.map((salt) => (
                    <option key={salt} value={salt}>
                      {salt}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold">Strength</span>
                <input
                  type="text"
                  value={strength}
                  onChange={(e) => setStrength(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold">Dose Value</span>
                <input
                  type="number"
                  value={doseValue}
                  onChange={(e) => setDoseValue(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold">Dose Unit</span>
                <input
                  type="text"
                  value={doseUnit}
                  onChange={(e) => setDoseUnit(e.target.value)}
                  className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-bold">Correction Reason (Preserves Amended History)</span>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
              />
            </label>

            <label className="inline-flex items-center gap-2 min-h-[48px] cursor-pointer">
              <input
                type="checkbox"
                checked={activatePillbox}
                onChange={(e) => setActivatePillbox(e.target.checked)}
                className="w-5 h-5"
              />
              <span className="text-sm font-bold">
                Activate ML-DSA-65 Signed Pillbox Schedule (Blocked if AMBER_REVIEW unresolved)
              </span>
            </label>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                data-testid="confirm-fact-btn"
                onClick={() => {
                  void submitFactPatch('CONFIRM');
                }}
                className="min-h-[48px] px-5 rounded-xl bg-[#047857] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                <span>Confirm Fact</span>
              </button>
              <button
                type="button"
                data-testid="correct-fact-btn"
                onClick={() => {
                  void submitFactPatch('CORRECT');
                }}
                className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
              >
                Correct &amp; Preserve History
              </button>
              <button
                type="button"
                data-testid="reject-fact-btn"
                onClick={() => {
                  void submitFactPatch('REJECT');
                }}
                className="min-h-[48px] px-5 rounded-xl bg-[#DC2626] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
              >
                <ShieldAlert className="w-4 h-4" aria-hidden="true" />
                <span>Reject Fact</span>
              </button>
            </div>

            {actionStatus === 'loading' ? <StateBoundary status="loading" /> : null}
            {actionStatus === 'error' ? (
              <StateBoundary status="error" error={errorObj} onRetry={() => setActionStatus('idle')} />
            ) : null}
            {actionResult ? (
              <p className="text-xs font-bold text-[#047857] bg-[#ECFDF5] p-3 rounded-xl border border-emerald-200">
                {actionResult}
              </p>
            ) : null}
          </div>
        ) : null}
      </StateBoundary>
    </div>
  );
}
