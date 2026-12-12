'use client';

import React, { useState } from 'react';
import { Droplets, ShieldCheck, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export default function HospitalBloodSosPage() {
  const { session } = useAppState();
  const [componentType, setComponentType] = useState<'WHOLE_BLOOD' | 'PRBC' | 'SDP' | 'FFP'>('PRBC');
  const [bloodGroup, setBloodGroup] = useState<'O+' | 'O-' | 'A+' | 'B+'>('O+');
  const [unitsNeeded, setUnitsNeeded] = useState<number>(2);
  const [urgencyMode, setUrgencyMode] = useState<'STANDARD' | 'CRITICAL'>('CRITICAL');
  const [bloodCaseId, setBloodCaseId] = useState<string>('');
  const [ringKm, setRingKm] = useState<number>(5);
  const [caseStatus, setCaseStatus] = useState<string>('IDLE');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleCreateBloodCase = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ blood_case_id: string; status: string; current_ring_km: number }>(
        'emergency',
        '/v2/blood/cases',
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            facility_id: PILOT_IDS.FAC_HOSPITAL_1,
            component_type: componentType,
            blood_group: bloodGroup,
            units_needed: unitsNeeded,
            urgency_mode: urgencyMode,
          },
          isConfirmation: true,
        },
      );
      setBloodCaseId(res.blood_case_id);
      setRingKm(res.current_ring_km ?? 5);
      setCaseStatus(res.status);
      setStatus('idle');
      announceAssertive('Blood SOS draft created. Awaiting Blood Officer verification.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleVerifyBroadcast = async (): Promise<void> => {
    if (!bloodCaseId) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string; current_ring_km: number }>(
        'emergency',
        `/v2/blood/cases/${bloodCaseId}/verify`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: { verified_hours: 12 },
          isConfirmation: true,
        },
      );
      setCaseStatus(res.status);
      setRingKm(res.current_ring_km);
      setStatus('idle');
      announceAssertive(`Blood SOS verified & broadcasting at ${res.current_ring_km}km ring.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleCloseBloodCase = async (): Promise<void> => {
    if (!bloodCaseId) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string }>(
        'emergency',
        `/v2/blood/cases/${bloodCaseId}/close`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: { reason: 'FULFILLED_AND_RESERVED' },
          isConfirmation: true,
        },
      );
      setCaseStatus(res.status);
      setStatus('idle');
      announceAssertive('Blood SOS closed. Masked bridges and donor alerts terminated in < 3s.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <section className="rounded-2xl border border-red-300 bg-[#FEF2F2] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-black text-[#991B1B] inline-flex items-center gap-2">
            <Droplets className="w-6 h-6" aria-hidden="true" />
            <span>Verified Blood / SDP Concentric Ring Lifeline</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-white text-[#991B1B] border border-red-300 text-xs font-extrabold">
            0/5/10/15m → 5/10/15/20km · &lt;3s Closure Fan-Out
          </span>
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <select
            aria-label="Blood component"
            value={componentType}
            onChange={(e) => setComponentType(e.target.value as 'WHOLE_BLOOD' | 'PRBC' | 'SDP' | 'FFP')}
            className="min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-bold text-sm"
          >
            <option value="PRBC">PRBC</option>
            <option value="WHOLE_BLOOD">WHOLE_BLOOD</option>
            <option value="SDP">SDP (Platelets)</option>
            <option value="FFP">FFP</option>
          </select>
          <select
            aria-label="Blood group"
            value={bloodGroup}
            onChange={(e) => setBloodGroup(e.target.value as 'O+' | 'O-' | 'A+' | 'B+')}
            className="min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-bold text-sm"
          >
            <option value="O+">O+</option>
            <option value="O-">O-</option>
            <option value="A+">A+</option>
            <option value="B+">B+</option>
          </select>
          <input
            type="number"
            aria-label="Units needed"
            value={unitsNeeded}
            onChange={(e) => setUnitsNeeded(Number.parseInt(e.target.value, 10) || 1)}
            className="min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-bold text-sm"
          />
          <select
            aria-label="Urgency mode"
            value={urgencyMode}
            onChange={(e) => setUrgencyMode(e.target.value as 'STANDARD' | 'CRITICAL')}
            className="min-h-[48px] px-3 rounded-xl border border-red-200 bg-white font-bold text-sm"
          >
            <option value="CRITICAL">CRITICAL</option>
            <option value="STANDARD">STANDARD</option>
          </select>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void handleCreateBloodCase();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#991B1B] text-white font-bold text-sm cursor-pointer"
          >
            Create Blood Request
          </button>
          <button
            type="button"
            disabled={!bloodCaseId}
            onClick={() => {
              void handleVerifyBroadcast();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] disabled:opacity-40 text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Officer Verify &amp; Broadcast</span>
          </button>
          <button
            type="button"
            disabled={!bloodCaseId}
            onClick={() => {
              void handleCloseBloodCase();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#047857] disabled:opacity-40 text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Confirm Reserve &amp; Close (&lt;3s)</span>
          </button>
        </div>

        {bloodCaseId ? (
          <div className="rounded-xl bg-white p-4 border border-red-200 flex flex-wrap items-center justify-between gap-2 text-sm font-bold">
            <span>Case: {bloodCaseId.slice(0, 8)}… · Status: {caseStatus}</span>
            <span className="px-3 py-1 rounded-full bg-red-100 text-red-900">
              Active Ring: {ringKm} km
            </span>
          </div>
        ) : null}
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
    </div>
  );
}
