'use client';

import React, { useState } from 'react';
import { Video, Mic, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export function TelemedClientView({ sessionOrDoctorId }: { sessionOrDoctorId: string }) {
  const { session, activeMemberId, activeMember } = useAppState();
  const [mode, setMode] = useState<'INSTANT_VIDEO' | 'SCHEDULED_VIDEO' | 'AUDIO_FALLBACK'>('INSTANT_VIDEO');
  const [roomInfo, setRoomInfo] = useState<{
    session_id: string;
    room_id: string;
    livekit_url: string;
    expires_at: string;
  } | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const startSession = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const practitionerId =
        sessionOrDoctorId.length === 36 ? sessionOrDoctorId : PILOT_IDS.USER_CLINICIAN_1;
      const res = await apiFetch<{
        session_id: string;
        room_id: string;
        livekit_url: string;
        expires_at: string;
      }>('core', '/v2/telemed/sessions', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          practitioner_id: practitionerId,
          mode,
        },
        isConfirmation: true,
      });
      setRoomInfo(res);
      setStatus('idle');
      announceAssertive(`Telemedicine room ${res.room_id} ready.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h1 className="text-xl font-extrabold text-[#075353]">
          LiveKit Telemed Consultation · {activeMember.full_name}
        </h1>
        <p className="text-xs font-semibold text-[var(--text-secondary)]">
          Ephemeral media credentials minted outside idempotency cache (INV-09). Reference ID:{' '}
          {sessionOrDoctorId}
        </p>

        <div className="flex flex-wrap gap-2">
          {(['INSTANT_VIDEO', 'SCHEDULED_VIDEO', 'AUDIO_FALLBACK'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={`min-h-[48px] px-4 rounded-xl border text-xs font-bold inline-flex items-center gap-2 cursor-pointer ${
                mode === m
                  ? 'bg-[#0B6E6E] text-white border-[#0B6E6E]'
                  : 'bg-[var(--bg-subtle)] border-[var(--border)]'
              }`}
            >
              {m === 'AUDIO_FALLBACK' ? (
                <Mic className="w-4 h-4" aria-hidden="true" />
              ) : (
                <Video className="w-4 h-4" aria-hidden="true" />
              )}
              <span>{m}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => {
            void startSession();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm cursor-pointer"
        >
          Mint Ephemeral LiveKit Room
        </button>
      </div>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}

      {roomInfo ? (
        <div className="rounded-2xl border border-emerald-300 bg-[#ECFDF5] p-5 space-y-2">
          <p className="font-extrabold text-sm text-[#047857] inline-flex items-center gap-2">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span>Room Active: {roomInfo.room_id}</span>
          </p>
          <p className="text-xs font-mono">
            LiveKit Endpoint: {roomInfo.livekit_url} · Ephemeral Token Issued (Expires {roomInfo.expires_at})
          </p>
        </div>
      ) : null}
    </div>
  );
}
