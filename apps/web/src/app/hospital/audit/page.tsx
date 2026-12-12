'use client';

import React, { useState } from 'react';
import { FileSearch, CheckCircle2, FileDown } from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export default function HospitalBillAuditPage() {
  const { session, activeMemberId } = useAppState();
  const [auditCaseId, setAuditCaseId] = useState<string>('');
  const [flags, setFlags] = useState<Array<{ flag_id: string; flag_type: string; variance_minor: number; resolved?: boolean }>>([]);
  const [signedReason, setSignedReason] = useState<string>('Contract price variance waived per hospital tariff schedule');
  const [exportStatus, setExportStatus] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleOpenAudit = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    setExportStatus('');
    try {
      const res = await apiFetch<{
        audit_case_id: string;
        status: string;
        flags: Array<{ flag_id: string; flag_type: string; variance_minor: number }>;
      }>('core', '/v2/audit/cases', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          facility_id: PILOT_IDS.FAC_HOSPITAL_1,
          encounter_id: generateUuid(),
          invoice_doc_id: generateUuid(),
        },
        isConfirmation: true,
      });
      setAuditCaseId(res.audit_case_id);
      setFlags(res.flags);
      setStatus('idle');
      announceAssertive(`Pre-audit case opened with ${res.flags.length} variance flag.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleResolveFlag = async (flagId: string): Promise<void> => {
    if (!auditCaseId) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('core', `/v2/audit/cases/${auditCaseId}/flags/${flagId}`, {
        method: 'PATCH',
        token: session?.accessToken ?? null,
        body: {
          resolution_status: 'RESOLVED_WAIVED',
          signed_reason: signedReason.trim(),
        },
        isConfirmation: true,
      });
      setFlags((prev) => prev.map((f) => (f.flag_id === flagId ? { ...f, resolved: true } : f)));
      setStatus('idle');
      announceAssertive('Variance flag resolved with signed audit reason.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleExportAudit = async (): Promise<void> => {
    if (!auditCaseId) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string }>('core', `/v2/audit/cases/${auditCaseId}/export`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        isConfirmation: true,
      });
      setExportStatus(`Exported Pre-Audit Bundle (${res.status})`);
      setStatus('idle');
      announceAssertive('Pre-audit package exported cleanly.');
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
            <FileSearch className="w-6 h-6" aria-hidden="true" />
            <span>Claims Pre-Audit Workbench (BILL_REVIEWER)</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-xs font-extrabold">
            Export Blocked Until Open Variance Flags Resolved
          </span>
        </div>

        <button
          type="button"
          data-testid="open-audit-case-btn"
          onClick={() => {
            void handleOpenAudit();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
        >
          Run Deterministic Bill-vs-Rx Audit
        </button>

        {flags.length > 0 ? (
          <div className="space-y-3">
            <label className="block space-y-1">
              <span className="text-xs font-bold">Signed Resolution Reason</span>
              <input
                type="text"
                value={signedReason}
                onChange={(e) => setSignedReason(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
              />
            </label>
            <ul className="space-y-2">
              {flags.map((flag) => (
                <li
                  key={flag.flag_id}
                  className="rounded-xl border border-amber-300 bg-[#FFFBEB] p-4 flex flex-wrap items-center justify-between gap-3"
                >
                  <div>
                    <p className="font-extrabold text-sm text-[#92400E]">{flag.flag_type}</p>
                    <p className="text-xs font-semibold">
                      Variance: ₹{(flag.variance_minor / 100).toFixed(2)} · Status:{' '}
                      {flag.resolved ? 'RESOLVED_WAIVED' : 'OPEN'}
                    </p>
                  </div>
                  {!flag.resolved ? (
                    <button
                      type="button"
                      onClick={() => {
                        void handleResolveFlag(flag.flag_id);
                      }}
                      className="min-h-[48px] px-4 rounded-xl bg-[#047857] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
                      <span>Sign &amp; Waive Variance</span>
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            <button
              type="button"
              onClick={() => {
                void handleExportAudit();
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <FileDown className="w-4 h-4" aria-hidden="true" />
              <span>Export Audit Bundle</span>
            </button>
          </div>
        ) : null}
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {exportStatus ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {exportStatus}
        </p>
      ) : null}
    </div>
  );
}
