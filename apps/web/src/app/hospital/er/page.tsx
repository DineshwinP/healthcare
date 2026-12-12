'use client';

import React, { useState } from 'react';
import { BedDouble, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

const PILOT_BEDS = [
  { id: PILOT_IDS.BED_ICU_1, code: 'MICU-01', cls: 'MICU · Ventilator', facility: PILOT_IDS.FAC_HOSPITAL_1 },
  { id: PILOT_IDS.BED_ICU_2, code: 'MICU-02', cls: 'MICU · Ventilator', facility: PILOT_IDS.FAC_HOSPITAL_1 },
  { id: PILOT_IDS.BED_WARD_1, code: 'WARD-01', cls: 'WARD · Standard', facility: PILOT_IDS.FAC_HOSPITAL_2 },
] as const;

export default function HospitalErBedPage() {
  const { session, activeMemberId } = useAppState();
  const [sosCaseId, setSosCaseId] = useState<string>('');
  const [expectedVersion, setExpectedVersion] = useState<number>(1);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleHoldBed = async (bedId: string, facilityId: string, code: string): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ hold_id: string; status: string }>(
        'emergency',
        `/v2/beds/${bedId}/holds`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            facility_id: facilityId,
            expected_version: expectedVersion,
            ...(sosCaseId.trim() ? { sos_case_id: sosCaseId.trim() } : { patient_member_id: activeMemberId }),
          },
          isConfirmation: true,
        },
      );
      setMsg(`Atomic bed hold ${res.hold_id} acquired on ${code} (${res.status}).`);
      setStatus('idle');
      announceAssertive(`Atomic hold acquired on bed ${code}.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleAdtEvent = async (bedId: string, facilityId: string): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string }>('emergency', '/v2/hms/adt', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          event_id: generateUuid(),
          facility_id: facilityId,
          bed_id: bedId,
          hms_source_seq: Math.floor(Date.now() / 1000),
          event_type: 'ADMITTED',
          sender_signature: `HMS-SIG-${generateUuid()}`,
        },
        isConfirmation: true,
      });
      setMsg(`HMS ADT event processed → ${res.status} (Quarantines conflicting held beds).`);
      setStatus('idle');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleErAck = async (): Promise<void> => {
    if (!sosCaseId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('emergency', `/v2/sos/cases/${sosCaseId.trim()}/er-ack`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: { ack_note: 'ER receiving bay & team ready for incoming ambulance' },
        isConfirmation: true,
      });
      setMsg(`ER Handover Readback acknowledged for case ${sosCaseId.trim()}.`);
      setStatus('idle');
      announceAssertive('Hospital ER handover readback acknowledged.');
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
            <BedDouble className="w-6 h-6" aria-hidden="true" />
            <span>H-SOS-02 · Atomic Bed Board, ADT Quarantine &amp; ER Ack</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            uq_active_bed_hold (One Active Hold Per Bed)
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Optional SOS Case UUID (for Bed Hold / ER Ack)</span>
            <input
              type="text"
              value={sosCaseId}
              onChange={(e) => setSosCaseId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Expected Bed Version (CAS)</span>
            <input
              type="number"
              value={expectedVersion}
              onChange={(e) => setExpectedVersion(Number.parseInt(e.target.value, 10) || 1)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            />
          </label>
        </div>

        <button
          type="button"
          onClick={() => {
            void handleErAck();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
          <span>Acknowledge ER Handover (+30s SLA)</span>
        </button>
      </section>

      <ul className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {PILOT_BEDS.map((bed) => (
          <li
            key={bed.id}
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-3"
          >
            <div>
              <h2 className="font-extrabold text-base">{bed.code}</h2>
              <p className="text-xs font-semibold text-[var(--text-secondary)]">{bed.cls}</p>
            </div>
            <button
              type="button"
              onClick={() => {
                void handleHoldBed(bed.id, bed.facility, bed.code);
              }}
              className="min-h-[48px] w-full px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
            >
              Hold Bed (10-Min Lock)
            </button>
            <button
              type="button"
              onClick={() => {
                void handleAdtEvent(bed.id, bed.facility);
              }}
              className="min-h-[48px] w-full px-4 rounded-xl border border-amber-400 bg-[#FFFBEB] text-[#92400E] font-bold text-xs inline-flex items-center justify-center gap-1 cursor-pointer"
            >
              <AlertTriangle className="w-4 h-4" aria-hidden="true" />
              <span>Simulate HMS ADT Conflict</span>
            </button>
          </li>
        ))}
      </ul>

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
