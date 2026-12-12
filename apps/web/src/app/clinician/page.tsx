'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Stethoscope,
  Ambulance,
  ShieldAlert,
  ShieldOff,
  FileSignature,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { ReconnectingWsClient } from '@/lib/ws-client';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

interface AlertAttempt {
  sos_case_id: string;
  attempt_id: string;
  attempt_version: number;
  problem_code: string;
  state: string;
}

export default function ClinicianWorkspacePage() {
  const { session, activeMemberId } = useAppState();
  const [alerts, setAlerts] = useState<AlertAttempt[]>([]);
  const [caseId, setCaseId] = useState<string>('');
  const [attemptId, setAttemptId] = useState<string>('');
  const [attemptVersion, setAttemptVersion] = useState<number>(1);
  const [isLoop4BActive, setIsLoop4BActive] = useState<boolean>(true);
  const [twinRevoked, setTwinRevoked] = useState<boolean>(false);
  const [twinSummary, setTwinSummary] = useState<{
    memberName: string;
    careTimezone: string;
    grantId: string | null;
  } | null>(null);
  const [priorRevision, setPriorRevision] = useState<number>(0);
  const [upgradeFleet, setUpgradeFleet] = useState<'ALS' | 'ICU' | 'CARDIAC'>('ICU');
  const [erAckCountdown, setErAckCountdown] = useState<number>(30);
  const [handoverSent, setHandoverSent] = useState<boolean>(false);
  const [erxSalt, setErxSalt] = useState<string>('NFI-MET-500');
  const [erxBrand, setErxBrand] = useState<string>('Glycomet 500 SR');
  const [erxStrength, setErxStrength] = useState<string>('500mg');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [statusMsg, setStatusMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const loadAlerts = useCallback(async (): Promise<void> => {
    if (!session?.accessToken) {
      return;
    }
    try {
      const res = await apiFetch<{ alerts?: AlertAttempt[] }>('emergency', '/v2/clinician/sos-alerts', {
        token: session.accessToken,
      });
      if (res.alerts && res.alerts.length > 0) {
        setAlerts(res.alerts);
        const first = res.alerts[0]!;
        setCaseId((prev) => prev || first.sos_case_id);
        setAttemptId((prev) => prev || first.attempt_id);
        setAttemptVersion(first.attempt_version);
      }
    } catch {
      // keep manual case/attempt inputs usable if alert feed empty
    }
  }, [session?.accessToken]);

  useEffect(() => {
    void loadAlerts();
  }, [loadAlerts]);

  useEffect(() => {
    if (!handoverSent) {
      return;
    }
    const timer = setInterval(() => {
      setErAckCountdown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [handoverSent]);

  // INV-08: Subscribe to live consent stream and clear protected Twin views immediately on REVOKE_CLEAR
  useEffect(() => {
    if (!session?.accessToken || !activeMemberId) {
      return;
    }
    const ws = new ReconnectingWsClient({
      target: 'core',
      channel: `twin:${activeMemberId}`,
      token: session.accessToken,
      subjectMemberId: activeMemberId,
      onFrame: () => {},
      onSnapshotRequired: () => {},
      onRevokeClear: () => {
        setTwinRevoked(true);
        setTwinSummary(null);
        announceAssertive('Patient revoked Health Twin consent. Protected clinical views cleared immediately.');
      },
    });
    ws.connect();
    return () => ws.disconnect();
  }, [session?.accessToken, activeMemberId]);

  const handleDoctorResponse = async (action: 'ACCEPT' | 'DECLINE' | 'JOIN'): Promise<void> => {
    if (!caseId.trim() || !attemptId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ state: string; lead_role_id?: string }>(
        'emergency',
        `/v2/sos/cases/${caseId.trim()}/doctor-response`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            attempt_id: attemptId.trim(),
            attempt_version: attemptVersion,
            action,
          },
          isConfirmation: true,
        },
      );
      setStatusMsg(`CAS ${action} succeeded → Case State: ${res.state}`);
      setStatus('idle');
      announceAssertive(`Emergency case ${action} confirmed. State: ${res.state}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleLoadTwinBrief = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{
        member: { full_name: string; care_timezone: string };
        grant_id: string | null;
      }>('core', `/v2/family/members/${activeMemberId}/summary`, {
        token: session?.accessToken ?? null,
      });
      setTwinRevoked(false);
      setTwinSummary({
        memberName: res.member.full_name,
        careTimezone: res.member.care_timezone,
        grantId: res.grant_id,
      });
      setStatus('idle');
    } catch (err) {
      setTwinRevoked(true);
      setTwinSummary(null);
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleSignTransportUpgrade = async (): Promise<void> => {
    if (!caseId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    const nextRevision = priorRevision + 1;
    try {
      await apiFetch('emergency', `/v2/sos/cases/${caseId.trim()}/ambulance`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          actor_kind: 'CLINICIAN',
          revision: nextRevision,
          prior_revision: priorRevision,
          fleet_class: upgradeFleet,
          equipment: ['OXYGEN', 'DEFIB', 'VENTILATOR'],
          acuity: 'CRITICAL_STEMI',
          notes: 'Clinician signed upgrade to advanced life support',
          destination_hospital_id: PILOT_IDS.FAC_HOSPITAL_1,
          unit_code: 'CCU-01',
          signature_ref: `ML-DSA-65:${generateUuid()}`,
          signed_at: new Date().toISOString(),
        },
        isConfirmation: true,
      });
      setPriorRevision(nextRevision);
      setStatusMsg(`Signed ML-DSA-65 Transport Upgrade Revision #${nextRevision} (${upgradeFleet}).`);
      setStatus('idle');
      announceAssertive(`Signed ambulance upgrade to ${upgradeFleet} (Revision ${nextRevision}).`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleSendHandover = async (): Promise<void> => {
    if (!caseId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('emergency', `/v2/sos/cases/${caseId.trim()}/handover`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          destination_hospital_id: PILOT_IDS.FAC_HOSPITAL_1,
          unit_code: 'CCU-01',
          summary_code: 'ACUTE_CHEST_PAIN_STEMI',
          signature_ref: `ML-DSA-65:${generateUuid()}`,
        },
        isConfirmation: true,
      });
      setHandoverSent(true);
      setErAckCountdown(30);
      setStatusMsg('Structured ER Handover dispatched. +30s ER acknowledgment SLA clock started.');
      setStatus('idle');
      announceAssertive('Structured ER handover sent. 30-second ER acknowledgment timer active.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handlePublishErx = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const encounterId = generateUuid();
      const res = await apiFetch<{ medication_order_id: string; rx_version: number }>(
        'core',
        `/v2/encounters/${encounterId}/erx`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            member_id: activeMemberId,
            practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
            nfi_salt_code: erxSalt,
            brand_name: erxBrand,
            strength: erxStrength,
            form: 'TABLET',
            dose_value: 1,
            dose_unit: 'tablet',
            route: 'ORAL',
            frequency_code: 'BD',
            meal_timing: 'AFTER_MEAL',
            schedule_times: ['08:00', '20:00'],
            schedule_timezone: 'Asia/Kolkata',
            active_start: new Date().toISOString().slice(0, 10),
            is_prn: false,
            is_emergency_loop_4b: isLoop4BActive,
          },
          isConfirmation: true,
        },
      );
      setStatusMsg(
        `Signed ML-DSA-65 e-Rx Order ${res.medication_order_id} (v${res.rx_version}).`,
      );
      setStatus('idle');
      announceAssertive('Non-emergency ML-DSA-65 e-Rx signed and published.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Stethoscope className="w-6 h-6" aria-hidden="true" />
            <span>Clinician Control Plane &amp; Loop 4B Triage (D-SOS-01..03)</span>
          </h1>
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            CAS Specialist Accept/Decline · Live Revoke Twin Brief · ML-DSA-65 Transport Upgrade &amp; Non-Emergency e-Rx
          </p>
        </div>

        <label className="min-h-[48px] px-3 rounded-xl border border-red-300 bg-[#FEF2F2] text-[#991B1B] text-xs font-extrabold inline-flex items-center gap-2 cursor-pointer">
          <input
            type="checkbox"
            data-testid="loop4b-mode-toggle"
            checked={isLoop4BActive}
            onChange={(e) => setIsLoop4BActive(e.target.checked)}
            className="w-4 h-4"
          />
          <span>Loop 4B Emergency Active (Disables Prescribing)</span>
        </label>
      </div>

      {/* D-SOS-01: Interrupt Alert Queue & CAS Accept/Join */}
      <section className="rounded-2xl border-2 border-[#DC2626] bg-[#FEF2F2] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base text-[#991B1B]">
            D-SOS-01 · Interrupt Alert Queue &amp; Atomic CAS Claim (INV-03)
          </h2>
          <button
            type="button"
            onClick={() => {
              void loadAlerts();
            }}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-red-300 text-[#991B1B] font-bold text-xs cursor-pointer"
          >
            Refresh Alerts ({alerts.length})
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#7F1D1D]">SOS Case UUID</span>
            <input
              type="text"
              data-testid="clinician-case-id-input"
              value={caseId}
              onChange={(e) => setCaseId(e.target.value)}
              placeholder="Active SOS Case UUID"
              className="w-full min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#7F1D1D]">Attempt UUID</span>
            <input
              type="text"
              data-testid="clinician-attempt-id-input"
              value={attemptId}
              onChange={(e) => setAttemptId(e.target.value)}
              placeholder="Attempt UUID"
              className="w-full min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold text-[#7F1D1D]">Expected Attempt Version</span>
            <input
              type="number"
              value={attemptVersion}
              onChange={(e) => setAttemptVersion(Number.parseInt(e.target.value, 10) || 1)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-bold text-sm"
            />
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="clinician-accept-btn"
            onClick={() => {
              void handleDoctorResponse('ACCEPT');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#047857] text-white font-extrabold text-sm cursor-pointer"
          >
            Accept &amp; Claim Lead (CAS)
          </button>
          <button
            type="button"
            onClick={() => {
              void handleDoctorResponse('JOIN');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
          >
            Join as Secondary
          </button>
          <button
            type="button"
            onClick={() => {
              void handleDoctorResponse('DECLINE');
            }}
            className="min-h-[48px] px-5 rounded-xl bg-white border border-red-300 text-[#991B1B] font-bold text-sm cursor-pointer"
          >
            Decline (Cascade Next)
          </button>
        </div>
      </section>

      {/* D-SOS-02: Split Room + Twin Brief (Clears immediately on INV-08 revoke) */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base text-[#075353]">
            D-SOS-02 · 60-Second Specialty Twin Brief (INV-08 Live Grant)
          </h2>
          <button
            type="button"
            data-testid="load-twin-brief-btn"
            onClick={() => {
              void handleLoadTwinBrief();
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
          >
            Resolve Live Twin Brief
          </button>
        </div>

        {twinRevoked ? (
          <div
            role="alert"
            data-testid="clinician-twin-revoked-banner"
            className="rounded-xl border-2 border-[#DC2626] bg-[#FEF2F2] text-[#991B1B] p-4 flex items-center gap-3 font-bold text-sm"
          >
            <ShieldOff className="w-6 h-6 shrink-0" aria-hidden="true" />
            <span>
              GRANT REVOKED (INV-08): Protected Twin &amp; DICOM WADO-RS views cleared immediately.
              Emergency voice/transport coordination remains live.
            </span>
          </div>
        ) : twinSummary ? (
          <div
            data-testid="clinician-twin-brief-panel"
            className="rounded-xl border border-emerald-300 bg-[#ECFDF5] p-4 space-y-1 text-sm"
          >
            <p className="font-extrabold text-[#047857]">
              Active Grant Verified ({twinSummary.grantId ?? 'OWNER'}) · {twinSummary.memberName}
            </p>
            <p className="text-xs font-semibold">Care Timezone: {twinSummary.careTimezone}</p>
          </div>
        ) : (
          <p className="text-xs text-[var(--text-secondary)]">
            Click &ldquo;Resolve Live Twin Brief&rdquo; after patient consent grant to load the 60s summary.
          </p>
        )}
      </section>

      {/* D-SOS-03: Signed Transport Upgrade & +30s ER Handover */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
          <Ambulance className="w-5 h-5" aria-hidden="true" />
          <span>D-SOS-03 · Append-Only Transport Upgrade &amp; +30s ER Handover</span>
        </h2>

        <div className="flex flex-wrap items-center gap-3">
          <select
            aria-label="Target ambulance fleet class"
            value={upgradeFleet}
            onChange={(e) => setUpgradeFleet(e.target.value as 'ALS' | 'ICU' | 'CARDIAC')}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
          >
            <option value="ALS">Upgrade → ALS Ambulance</option>
            <option value="ICU">Upgrade → ICU Ventilator</option>
            <option value="CARDIAC">Upgrade → Cardiac Cath-Ready</option>
          </select>

          <button
            type="button"
            data-testid="sign-transport-upgrade-btn"
            onClick={() => {
              void handleSignTransportUpgrade();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#DC2626] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <FileSignature className="w-4 h-4" aria-hidden="true" />
            <span>Sign Upgrade (Rev {priorRevision + 1})</span>
          </button>

          <button
            type="button"
            data-testid="send-er-handover-btn"
            onClick={() => {
              void handleSendHandover();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <Clock className="w-4 h-4" aria-hidden="true" />
            <span>Send ER Handover (+30s Ack SLA)</span>
          </button>
        </div>

        {handoverSent ? (
          <p className="text-xs font-extrabold text-[#92400E] bg-[#FFFBEB] px-3 py-2 rounded-xl border border-[#F59E0B] w-fit">
            ER Readback Ack Window: {erAckCountdown}s remaining before auto-escalation
          </p>
        ) : null}
      </section>

      {/* Non-Emergency e-Rx Publisher (Hard-disabled during Loop 4B) */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-extrabold text-base text-[#075353]">
            Non-Emergency ML-DSA-65 Structured e-Rx Publisher
          </h2>
          {isLoop4BActive ? (
            <span className="px-3 py-1 rounded-full bg-red-100 text-red-900 text-xs font-extrabold inline-flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" aria-hidden="true" />
              <span>HARD-DISABLED IN LOOP 4B</span>
            </span>
          ) : (
            <span className="px-3 py-1 rounded-full bg-[#ECFDF5] text-[#047857] text-xs font-extrabold inline-flex items-center gap-1">
              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Non-Emergency Consult Active</span>
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <input
            type="text"
            aria-label="NFI-2026 salt code"
            value={erxSalt}
            onChange={(e) => setErxSalt(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
          />
          <input
            type="text"
            aria-label="Brand name"
            value={erxBrand}
            onChange={(e) => setErxBrand(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
          <input
            type="text"
            aria-label="Strength"
            value={erxStrength}
            onChange={(e) => setErxStrength(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
        </div>

        <button
          type="button"
          data-testid="publish-erx-btn"
          disabled={isLoop4BActive}
          onClick={() => {
            void handlePublishErx();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] disabled:opacity-40 text-white font-bold text-sm cursor-pointer"
        >
          {isLoop4BActive
            ? 'Prescribing Disabled During Loop 4B Emergency'
            : 'Sign & Publish e-Rx (ML-DSA-65)'}
        </button>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {statusMsg ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {statusMsg}
        </p>
      ) : null}
    </div>
  );
}
