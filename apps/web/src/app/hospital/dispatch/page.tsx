'use client';

import React, { useState } from 'react';
import { Ambulance, RefreshCw } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export default function HospitalDispatchPage() {
  const { session } = useAppState();
  const [dispatchId, setDispatchId] = useState<string>('');
  const [vehicleId, setVehicleId] = useState<string>(PILOT_IDS.VEHICLE_ALS_1);
  const [crewId, setCrewId] = useState<string>(PILOT_IDS.CREW_OWNED_1);
  const [planVersion, setPlanVersion] = useState<number>(1);
  const [annotationRev, setAnnotationRev] = useState<number>(1);
  const [fenceEpoch, setFenceEpoch] = useState<number>(1);
  const [takeoverAckRef, setTakeoverAckRef] = useState<string>('ACK-TAKEOVER-ALS-01');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [resultMsg, setResultMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleAssignPlan = async (): Promise<void> => {
    if (!dispatchId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ plan_id: string; state: string; plan_version: number }>(
        'emergency',
        `/v2/hospital/dispatch/${dispatchId.trim()}/plan`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            plan_version: planVersion,
            annotation_revision: annotationRev,
            vehicle_id: vehicleId,
            crew_id: crewId,
            receiving_site_id: PILOT_IDS.FAC_HOSPITAL_1,
            unit_code: 'CCU-01',
            fence_epoch: fenceEpoch,
            ...(takeoverAckRef.trim().length >= 4 ? { takeover_ack_ref: takeoverAckRef.trim() } : {}),
          },
          isConfirmation: true,
        },
      );
      setPlanVersion((v) => v + 1);
      setFenceEpoch((e) => e + 1);
      setResultMsg(`Dispatch Plan ${res.plan_id} active (v${res.plan_version} · ${res.state}).`);
      setStatus('idle');
      announceAssertive(`Fleet dispatch plan v${res.plan_version} assigned.`);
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
            <Ambulance className="w-6 h-6" aria-hidden="true" />
            <span>H-SOS-01 · Fleet Dispatch &amp; Controlled BLS→ALS/ICU Takeover</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            3 Partial Unique Indexes (uq_active_plan_dispatch/vehicle/crew)
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Dispatch UUID</span>
            <input
              type="text"
              value={dispatchId}
              onChange={(e) => setDispatchId(e.target.value)}
              placeholder="Merged Dispatch UUID"
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Vehicle Pool Selection</span>
            <select
              value={vehicleId}
              onChange={(e) => setVehicleId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            >
              <option value={PILOT_IDS.VEHICLE_BLS_1}>AMB-HYD-BLS-01 (OWNED BLS)</option>
              <option value={PILOT_IDS.VEHICLE_ALS_1}>AMB-HYD-ALS-01 (OWNED ALS)</option>
              <option value={PILOT_IDS.VEHICLE_ICU_PARTNER}>AMB-PRT-ICU-01 (CONTRACTED ICU)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Crew Roster</span>
            <select
              value={crewId}
              onChange={(e) => setCrewId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            >
              <option value={PILOT_IDS.CREW_OWNED_1}>Owned Crew 1 (Driver + Paramedic 1)</option>
              <option value={PILOT_IDS.CREW_OWNED_2}>Owned Crew 2 (Driver + Paramedic 2)</option>
              <option value={PILOT_IDS.CREW_PARTNER_1}>Partner Crew 1 (Contracted)</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Takeover Ack Ref (Controlled Upgrade)</span>
            <input
              type="text"
              value={takeoverAckRef}
              onChange={(e) => setTakeoverAckRef(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Plan Version / Fence Epoch</span>
            <input
              type="number"
              value={planVersion}
              onChange={(e) => setPlanVersion(Number.parseInt(e.target.value, 10) || 1)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Clinician Annotation Revision</span>
            <input
              type="number"
              value={annotationRev}
              onChange={(e) => setAnnotationRev(Number.parseInt(e.target.value, 10) || 0)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => {
            void handleAssignPlan();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" aria-hidden="true" />
          <span>Commit Atomic Fleet Plan (Fence Epoch {fenceEpoch})</span>
        </button>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {resultMsg ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {resultMsg}
        </p>
      ) : null}
    </div>
  );
}
