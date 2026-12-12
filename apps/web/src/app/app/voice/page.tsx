'use client';

import React, { useState } from 'react';
import { Mic, CheckCircle2, Volume2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';

interface VoicePlanResponse {
  plan_id: string;
  locale: string;
  editable_transcript: string;
  proposed_action: 'MARK_DOSE_TAKEN' | 'BOOK_LAB' | 'REORDER_REFILL' | 'OPEN_SOS';
  proposed_amount_minor: number;
  proposed_recipient: string;
  expires_at: string;
  status: string;
}

export default function VoiceActionPlannerPage() {
  const { session, activeMemberId, activeMember, locale, speak } = useAppState();
  const [transcript, setTranscript] = useState<string>('Book HbA1c blood test at home tomorrow');
  const [plan, setPlan] = useState<VoicePlanResponse | null>(null);
  const [editedTranscript, setEditedTranscript] = useState<string>('');
  const [confirmedResult, setConfirmedResult] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handlePlan = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    setConfirmedResult('');
    try {
      const res = await apiFetch<VoicePlanResponse>('core', '/v2/voice/actions/plan', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          locale,
          transcript_text: transcript.trim(),
        },
      });
      setPlan(res);
      setEditedTranscript(res.editable_transcript);
      setStatus('idle');
      announceAssertive(
        `Voice plan ready: ${res.proposed_action} for ${res.proposed_recipient}. Please review and confirm.`,
      );
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleConfirm = async (): Promise<void> => {
    if (!plan) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ status: string; executed_action: string }>(
        'core',
        '/v2/voice/actions/confirm',
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {
            plan_id: plan.plan_id,
            edited_transcript: editedTranscript.trim(),
            confirmed_amount_minor: plan.proposed_amount_minor,
            confirmed_recipient: plan.proposed_recipient,
            confirmed_action: plan.proposed_action,
            expires_at: plan.expires_at,
          },
          isConfirmation: true,
        },
      );
      setConfirmedResult(`Confirmed & Executed: ${res.executed_action} (${res.status})`);
      setStatus('idle');
      announceAssertive(`Confirmed voice action: ${res.executed_action}`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Mic className="w-6 h-6" aria-hidden="true" />
            <span>9-Language Voice Action Planner · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            FR-AI-VOICE-01 · Explicit Confirmation Required
          </span>
        </div>

        <div className="flex flex-wrap gap-2">
          {[
            'Show morning medicines pillbox',
            'Reorder Glycomet 500mg medicine refill',
            'Book HbA1c lab test',
            'Open Emergency SOS chest pain',
          ].map((chip) => (
            <button
              key={chip}
              type="button"
              onClick={() => setTranscript(chip)}
              className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-xs font-bold cursor-pointer hover:bg-[#E6F4F4]"
            >
              {chip}
            </button>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="text-xs font-bold">Spoken / Typed Transcript ({locale})</span>
          <textarea
            rows={2}
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            className="w-full p-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
        </label>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="plan-voice-action-btn"
            onClick={() => {
              void handlePlan();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
          >
            Generate Safe Action Plan
          </button>
          <button
            type="button"
            onClick={() => speak(transcript)}
            className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Volume2 className="w-4 h-4" aria-hidden="true" />
            <span>Read Transcript</span>
          </button>
        </div>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}

      {plan ? (
        <section className="rounded-2xl border-2 border-[#0B6E6E] bg-[#E6F4F4] p-5 space-y-3">
          <h2 className="font-extrabold text-base text-[#075353]">
            Review Before Execution · {plan.proposed_action}
          </h2>
          <p className="text-sm font-bold">
            Recipient: {plan.proposed_recipient} · Amount: ₹
            {(plan.proposed_amount_minor / 100).toFixed(2)}
          </p>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Edit Transcript Before Confirming</span>
            <input
              type="text"
              value={editedTranscript}
              onChange={(e) => setEditedTranscript(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[#0B6E6E] bg-white text-sm"
            />
          </label>
          <button
            type="button"
            data-testid="confirm-voice-action-btn"
            onClick={() => {
              void handleConfirm();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#047857] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Confirm &amp; Execute</span>
          </button>
        </section>
      ) : null}

      {confirmedResult ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {confirmedResult}
        </p>
      ) : null}
    </div>
  );
}
