'use client';

import React, { useState } from 'react';
import { FlaskConical, FileCheck2 } from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export default function DiagnosticsControlPlanePage() {
  const { session, activeMemberId } = useAppState();
  const [accessionId, setAccessionId] = useState<string>('ACC-NABL-2026-01');
  const [loincCode, setLoincCode] = useState<string>('4548-4');
  const [obsValue, setObsValue] = useState<string>('7.1');
  const [ucumUnit, setUcumUnit] = useState<string>('%');
  const [amendsFactId, setAmendsFactId] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handlePublishResult = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ fact_ids?: string[]; published_count?: number }>(
        'core',
        '/v2/diagnostics/results',
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            order_id: generateUuid(),
            patient_member_id: activeMemberId,
            facility_id: PILOT_IDS.FAC_LAB_1,
            accession_id: accessionId.trim(),
            observations: [
              {
                loinc_code: loincCode.trim(),
                field_path: `lis.panel.${loincCode.trim()}.result`,
                verbatim_text: `LOINC ${loincCode.trim()}: ${obsValue.trim()} ${ucumUnit.trim()}`,
                value: obsValue.trim(),
                ucum_unit: ucumUnit.trim(),
                ...(amendsFactId.trim() ? { amends_fact_id: amendsFactId.trim() } : {}),
              },
            ],
          },
          isConfirmation: true,
        },
      );
      setMsg(
        `Structured LIS observation published (${res.published_count ?? 1} STRUCTURED_FIELD fact).`,
      );
      setStatus('idle');
      announceAssertive('Diagnostic result published with structured provenance.');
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
            <FlaskConical className="w-6 h-6" aria-hidden="true" />
            <span>Diagnostics Control Plane · Signing Pathologist &amp; Lab Ops</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-xs font-extrabold">
            STRUCTURED_FIELD Provenance · NABL Scoped
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Accession ID</span>
            <input
              type="text"
              value={accessionId}
              onChange={(e) => setAccessionId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">LOINC Code</span>
            <input
              type="text"
              value={loincCode}
              onChange={(e) => setLoincCode(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Observation Value</span>
            <input
              type="text"
              value={obsValue}
              onChange={(e) => setObsValue(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">UCUM Unit</span>
            <input
              type="text"
              value={ucumUnit}
              onChange={(e) => setUcumUnit(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold">Optional Amends Fact UUID (Preserves Prior Version)</span>
          <input
            type="text"
            value={amendsFactId}
            onChange={(e) => setAmendsFactId(e.target.value)}
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
          />
        </label>

        <button
          type="button"
          onClick={() => {
            void handlePublishResult();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <FileCheck2 className="w-4 h-4" aria-hidden="true" />
          <span>Sign &amp; Publish Diagnostic Result</span>
        </button>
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
