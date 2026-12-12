'use client';

import React, { useState } from 'react';
import { ShieldCheck, Siren, Users, Database, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

interface SecurityIncidentState {
  incident_id: string;
  severity: string;
  detected_at: string;
  cert_in_due_at: string;
  dpbi_due_at: string;
  status: string;
  worm_object_key: string;
  worm_retain_until: string;
  cert_in_receipt_ref?: string | null;
  dpbi_receipt_ref?: string | null;
}

interface IctLogEntry {
  id: string;
  region_code: string;
  action: string;
  outcome: string;
  worm_object_key: string;
  retain_until: string;
  created_at: string;
}

export default function GovernanceOpsPage() {
  const { session } = useAppState();
  const [facilityId, setFacilityId] = useState<string>(PILOT_IDS.FAC_PHARMACY_1);
  const [kycReason, setKycReason] = useState<string>('NABL/Drug license verified against registry');
  const [nomineeGrantId, setNomineeGrantId] = useState<string>('');
  const [summaryCode, setSummaryCode] = useState<string>('SUSPECTED_UNAUTHORIZED_EXPORT');
  const [incident, setIncident] = useState<SecurityIncidentState | null>(null);
  const [certReceipt, setCertReceipt] = useState<string>('CERT-IN-2026-7712');
  const [dpbiReceipt, setDpbiReceipt] = useState<string>('DPBI-2026-8841');
  const [ictLogs, setIctLogs] = useState<IctLogEntry[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleKycDecision = async (decision: 'VERIFIED' | 'SUSPENDED'): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ facility_id: string; kyc_status: string }>(
        'core',
        `/v2/governance/kyc/${facilityId.trim()}/decision`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            decision,
            evidence_ref: 'GOV-KYC-2026-01',
            reason: kycReason.trim(),
          },
          isConfirmation: true,
        },
      );
      setMsg(`Facility ${res.facility_id.slice(0, 8)}… KYC updated → ${res.kyc_status}`);
      setStatus('idle');
      announceAssertive(`Facility KYC status updated to ${res.kyc_status}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleNomineeApprove = async (): Promise<void> => {
    if (!nomineeGrantId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ nominee_status: string; approvals: number }>(
        'core',
        `/v2/governance/nominees/${nomineeGrantId.trim()}/approve`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {},
          isConfirmation: true,
        },
      );
      setMsg(
        `DPDP §14 Nominee Grant ${nomineeGrantId.slice(0, 8)}… → ${res.nominee_status} (${res.approvals}/2 distinct Governance Ops approvals)`,
      );
      setStatus('idle');
      announceAssertive(`DPDP §14 nominee status: ${res.nominee_status}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleOpenIncident = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<SecurityIncidentState>('core', '/v2/governance/incidents', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          severity: 'CRITICAL',
          summary_code: summaryCode.trim(),
          detected_at: new Date().toISOString(),
        },
        isConfirmation: true,
      });
      setIncident(res);
      setStatus('idle');
      announceAssertive(
        'Security incident opened. Independent 6h CERT-In and 72h DPBI clocks active.',
      );
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleSubmitReceipt = async (
    regulator: 'CERT_IN' | 'DPBI' | 'DATA_PRINCIPAL_NOTICE',
  ): Promise<void> => {
    if (!incident) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{
        cert_in_receipt_ref: string | null;
        dpbi_receipt_ref: string | null;
        status: string;
      }>('core', `/v2/governance/incidents/${incident.incident_id}/receipt`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          regulator,
          receipt_ref: regulator === 'CERT_IN' ? certReceipt.trim() : dpbiReceipt.trim(),
        },
        isConfirmation: true,
      });
      setIncident((prev) =>
        prev
          ? {
              ...prev,
              cert_in_receipt_ref: res.cert_in_receipt_ref,
              dpbi_receipt_ref: res.dpbi_receipt_ref,
              status: res.status,
            }
          : prev,
      );
      setStatus('idle');
      announceAssertive(`Recorded ${regulator} regulatory receipt.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const loadIctLogs = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ logs: IctLogEntry[] }>('core', '/v2/governance/ict-logs', {
        token: session?.accessToken ?? null,
      });
      setIctLogs(res.logs);
      setStatus('idle');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#6D28D9] inline-flex items-center gap-2">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
            <span>Governance, DPDP §14 Nominee &amp; Dual-Clock Breach Console</span>
          </h1>
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            INV-10 · 6h CERT-In Clock + 72h DPBI Clock · 180-Day India WORM ICT Logs · 2-Person Nominee Signoff
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-purple-100 text-purple-900 text-xs font-extrabold">
          GOVERNANCE_OPS MFA
        </span>
      </div>

      {/* Dual-Clock Breach Console */}
      <section className="rounded-2xl border-2 border-[#DC2626] bg-[#FEF2F2] p-5 space-y-4">
        <h2 className="font-extrabold text-base text-[#991B1B] inline-flex items-center gap-2">
          <Siren className="w-5 h-5" aria-hidden="true" />
          <span>Dual-Clock Security Breach Console (6h CERT-In &amp; 72h DPBI)</span>
        </h2>

        <div className="flex flex-wrap gap-3 items-end">
          <label className="flex-1 min-w-[220px] block space-y-1">
            <span className="text-xs font-bold text-[#7F1D1D]">Incident Summary Code</span>
            <input
              type="text"
              data-testid="incident-summary-input"
              value={summaryCode}
              onChange={(e) => setSummaryCode(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-mono text-xs"
            />
          </label>
          <button
            type="button"
            data-testid="open-incident-btn"
            onClick={() => {
              void handleOpenIncident();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#991B1B] text-white font-extrabold text-sm cursor-pointer"
          >
            Open Security Incident
          </button>
        </div>

        {incident ? (
          <div
            data-testid="dual-clock-panel"
            className="rounded-2xl bg-white border border-red-200 p-4 space-y-3"
          >
            <div className="flex flex-wrap justify-between gap-2 text-xs font-bold">
              <span>Incident: {incident.incident_id}</span>
              <span className="px-2.5 py-0.5 rounded-full bg-red-100 text-red-900">
                Status: {incident.status}
              </span>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div className="rounded-xl border border-red-300 bg-[#FEF2F2] p-3 space-y-2">
                <p className="text-xs font-extrabold text-[#991B1B]">
                  CLOCK 1 · CERT-In (6 Hours Mandatory)
                </p>
                <p className="text-xs font-mono">Due: {incident.cert_in_due_at}</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="CERT-In receipt reference"
                    value={certReceipt}
                    onChange={(e) => setCertReceipt(e.target.value)}
                    className="flex-1 min-h-[48px] px-2 rounded-lg border border-red-200 bg-white font-mono text-xs"
                  />
                  <button
                    type="button"
                    data-testid="submit-cert-in-btn"
                    onClick={() => {
                      void handleSubmitReceipt('CERT_IN');
                    }}
                    className="min-h-[48px] px-3 rounded-lg bg-[#991B1B] text-white font-bold text-xs cursor-pointer"
                  >
                    File CERT-In
                  </button>
                </div>
                {incident.cert_in_receipt_ref ? (
                  <p className="text-xs font-bold text-[#047857]">
                    Receipt: {incident.cert_in_receipt_ref}
                  </p>
                ) : null}
              </div>

              <div className="rounded-xl border border-amber-300 bg-[#FFFBEB] p-3 space-y-2">
                <p className="text-xs font-extrabold text-[#92400E]">
                  CLOCK 2 · DPBI &amp; Data Principals (72 Hours Mandatory)
                </p>
                <p className="text-xs font-mono">Due: {incident.dpbi_due_at}</p>
                <div className="flex gap-2">
                  <input
                    type="text"
                    aria-label="DPBI receipt reference"
                    value={dpbiReceipt}
                    onChange={(e) => setDpbiReceipt(e.target.value)}
                    className="flex-1 min-h-[48px] px-2 rounded-lg border border-amber-300 bg-white font-mono text-xs"
                  />
                  <button
                    type="button"
                    data-testid="submit-dpbi-btn"
                    onClick={() => {
                      void handleSubmitReceipt('DPBI');
                    }}
                    className="min-h-[48px] px-3 rounded-lg bg-[#B45309] text-white font-bold text-xs cursor-pointer"
                  >
                    File DPBI
                  </button>
                </div>
                {incident.dpbi_receipt_ref ? (
                  <p className="text-xs font-bold text-[#047857]">
                    Receipt: {incident.dpbi_receipt_ref}
                  </p>
                ) : null}
              </div>
            </div>

            <p className="text-xs font-mono text-slate-600">
              India WORM Key: {incident.worm_object_key} · Retain Until: {incident.worm_retain_until}
            </p>
          </div>
        ) : null}
      </section>

      {/* KYC & 2-Person DPDP §14 Nominee Queue */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
          <h2 className="font-extrabold text-base text-[#075353]">
            Provider KYC Decision
          </h2>
          <input
            type="text"
            aria-label="Facility UUID"
            value={facilityId}
            onChange={(e) => setFacilityId(e.target.value)}
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
          />
          <input
            type="text"
            aria-label="KYC Decision Reason"
            value={kycReason}
            onChange={(e) => setKycReason(e.target.value)}
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => {
                void handleKycDecision('VERIFIED');
              }}
              className="min-h-[48px] flex-1 rounded-xl bg-[#047857] text-white font-bold text-xs cursor-pointer"
            >
              Approve KYC
            </button>
            <button
              type="button"
              onClick={() => {
                void handleKycDecision('SUSPENDED');
              }}
              className="min-h-[48px] flex-1 rounded-xl bg-[#DC2626] text-white font-bold text-xs cursor-pointer"
            >
              Suspend &amp; Unpublish
            </button>
          </div>
        </section>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
          <h2 className="font-extrabold text-base text-[#6D28D9] inline-flex items-center gap-2">
            <Users className="w-5 h-5" aria-hidden="true" />
            <span>2-Person DPDP §14 Nominee Signoff</span>
          </h2>
          <input
            type="text"
            aria-label="Nominee Grant UUID"
            data-testid="nominee-grant-id-input"
            value={nomineeGrantId}
            onChange={(e) => setNomineeGrantId(e.target.value)}
            placeholder="Dormant Nominee Grant UUID"
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
          />
          <button
            type="button"
            data-testid="approve-nominee-btn"
            onClick={() => {
              void handleNomineeApprove();
            }}
            className="min-h-[48px] w-full rounded-xl bg-[#6D28D9] text-white font-bold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Record Governance Ops Approval (Requires 2 Distinct Ops)</span>
          </button>
        </section>
      </div>

      {/* 180-Day India WORM ICT Logs */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
            <Database className="w-5 h-5" aria-hidden="true" />
            <span>180-Day India Region WORM ICT Audit Logs</span>
          </h2>
          <button
            type="button"
            data-testid="load-ict-logs-btn"
            onClick={() => {
              void loadIctLogs();
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
          >
            Fetch WORM Audit Logs
          </button>
        </div>

        {ictLogs.length > 0 ? (
          <ul className="space-y-2 text-xs">
            {ictLogs.map((log) => (
              <li
                key={log.id}
                className="rounded-xl bg-[var(--bg-subtle)] p-3 flex flex-wrap justify-between gap-2"
              >
                <span className="font-bold">
                  [{log.region_code}] {log.action} · {log.outcome}
                </span>
                <span className="font-mono text-[var(--text-secondary)]">
                  Retain until: {log.retain_until}
                </span>
              </li>
            ))}
          </ul>
        ) : null}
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
