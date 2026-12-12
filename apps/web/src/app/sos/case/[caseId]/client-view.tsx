'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ambulance,
  Stethoscope,
  Video,
  Mic,
  PhoneCall,
  ShieldCheck,
  ShieldOff,
  RefreshCw,
} from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { ReconnectingWsClient } from '@/lib/ws-client';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS, type SosCaseSnapshot } from '@/lib/types';

export function SosCaseClientView({ caseId }: { caseId: string }) {
  const { session } = useAppState();
  const [caseReceipt, setCaseReceipt] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<SosCaseSnapshot | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'success'>('loading');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [elapsedSec, setElapsedSec] = useState<number>(1);
  const [mediaMode, setMediaMode] = useState<'VIDEO' | 'AUDIO' | 'PSTN_BRIDGE'>('VIDEO');
  const [twinShared, setTwinShared] = useState<boolean>(false);
  const [activeGrantId, setActiveGrantId] = useState<string | null>(null);
  const [wsStatus, setWsStatus] = useState<string>('CONNECTING');
  const prevOwnerRef = useRef<string | null>(null);
  const prevStateRef = useRef<string | null>(null);

  useEffect(() => {
    try {
      const stored = window.sessionStorage.getItem(`aarogyatwin.sos.receipt.${caseId}`);
      if (stored) {
        setCaseReceipt(stored);
      }
    } catch {
      // ignore storage failure
    }
  }, [caseId]);

  const fetchSnapshot = useCallback(async (): Promise<void> => {
    try {
      const data = await apiFetch<SosCaseSnapshot>('emergency', `/v2/sos/cases/${caseId}`, {
        token: session?.accessToken ?? null,
        caseReceipt,
      });

      setSnapshot((prev) => {
        if (
          prev &&
          prev.cursor !== undefined &&
          data.cursor !== undefined &&
          data.cursor < prev.cursor
        ) {
          return prev;
        }
        return data;
      });

      const ownerKey = data.lead_role_id ?? (data.has_lead ? 'LEAD_ASSIGNED' : null);
      if (ownerKey !== prevOwnerRef.current || data.state !== prevStateRef.current) {
        prevOwnerRef.current = ownerKey;
        prevStateRef.current = data.state;
        announceAssertive(
          `Emergency case state updated: ${data.state}. Clinical owner: ${
            ownerKey ? 'Specialist Assigned' : 'Awaiting Specialist / Supervisor Escalation'
          }. Ambulance status: ${data.ambulance_state ?? 'REQUESTED'}.`,
        );
      }
      if (data.grant_id !== undefined) {
        setActiveGrantId(data.grant_id);
        setTwinShared(Boolean(data.grant_active));
      }
      setStatus('success');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  }, [caseId, session?.accessToken, caseReceipt]);

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  useEffect(() => {
    const timer = setInterval(() => {
      setElapsedSec((s) => (s < 60 ? s + 1 : 60));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const ws = new ReconnectingWsClient({
      target: 'emergency',
      channel: `sos:${caseId}`,
      token: session?.accessToken ?? null,
      initialCursor: snapshot?.cursor ?? 0,
      onFrame: () => {
        void fetchSnapshot();
      },
      onSnapshotRequired: () => {
        void fetchSnapshot();
      },
      onRevokeClear: () => {
        setTwinShared(false);
        setActiveGrantId(null);
        announceAssertive(
          'Health Twin consent revoked immediately. Doctor Twin views cleared; ambulance transport continues.',
        );
      },
      onStatusChange: (next) => setWsStatus(next),
    });
    ws.connect();
    return () => ws.disconnect();
  }, [caseId, session?.accessToken, fetchSnapshot, snapshot?.cursor]);

  const handleToggleTwinConsent = async (): Promise<void> => {
    try {
      if (!twinShared) {
        const res = await apiFetch<{ grant_id?: string }>(
          'emergency',
          `/v2/sos/cases/${caseId}/consent-share`,
          {
            method: 'POST',
            token: session?.accessToken ?? null,
            caseReceipt,
            body: {
              mode: 'GRANT',
              practitioner_role_id: snapshot?.lead_role_id ?? PILOT_IDS.PRACT_ROLE_1,
              encounter_id: generateUuid(),
              scopes: ['VIEW', 'EMERGENCY_SHARE'],
              expires_at: new Date(Date.now() + 3600_000).toISOString(),
            },
            isConfirmation: true,
          },
        );
        setActiveGrantId(res.grant_id ?? generateUuid());
        setTwinShared(true);
        announceAssertive('Health Twin 60-minute emergency grant activated for lead specialist.');
      } else {
        const grantId = activeGrantId ?? generateUuid();
        await apiFetch('emergency', `/v2/sos/cases/${caseId}/consent-share`, {
          method: 'POST',
          token: session?.accessToken ?? null,
          caseReceipt,
          body: {
            mode: 'REVOKE',
            grant_id: grantId,
          },
          isConfirmation: true,
        });
        setTwinShared(false);
        setActiveGrantId(null);
        announceAssertive(
          'Health Twin access revoked immediately (INV-08). Ambulance dispatch remains live.',
        );
      }
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="rounded-2xl border-2 border-[#F87171] bg-[#FEF2F2] p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <span className="px-3 py-1 rounded-full bg-[#991B1B] text-white text-xs font-extrabold">
            P-SOS-03 · LIVE LOOP 4B RESCUE · CASE {caseId.slice(0, 8)}
          </span>
          <h1 className="text-xl font-black text-[#991B1B]">
            Parallel Ambulance &amp; Specialist Coordination
          </h1>
          <p className="text-xs font-semibold text-[#7F1D1D]">
            WebSocket: {wsStatus} · Monotonic Cursor: {snapshot?.cursor ?? 0} · Problem:{' '}
            {snapshot?.confirmed_problem_code ?? 'Emergency'}
          </p>
        </div>
        <button
          type="button"
          data-testid="refresh-case-snapshot-btn"
          onClick={() => {
            void fetchSnapshot();
          }}
          className="min-h-[48px] px-4 rounded-xl bg-white border border-red-300 text-[#991B1B] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Sync Snapshot</span>
        </button>
      </div>

      <StateBoundary
        status={status}
        error={errorObj}
        onRetry={() => {
          setStatus('loading');
          void fetchSnapshot();
        }}
      >
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Track A: Ambulance & Bed (INV-02 Independent) */}
          <section
            data-testid="track-a-ambulance"
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-sm inline-flex items-center gap-2 text-[#047857]">
                <Ambulance className="w-5 h-5" aria-hidden="true" />
                <span>TRACK A · AMBULANCE &amp; BED</span>
              </h2>
              <span className="px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#047857] text-xs font-extrabold">
                {snapshot?.ambulance_state ?? 'REQUESTED'}
              </span>
            </div>
            <p className="text-2xl font-black text-[#0F172A] tabular-nums">{elapsedSec}s</p>
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              Fleet Class: {snapshot?.fleet_class ?? 'BLS / Auto-Escalatable'} · Bed Status:{' '}
              {snapshot?.bed_status ?? 'PARALLEL SEARCH ACTIVE'}
            </p>
            <p className="text-xs font-bold text-[#047857]">
              INV-02 Guarantee: Transport never blocks on doctor acceptance or Family Twin consent.
            </p>
          </section>

          {/* Track B: Specialist 15s / 20s / 60s Escalation */}
          <section
            data-testid="track-b-specialist"
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-sm inline-flex items-center gap-2 text-[#0B6E6E]">
                <Stethoscope className="w-5 h-5" aria-hidden="true" />
                <span>TRACK B · SPECIALIST LEAD</span>
              </h2>
              <span
                data-testid="case-state-badge"
                className="px-2.5 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold"
              >
                {snapshot?.state ?? 'ALERTING'}
              </span>
            </div>
            <p className="text-2xl font-black text-[#0F172A] tabular-nums">
              {elapsedSec}s / 60s SLA
            </p>
            <p className="text-xs font-semibold text-[var(--text-secondary)]">
              15s Masked Ring → 20s Auto-Cascade → 60s Supervisor Takeover · Supervised:{' '}
              {snapshot?.is_supervised ? 'YES' : 'NO'}
            </p>
            <p data-testid="case-lead-owner" className="text-xs font-bold text-[#075353]">
              Current Owner:{' '}
              {snapshot?.lead_role_id
                ? `Specialist ${snapshot.lead_role_id.slice(0, 8)}…`
                : snapshot?.has_lead
                  ? 'Verified Lead Specialist Assigned'
                  : 'Routing to On-Duty Roster'}
            </p>
          </section>
        </div>

        {/* Media Fallback Controls */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
          <h2 className="font-extrabold text-sm">Media Bridge &amp; Fallback Mode</h2>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={() => {
                setMediaMode('VIDEO');
                announceAssertive('Switched emergency room mode to Live Video.');
              }}
              className={`min-h-[48px] flex-1 px-4 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer ${
                mediaMode === 'VIDEO'
                  ? 'bg-[#0B6E6E] text-white'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border)]'
              }`}
            >
              <Video className="w-4 h-4" aria-hidden="true" />
              <span>Live Video ({snapshot?.room_ref ?? 'LiveKit'})</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaMode('AUDIO');
                announceAssertive('Switched to low-bandwidth Audio Only mode.');
              }}
              className={`min-h-[48px] flex-1 px-4 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer ${
                mediaMode === 'AUDIO'
                  ? 'bg-[#0B6E6E] text-white'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border)]'
              }`}
            >
              <Mic className="w-4 h-4" aria-hidden="true" />
              <span>Audio Fallback</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMediaMode('PSTN_BRIDGE');
                announceAssertive('Switched to Masked PSTN Telephony Bridge.');
              }}
              className={`min-h-[48px] flex-1 px-4 rounded-xl font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer ${
                mediaMode === 'PSTN_BRIDGE'
                  ? 'bg-[#0B6E6E] text-white'
                  : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border)]'
              }`}
            >
              <PhoneCall className="w-4 h-4" aria-hidden="true" />
              <span>Masked PSTN Call</span>
            </button>
          </div>
        </section>

        {/* One-Tap Twin Consent Grant / Instant Revoke */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="font-extrabold text-sm">
              Share Family Health Twin with Emergency Specialist (INV-08)
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {twinShared
                ? 'Active 60-minute scoped grant. Revoking clears clinician Twin & DICOM screens immediately while ambulance continues.'
                : 'Currently unshared. Emergency ambulance and clinician triage continue without Twin access.'}
            </p>
          </div>
          <button
            type="button"
            data-testid="toggle-sos-twin-consent-btn"
            onClick={() => {
              void handleToggleTwinConsent();
            }}
            className={`min-h-[48px] px-5 rounded-xl font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer ${
              twinShared
                ? 'bg-[#DC2626] hover:bg-[#991B1B] text-white'
                : 'bg-[#0B6E6E] hover:bg-[#075353] text-white'
            }`}
          >
            {twinShared ? (
              <>
                <ShieldOff className="w-4 h-4" aria-hidden="true" />
                <span>Revoke Twin Access Immediately</span>
              </>
            ) : (
              <>
                <ShieldCheck className="w-4 h-4" aria-hidden="true" />
                <span>Grant 60-Min Twin Access</span>
              </>
            )}
          </button>
        </section>
      </StateBoundary>
    </div>
  );
}
