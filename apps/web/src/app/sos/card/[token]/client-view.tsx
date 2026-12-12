'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, PhoneCall, Droplet, AlertTriangle, WifiOff } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import {
  loadEncryptedEmergencyCard,
  saveEncryptedEmergencyCard,
} from '@/lib/offline-db';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import type { EmergencyCardRecord } from '@/lib/types';

export function EmergencyCardClientView({ token }: { token: string }) {
  const { isOnline, setLastSyncedAt } = useAppState();
  const [card, setCard] = useState<EmergencyCardRecord | null>(null);
  const [status, setStatus] = useState<'loading' | 'error' | 'degraded' | 'success'>('loading');
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const loadCard = useCallback(async (): Promise<void> => {
    if (!isOnline) {
      const cached = await loadEncryptedEmergencyCard(token);
      if (cached) {
        setCard(cached.card);
        setSyncedAt(cached.lastSyncedAt);
        setLastSyncedAt(cached.lastSyncedAt);
        setStatus('degraded');
        return;
      }
      setStatus('error');
      setErrorObj(new Error('Offline and no encrypted Emergency Card cached on this device.'));
      return;
    }

    try {
      const fresh = await apiFetch<EmergencyCardRecord>(
        'core',
        `/v2/public/card/${encodeURIComponent(token)}`,
      );
      const iso = await saveEncryptedEmergencyCard(token, fresh);
      setCard(fresh);
      setSyncedAt(iso);
      setLastSyncedAt(iso);
      setStatus('success');
    } catch (err) {
      const cached = await loadEncryptedEmergencyCard(token);
      if (cached) {
        setCard(cached.card);
        setSyncedAt(cached.lastSyncedAt);
        setLastSyncedAt(cached.lastSyncedAt);
        setStatus('degraded');
        return;
      }
      setErrorObj(err);
      setStatus('error');
    }
  }, [isOnline, token, setLastSyncedAt]);

  useEffect(() => {
    void loadCard();
  }, [loadCard]);

  return (
    <div className="max-w-2xl mx-auto space-y-5">
      <div className="rounded-2xl border-2 border-[#DC2626] bg-[#FEF2F2] p-5 space-y-1">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h1 className="text-xl font-black text-[#991B1B] inline-flex items-center gap-2">
            <ShieldAlert className="w-6 h-6" aria-hidden="true" />
            <span>Lock-Screen Public Emergency Card</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-white text-[#991B1B] border border-red-300 text-xs font-extrabold">
            Zero ABHA / Full Record Exposure
          </span>
        </div>
        <p className="text-xs font-bold text-[#7F1D1D]">
          Encrypted via Web Crypto AES-GCM for offline paramedic scan access.
        </p>
      </div>

      <StateBoundary
        status={status}
        error={errorObj}
        degradedSyncedAt={syncedAt}
        onRetry={() => {
          setStatus('loading');
          void loadCard();
        }}
      >
        {card ? (
          <div
            data-testid="public-emergency-card-details"
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[var(--border)] pb-3">
              <span className="text-sm font-bold text-[var(--text-secondary)] inline-flex items-center gap-2">
                <Droplet className="w-5 h-5 text-[#DC2626]" aria-hidden="true" />
                <span>Blood Group</span>
              </span>
              <span className="text-2xl font-black text-[#DC2626]">
                {card.blood_group ?? 'Unknown'}
              </span>
            </div>

            <div className="space-y-1">
              <h2 className="text-xs font-extrabold uppercase text-[var(--text-secondary)] inline-flex items-center gap-1.5">
                <AlertTriangle className="w-4 h-4 text-[#B45309]" aria-hidden="true" />
                <span>Severe Allergies</span>
              </h2>
              <p className="text-sm font-bold">
                {card.severe_allergies.length > 0 ? card.severe_allergies.join(', ') : 'None declared'}
              </p>
            </div>

            <div className="space-y-1">
              <h2 className="text-xs font-extrabold uppercase text-[var(--text-secondary)]">
                High-Alert Medications
              </h2>
              <p className="text-sm font-bold">
                {card.high_alert_meds.length > 0 ? card.high_alert_meds.join(', ') : 'None declared'}
              </p>
            </div>

            <div className="space-y-1">
              <h2 className="text-xs font-extrabold uppercase text-[var(--text-secondary)]">
                Implants &amp; Devices
              </h2>
              <p className="text-sm font-bold">
                {card.implants.length > 0 ? card.implants.join(', ') : 'None declared'}
              </p>
            </div>

            <div className="space-y-2 pt-2 border-t border-[var(--border)]">
              <h2 className="text-xs font-extrabold uppercase text-[var(--text-secondary)]">
                Masked ICE Contacts
              </h2>
              {card.ice_contacts.length === 0 ? (
                <p className="text-xs text-[var(--text-secondary)]">No ICE contacts listed.</p>
              ) : (
                <ul className="space-y-2">
                  {card.ice_contacts.map((c, idx) => (
                    <li
                      key={`${c.name}-${idx}`}
                      className="rounded-xl bg-[var(--bg-subtle)] p-3 flex items-center justify-between gap-2"
                    >
                      <div>
                        <p className="text-sm font-extrabold">
                          {c.name} ({c.relation})
                        </p>
                        <p className="text-xs font-mono text-[var(--text-secondary)]">
                          Masked Bridge: {c.masked_ref}
                        </p>
                      </div>
                      <span className="min-h-[48px] px-3 rounded-xl bg-[#0B6E6E] text-white text-xs font-bold inline-flex items-center gap-1.5">
                        <PhoneCall className="w-4 h-4" aria-hidden="true" />
                        <span>ICE Bridge</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="text-xs font-semibold text-[var(--text-secondary)] flex items-center gap-2 pt-2 border-t border-[var(--border)]">
              <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span>Last Verified: {card.last_verified_at}</span>
            </div>
          </div>
        ) : null}
      </StateBoundary>
    </div>
  );
}
