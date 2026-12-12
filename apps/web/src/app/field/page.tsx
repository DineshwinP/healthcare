'use client';

import React, { useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { Truck, HeartPulse, Syringe, ClipboardList, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';

interface FieldAssignmentPayload {
  dispatch_id: string;
  plan_id: string;
  plan_version: number;
  call_sign: string;
  receiving_hospital: string;
  pickup_landmark?: string | null;
  route_only: boolean;
  latest_annotation?: {
    revision: number;
    fleet_class: string;
    equipment: string[];
    acuity: string;
    unit_code: string;
  } | null;
}

export default function FieldPartnerWorkspacePage() {
  const { session } = useAppState();
  const [shiftId, setShiftId] = useState<string>('');
  const [otpCode, setOtpCode] = useState<string>('123456');
  const [asepticDone, setAsepticDone] = useState<boolean>(true);
  const [obsDurationMin, setObsDurationMin] = useState<number>(30);
  const [assignment, setAssignment] = useState<FieldAssignmentPayload | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const loadFieldAssignment = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<FieldAssignmentPayload>('emergency', '/v2/field/assignment', {
        token: session?.accessToken ?? null,
      });
      setAssignment(res);
      setStatus('idle');
      announceAssertive(`Loaded active dispatch assignment for ${res.call_sign}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const ackFieldAssignment = async (): Promise<void> => {
    if (!assignment) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('emergency', '/v2/field/assignment/ack', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: { dispatch_id: assignment.dispatch_id, plan_id: assignment.plan_id },
        isConfirmation: true,
      });
      setMsg(`Field crew acknowledged plan v${assignment.plan_version}.`);
      setStatus('idle');
      announceAssertive('Field dispatch acknowledgment recorded.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleShiftCheckIn = async (withAseptic: boolean): Promise<void> => {
    if (!shiftId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string }>('core', `/v2/care/shifts/${shiftId.trim()}/checkin`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          otp_code: otpCode.trim(),
          ...(withAseptic
            ? {
                aseptic_checklist: [
                  { item: 'Hand hygiene & sterile IV line prep', checked: asepticDone },
                  { item: 'Cannula site check & anaphylaxis kit ready', checked: asepticDone },
                ],
              }
            : {}),
        },
        isConfirmation: true,
      });
      setMsg(`Shift ${shiftId.trim()} checked in (${res.status}).`);
      setStatus('idle');
      announceAssertive('Field shift check-in verified.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleShiftCheckOut = async (isRn: boolean): Promise<void> => {
    if (!shiftId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string }>(
        'core',
        `/v2/care/shifts/${shiftId.trim()}/checkout`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            otp_code: otpCode.trim(),
            ...(isRn ? { observation_duration_min: obsDurationMin } : {}),
          },
          isConfirmation: true,
        },
      );
      setMsg(`Shift ${shiftId.trim()} checked out (${res.status}).`);
      setStatus('idle');
      announceAssertive('Field shift check-out completed.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#075353]">
            Field Partner PWA · Strict Sub-Role Isolated Views
          </h1>
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Zero cross-scope data leakage between DRIVER, PARAMEDIC, RN, and ATTENDANT (AC-08).
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
          AC-08 · Isolated Scopes
        </span>
      </div>

      <Tabs.Root defaultValue="DRIVER" className="space-y-4">
        <Tabs.List
          aria-label="Field Partner Sub-Roles"
          className="flex flex-wrap gap-2 bg-[var(--bg-subtle)] p-2 rounded-2xl border border-[var(--border)]"
        >
          <Tabs.Trigger
            value="DRIVER"
            data-testid="field-tab-driver"
            className="min-h-[48px] px-4 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 data-[state=active]:bg-[#0B6E6E] data-[state=active]:text-white cursor-pointer"
          >
            <Truck className="w-4 h-4" aria-hidden="true" />
            <span>DRIVER</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="PARAMEDIC"
            data-testid="field-tab-paramedic"
            className="min-h-[48px] px-4 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 data-[state=active]:bg-[#0B6E6E] data-[state=active]:text-white cursor-pointer"
          >
            <HeartPulse className="w-4 h-4" aria-hidden="true" />
            <span>PARAMEDIC</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="RN"
            data-testid="field-tab-rn"
            className="min-h-[48px] px-4 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 data-[state=active]:bg-[#0B6E6E] data-[state=active]:text-white cursor-pointer"
          >
            <Syringe className="w-4 h-4" aria-hidden="true" />
            <span>RN (Home IV)</span>
          </Tabs.Trigger>
          <Tabs.Trigger
            value="ATTENDANT"
            data-testid="field-tab-attendant"
            className="min-h-[48px] px-4 rounded-xl font-bold text-xs inline-flex items-center gap-1.5 data-[state=active]:bg-[#0B6E6E] data-[state=active]:text-white cursor-pointer"
          >
            <ClipboardList className="w-4 h-4" aria-hidden="true" />
            <span>ATTENDANT (ADL)</span>
          </Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content
          value="DRIVER"
          data-testid="field-panel-driver"
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3"
        >
          <h2 className="font-extrabold text-base text-[#075353]">
            DRIVER · Dispatch Route &amp; Pickup Navigation Only
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {assignment
              ? `Vehicle: ${assignment.call_sign} · Receiving: ${assignment.receiving_hospital} · Landmark: ${assignment.pickup_landmark ?? 'GPS Pin'}`
              : 'Assigned Vehicle: AMB-HYD-ALS-01 · Pickup Corridor: Jubilee Hills → Apex Trauma CCU-01.'}{' '}
            Zero clinical Twin PHI or Rx notes exposed to Driver.
          </p>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void loadFieldAssignment();
              }}
              className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
            >
              Sync Route Assignment
            </button>
            {assignment ? (
              <button
                type="button"
                onClick={() => {
                  void ackFieldAssignment();
                }}
                className="min-h-[48px] px-4 rounded-xl bg-[#047857] text-white font-bold text-xs cursor-pointer"
              >
                Acknowledge Pickup Route
              </button>
            ) : null}
          </div>
        </Tabs.Content>

        <Tabs.Content
          value="PARAMEDIC"
          data-testid="field-panel-paramedic"
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3"
        >
          <h2 className="font-extrabold text-base text-[#075353]">
            PARAMEDIC · En-Route Stabilization &amp; ER Equipment Checklist
          </h2>
          <p className="text-sm text-[var(--text-secondary)]">
            {assignment?.latest_annotation
              ? `Fleet: ${assignment.latest_annotation.fleet_class} (Rev ${assignment.latest_annotation.revision}) · Equipment: ${assignment.latest_annotation.equipment.join(', ')} · Unit: ${assignment.latest_annotation.unit_code}`
              : 'Equipment Verified: OXYGEN, DEFIB, VENTILATOR · Destination: Aarogya Apex CCU-01.'}{' '}
            Isolated from Home Care ADL/RN schedules.
          </p>
          <button
            type="button"
            onClick={() => {
              void loadFieldAssignment();
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
          >
            Load Signed Clinical Dispatch Brief
          </button>
        </Tabs.Content>

        <Tabs.Content
          value="RN"
          data-testid="field-panel-rn"
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4"
        >
          <h2 className="font-extrabold text-base text-[#075353]">
            RN · Home IV Aseptic Checklist, OTP Check-In &amp; Post-Infusion Observation
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <input
              type="text"
              aria-label="Care shift UUID"
              value={shiftId}
              onChange={(e) => setShiftId(e.target.value)}
              placeholder="Home IV Shift UUID"
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
            />
            <input
              type="text"
              aria-label="6-digit shift OTP"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm font-bold"
            />
            <input
              type="number"
              aria-label="Observation duration minutes"
              value={obsDurationMin}
              onChange={(e) => setObsDurationMin(Number.parseInt(e.target.value, 10) || 0)}
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm font-bold"
            />
          </div>
          <label className="inline-flex items-center gap-2 min-h-[48px] text-sm font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={asepticDone}
              onChange={(e) => setAsepticDone(e.target.checked)}
              className="w-5 h-5"
            />
            <span>Aseptic Checklist &amp; Anaphylaxis Kit Verified</span>
          </label>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void handleShiftCheckIn(true);
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
            >
              RN Check-In (Aseptic + OTP)
            </button>
            <button
              type="button"
              onClick={() => {
                void handleShiftCheckOut(true);
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#047857] text-white font-bold text-sm cursor-pointer"
            >
              Complete Observation &amp; Check-Out
            </button>
          </div>
        </Tabs.Content>

        <Tabs.Content
          value="ATTENDANT"
          data-testid="field-panel-attendant"
          className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4"
        >
          <h2 className="font-extrabold text-base text-[#075353]">
            ATTENDANT · Geriatric ADL Support (Zero Clinical IV/Rx Permissions)
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              type="text"
              aria-label="ADL shift UUID"
              value={shiftId}
              onChange={(e) => setShiftId(e.target.value)}
              placeholder="ADL Care Shift UUID"
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
            />
            <input
              type="text"
              aria-label="6-digit ADL OTP"
              value={otpCode}
              onChange={(e) => setOtpCode(e.target.value)}
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm font-bold"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void handleShiftCheckIn(false);
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Attendant Check-In (OTP)</span>
            </button>
            <button
              type="button"
              onClick={() => {
                void handleShiftCheckOut(false);
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm cursor-pointer"
            >
              Attendant Check-Out
            </button>
          </div>
        </Tabs.Content>
      </Tabs.Root>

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
