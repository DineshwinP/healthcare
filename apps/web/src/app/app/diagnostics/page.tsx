'use client';

import React, { useState } from 'react';
import { FlaskConical, Search } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';

interface MatchResponse {
  search_radius_m: number;
  mode: 'SINGLE_SITE' | 'TWO_SITE_UNION' | 'PARTIAL_UNCOVERED';
  single_site_plans: Array<{
    facility_id: string;
    facility_name: string;
    distance_m: number;
    valid_accredited_count: number;
    home_collection_all: boolean;
    total_price_minor: string;
  }>;
  two_site_split_plans: Array<{
    sites: Array<{ facility_id: string; facility_name: string; distance_m: number; loinc_codes: string[] }>;
    covered_loinc_codes: string[];
    uncovered_loinc_codes: string[];
    journeys: number;
    total_price_minor: string;
  }>;
  uncovered_loinc_codes: string[];
}

const PILOT_TESTS = [
  { code: '4548-4', label: 'HbA1c (Whole Blood)' },
  { code: '2345-7', label: 'Fasting Glucose (Plasma)' },
  { code: '24590-2', label: 'MRI Brain 3T (Imaging)' },
  { code: '44139-4', label: 'PET-CT (Offline Scanner Test)' },
] as const;

export default function ConsumerDiagnosticsPage() {
  const { session, activeMemberId, activeMember } = useAppState();
  const [selectedCodes, setSelectedCodes] = useState<string[]>(['4548-4', '2345-7']);
  const [homePreferred, setHomePreferred] = useState<boolean>(true);
  const [matchResult, setMatchResult] = useState<MatchResponse | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const toggleCode = (code: string): void => {
    setSelectedCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };

  const runMatcher = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<MatchResponse>('core', '/v2/diagnostics/match', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          patient_member_id: activeMemberId,
          origin: { lat: 17.4062, lon: 78.4744 },
          loinc_codes: selectedCodes.length > 0 ? selectedCodes : ['4548-4'],
          preferred_date: new Date().toISOString().slice(0, 10),
          home_collection_preferred: homePreferred,
        },
        isConfirmation: true,
      });
      setMatchResult(res);
      setStatus('success');
      announceAssertive(`Diagnostics matched in ${res.mode} mode within ${res.search_radius_m}m.`);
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
            <span>Diagnostics Complete-Order &amp; 2-Site Union Matcher · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            AC-11 · Excludes Offline Equipment &amp; Expired NABL
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {PILOT_TESTS.map((t) => {
            const active = selectedCodes.includes(t.code);
            return (
              <button
                key={t.code}
                type="button"
                onClick={() => toggleCode(t.code)}
                className={`min-h-[48px] px-4 rounded-xl border text-xs font-bold cursor-pointer ${
                  active
                    ? 'bg-[#0B6E6E] text-white border-[#0B6E6E]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border)]'
                }`}
              >
                {t.label} ({t.code})
              </button>
            );
          })}
        </div>

        <label className="inline-flex items-center gap-2 min-h-[48px] text-sm font-bold cursor-pointer">
          <input
            type="checkbox"
            checked={homePreferred}
            onChange={(e) => setHomePreferred(e.target.checked)}
            className="w-5 h-5"
          />
          <span>Prefer Home Sample Collection</span>
        </label>

        <div>
          <button
            type="button"
            data-testid="match-diagnostics-btn"
            onClick={() => {
              void runMatcher();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
            <span>Find Complete or 2-Site Lab Plans</span>
          </button>
        </div>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}

      {matchResult ? (
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-extrabold text-base">
              Match Result: {matchResult.mode} (Radius {(matchResult.search_radius_m / 1000).toFixed(0)} km)
            </h2>
            {matchResult.uncovered_loinc_codes.length > 0 ? (
              <span className="px-3 py-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                Excluded / Uncovered: {matchResult.uncovered_loinc_codes.join(', ')}
              </span>
            ) : null}
          </div>

          {matchResult.single_site_plans.map((p) => (
            <div
              key={p.facility_id}
              className="rounded-xl border border-emerald-300 bg-[#ECFDF5] p-4 space-y-1"
            >
              <p className="font-extrabold text-sm text-[#047857]">
                Single-Site Plan: {p.facility_name} ({p.distance_m}m)
              </p>
              <p className="text-xs font-semibold">
                NABL Valid Tests: {p.valid_accredited_count} · Home Collection:{' '}
                {String(p.home_collection_all)} · Total ₹{(Number(p.total_price_minor) / 100).toFixed(2)}
              </p>
            </div>
          ))}

          {matchResult.two_site_split_plans.map((sp, idx) => (
            <div
              key={`split-${idx}`}
              className="rounded-xl border border-blue-300 bg-[#EFF6FF] p-4 space-y-2"
            >
              <p className="font-extrabold text-sm text-[#1D4ED8]">
                2-Site Union Plan ({sp.journeys} journeys) · Total ₹
                {(Number(sp.total_price_minor) / 100).toFixed(2)}
              </p>
              <ul className="text-xs space-y-1">
                {sp.sites.map((s) => (
                  <li key={s.facility_id}>
                    <strong>{s.facility_name}</strong> ({s.distance_m}m): {s.loinc_codes.join(', ')}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
