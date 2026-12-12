'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Pill, Check, AlarmClock, RefreshCw, ShieldCheck } from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import {
  enqueueOfflineDoseConfirm,
  listOfflineDoseConfirms,
  loadEncryptedPillbox,
  removeOfflineDoseConfirm,
  saveEncryptedPillbox,
} from '@/lib/offline-db';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary, type BoundaryState } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import type { DoseOccurrenceRecord } from '@/lib/types';

export default function PillboxPage() {
  const {
    session,
    activeMemberId,
    activeMember,
    caregiverTimezone,
    isOnline,
    setLastSyncedAt,
  } = useAppState();
  const [occurrences, setOccurrences] = useState<DoseOccurrenceRecord[]>([]);
  const [boundaryStatus, setBoundaryStatus] = useState<BoundaryState>('loading');
  const [syncedIso, setSyncedIso] = useState<string | null>(null);
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [queuedCount, setQueuedCount] = useState<number>(0);

  const loadPillbox = useCallback(async (): Promise<void> => {
    const queued = await listOfflineDoseConfirms(activeMemberId);
    setQueuedCount(queued.length);

    if (!isOnline || !session?.accessToken) {
      const cached = await loadEncryptedPillbox(activeMemberId);
      if (cached) {
        setOccurrences(cached.occurrences);
        setSyncedIso(cached.lastSyncedAt);
        setLastSyncedAt(cached.lastSyncedAt);
        setBoundaryStatus(isOnline ? 'empty' : 'degraded');
        return;
      }
      if (!session?.accessToken) {
        setBoundaryStatus('empty');
        return;
      }
      setBoundaryStatus('degraded');
      return;
    }

    setBoundaryStatus('loading');
    try {
      // Flush offline dose confirmation queue causally with client_action_id dedup
      for (const action of queued) {
        await apiFetch('core', `/v2/pillbox/occurrences/${action.occurrenceId}/confirm`, {
          method: 'POST',
          token: session.accessToken,
          body: {
            taken_at: action.takenAt,
            client_action_id: action.clientActionId,
          },
          isConfirmation: true,
        });
        await removeOfflineDoseConfirm(action.clientActionId);
      }
      setQueuedCount(0);

      const res = await apiFetch<{ occurrences: DoseOccurrenceRecord[] }>(
        'core',
        `/v2/pillbox/occurrences?member_id=${encodeURIComponent(activeMemberId)}`,
        {
          token: session.accessToken,
        },
      );
      const iso = await saveEncryptedPillbox(activeMemberId, res.occurrences);
      setOccurrences(res.occurrences);
      setSyncedIso(iso);
      setLastSyncedAt(iso);
      setBoundaryStatus(res.occurrences.length === 0 ? 'empty' : 'success');
    } catch (err) {
      const cached = await loadEncryptedPillbox(activeMemberId);
      if (cached) {
        setOccurrences(cached.occurrences);
        setSyncedIso(cached.lastSyncedAt);
        setLastSyncedAt(cached.lastSyncedAt);
        setBoundaryStatus('degraded');
        return;
      }
      setErrorObj(err);
      setBoundaryStatus('error');
    }
  }, [activeMemberId, isOnline, session?.accessToken, setLastSyncedAt]);

  useEffect(() => {
    void loadPillbox();
  }, [loadPillbox]);

  const handleConfirmDose = async (occurrenceId: string): Promise<void> => {
    const takenAt = new Date().toISOString();
    const clientActionId = generateUuid();

    if (!isOnline) {
      await enqueueOfflineDoseConfirm({
        clientActionId,
        occurrenceId,
        memberId: activeMemberId,
        takenAt,
        createdAt: takenAt,
      });
      const updated = occurrences.map((occ) =>
        occ.id === occurrenceId ? { ...occ, status: 'TAKEN' as const, taken_at: takenAt } : occ,
      );
      setOccurrences(updated);
      const iso = await saveEncryptedPillbox(activeMemberId, updated, syncedIso ?? takenAt);
      setSyncedIso(iso);
      setQueuedCount((q) => q + 1);
      announceAssertive('Dose marked taken offline in AES-GCM vault. Will sync when online.');
      return;
    }

    try {
      await apiFetch('core', `/v2/pillbox/occurrences/${occurrenceId}/confirm`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: { taken_at: takenAt, client_action_id: clientActionId },
        isConfirmation: true,
      });
      announceAssertive('Dose confirmed and refill ledger updated.');
      await loadPillbox();
    } catch (err) {
      setErrorObj(err);
      setBoundaryStatus('error');
    }
  };

  const handleSnooze = async (occurrenceId: string, minutes: 15 | 30): Promise<void> => {
    try {
      await apiFetch('core', `/v2/pillbox/occurrences/${occurrenceId}/snooze`, {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: { snooze_minutes: minutes },
        isConfirmation: true,
      });
      announceAssertive(`Dose snoozed by ${minutes} minutes.`);
      await loadPillbox();
    } catch (err) {
      setErrorObj(err);
      setBoundaryStatus('error');
    }
  };

  const handleSeedDemoCache = async (): Promise<void> => {
    const demoOcc: DoseOccurrenceRecord[] = [
      {
        id: '70000000-0000-4000-8000-000000000001',
        medication_order_id: '71000000-0000-4000-8000-000000000001',
        scheduled_at: new Date().toISOString(),
        effective_grace_at: new Date(Date.now() + 3600_000).toISOString(),
        status: 'DUE',
        snooze_count: 0,
        snooze_total_min: 0,
        taken_at: null,
        escalated_at: null,
        brand_name: 'Glycomet 500 SR',
        nfi_salt_code: 'NFI-MET-500',
        strength: '500mg',
        meal_timing: 'AFTER_MEAL',
        dose_value: '1',
        dose_unit: 'tablet',
      },
    ];
    const iso = await saveEncryptedPillbox(activeMemberId, demoOcc);
    setOccurrences(demoOcc);
    setSyncedIso(iso);
    setLastSyncedAt(iso);
    setBoundaryStatus(isOnline ? 'success' : 'degraded');
    announceAssertive('Encrypted offline pillbox cache saved.');
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Pill className="w-6 h-6" aria-hidden="true" />
            <span>Visual Daily Pillbox · {activeMember.full_name}</span>
          </h1>
          <p className="text-xs font-bold text-[var(--text-secondary)]">
            Care Timezone: {activeMember.care_timezone} · Caregiver TZ: {caregiverTimezone} · Offline
            Queued Confirms: {queuedCount}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="refresh-pillbox-btn"
            onClick={() => {
              void loadPillbox();
            }}
            className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>Sync Pillbox</span>
          </button>
          <button
            type="button"
            data-testid="cache-pillbox-offline-btn"
            onClick={() => {
              void handleSeedDemoCache();
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            <span>Save AES-GCM Offline Snapshot</span>
          </button>
        </div>
      </div>

      <StateBoundary
        status={boundaryStatus}
        error={errorObj}
        degradedSyncedAt={syncedIso}
        onRetry={() => {
          void loadPillbox();
        }}
        emptyTitle="No scheduled dose occurrences for this member"
        emptyDescription="Activate an e-Rx or save an encrypted offline snapshot to preview offline pillbox confirmation."
        emptyActionLabel="Cache Encrypted Snapshot"
        onEmptyAction={() => {
          void handleSeedDemoCache();
        }}
      >
        <ul data-testid="pillbox-occurrence-list" className="space-y-3">
          {occurrences.map((occ) => (
            <li
              key={occ.id}
              data-testid={`pillbox-item-${occ.id}`}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 flex flex-wrap items-center justify-between gap-4"
            >
              <div className="flex items-center gap-3">
                {/* Visual pill shape + color + text badge (WCAG 1.4.1 non-color cue) */}
                <div
                  aria-hidden="true"
                  className="w-12 h-12 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] grid place-items-center shrink-0"
                >
                  <span className="w-7 h-3 rounded-full bg-[#0B6E6E] -rotate-12 block" />
                </div>
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-extrabold text-base">
                      {occ.brand_name} ({occ.strength})
                    </h2>
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-xs font-extrabold ${
                        occ.status === 'TAKEN'
                          ? 'bg-[#ECFDF5] text-[#047857]'
                          : occ.status === 'UNCONFIRMED'
                            ? 'bg-red-100 text-red-900'
                            : 'bg-amber-100 text-amber-900'
                      }`}
                    >
                      STATUS: {occ.status}
                    </span>
                  </div>
                  <p className="text-xs font-semibold text-[var(--text-secondary)]">
                    Dose: {occ.dose_value} {occ.dose_unit} · {occ.meal_timing} · Salt:{' '}
                    {occ.nfi_salt_code} · Snoozes: {occ.snooze_count}/2 ({occ.snooze_total_min}m / 45m)
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {occ.status !== 'TAKEN' ? (
                  <>
                    <button
                      type="button"
                      data-testid={`confirm-dose-btn-${occ.id}`}
                      onClick={() => {
                        void handleConfirmDose(occ.id);
                      }}
                      className="min-h-[48px] px-4 rounded-xl bg-[#047857] hover:bg-emerald-800 text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Check className="w-4 h-4" aria-hidden="true" />
                      <span>Confirm Taken</span>
                    </button>
                    {isOnline ? (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            void handleSnooze(occ.id, 15);
                          }}
                          className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs inline-flex items-center gap-1 cursor-pointer"
                        >
                          <AlarmClock className="w-4 h-4" aria-hidden="true" />
                          <span>Snooze 15m</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void handleSnooze(occ.id, 30);
                          }}
                          className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs cursor-pointer"
                        >
                          Snooze 30m
                        </button>
                      </>
                    ) : null}
                  </>
                ) : (
                  <span className="min-h-[48px] px-4 rounded-xl bg-[#ECFDF5] text-[#047857] font-extrabold text-xs inline-flex items-center">
                    Confirmed {occ.taken_at ? new Date(occ.taken_at).toLocaleTimeString() : ''}
                  </span>
                )}
              </div>
            </li>
          ))}
        </ul>
      </StateBoundary>
    </div>
  );
}
