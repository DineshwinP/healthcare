'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { ShieldCheck, ShieldOff, QrCode, UserCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { saveEncryptedEmergencyCard } from '@/lib/offline-db';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS, type ConsentScope } from '@/lib/types';

export default function ConsentAndQrPage() {
  const { session, activeMemberId, activeMember } = useAppState();
  const [granteeId, setGranteeId] = useState<string>(PILOT_IDS.USER_CLINICIAN_1);
  const [purpose, setPurpose] = useState<'CLINICAL_TREATMENT' | 'VISIT_COMPANION' | 'CLAIM_AUDIT' | 'DPDP_NOMINEE'>('CLINICAL_TREATMENT');
  const [allowPay, setAllowPay] = useState<boolean>(false);
  const [isDormantNominee, setIsDormantNominee] = useState<boolean>(false);
  const [activeGrantId, setActiveGrantId] = useState<string>('');
  const [bloodGroup, setBloodGroup] = useState<'O+' | 'A+' | 'B+' | 'AB+'>('O+');
  const [allergiesText, setAllergiesText] = useState<string>('Penicillin, Sulfa');
  const [highAlertMeds, setHighAlertMeds] = useState<string>('Insulin Glargine, Aspirin');
  const [cardToken, setCardToken] = useState<string>('');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [message, setMessage] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleGrantConsent = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    const scopes: ConsentScope[] = ['VIEW', 'REMINDERS', 'BOOK'];
    if (allowPay) scopes.push('PAY');
    if (purpose === 'VISIT_COMPANION') scopes.push('VISIT_COMPANION');
    if (purpose === 'CLAIM_AUDIT') scopes.push('CLAIM_REVIEW');

    const expiresMs = purpose === 'VISIT_COMPANION' ? 3600_000 : 86_400_000;
    try {
      const res = await apiFetch<{ grant_id: string }>('core', '/v2/consent/grants', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          subject_member_id: activeMemberId,
          grantee_actor_id: granteeId.trim(),
          purpose,
          scopes,
          expires_at: new Date(Date.now() + expiresMs).toISOString(),
          notice_version: 'DPDP-2026-V1',
          is_dormant_nominee: isDormantNominee || purpose === 'DPDP_NOMINEE',
        },
        isConfirmation: true,
      });
      setActiveGrantId(res.grant_id);
      setMessage(`Grant ${res.grant_id} created (${purpose}).`);
      setStatus('idle');
      announceAssertive('Consent grant created.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleRevokeGrant = async (): Promise<void> => {
    if (!activeGrantId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('core', `/v2/consent/grants/${activeGrantId.trim()}`, {
        method: 'DELETE',
        token: session?.accessToken ?? null,
        isConfirmation: true,
      });
      setMessage(`Grant ${activeGrantId} revoked immediately (REVOKE_CLEAR broadcast).`);
      setStatus('idle');
      announceAssertive('Consent grant revoked immediately. Live streams closed.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleRequestNomineeActivation = async (): Promise<void> => {
    if (!activeGrantId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      await apiFetch('core', '/v1/consent/nominee-activate', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          grant_id: activeGrantId.trim(),
          subject_member_id: activeMemberId,
          evidence_ref: 'CERT-INCAPACITY-MED-2026',
          reason: 'Hospital ICU incapacity activation request pending 2-person Governance signoff',
        },
        isConfirmation: true,
      });
      setMessage('DPDP §14 nominee activation queued for 2-person Governance Ops signoff.');
      setStatus('idle');
      announceAssertive('DPDP §14 nominee activation requested.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleSaveEmergencyCard = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    const allergies = allergiesText.split(',').map((s) => s.trim()).filter(Boolean);
    const meds = highAlertMeds.split(',').map((s) => s.trim()).filter(Boolean);
    try {
      const res = await apiFetch<{
        card_id: string;
        rotating_token: string;
        last_verified_at: string;
      }>('core', '/v2/public/card', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          blood_group: bloodGroup,
          severe_allergies: allergies,
          high_alert_meds: meds,
          implants: [],
          ice_contacts: [{ name: 'Primary Caregiver', relation: 'SON', masked_ref: 'MASKED-ICE-01' }],
        },
        isConfirmation: true,
      });
      setCardToken(res.rotating_token);
      await saveEncryptedEmergencyCard(res.rotating_token, {
        blood_group: bloodGroup,
        severe_allergies: allergies,
        high_alert_meds: meds,
        implants: [],
        ice_contacts: [{ name: 'Primary Caregiver', relation: 'SON', masked_ref: 'MASKED-ICE-01' }],
        last_verified_at: res.last_verified_at,
      });
      setMessage(`Emergency QR Card rotated & cached offline (AES-GCM): ${res.rotating_token}`);
      setStatus('idle');
      announceAssertive('Public Emergency Card updated and encrypted offline.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <ShieldCheck className="w-6 h-6" aria-hidden="true" />
            <span>Consent Grants, DPDP §14 Nominee &amp; Emergency QR · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            INV-08 / INV-10 · Live Grant Check
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Grantee Actor UUID</span>
            <input
              type="text"
              value={granteeId}
              onChange={(e) => setGranteeId(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Purpose</span>
            <select
              value={purpose}
              onChange={(e) =>
                setPurpose(
                  e.target.value as
                    | 'CLINICAL_TREATMENT'
                    | 'VISIT_COMPANION'
                    | 'CLAIM_AUDIT'
                    | 'DPDP_NOMINEE',
                )
              }
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            >
              <option value="CLINICAL_TREATMENT">CLINICAL_TREATMENT</option>
              <option value="VISIT_COMPANION">VISIT_COMPANION (1-Hour Auto-Expiry)</option>
              <option value="CLAIM_AUDIT">CLAIM_AUDIT (Payer/TPA Scoped)</option>
              <option value="DPDP_NOMINEE">DPDP_NOMINEE (Dormant Legal Nominee)</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap gap-4">
          <label className="inline-flex items-center gap-2 min-h-[48px] text-sm font-bold cursor-pointer">
            <input type="checkbox" checked={allowPay} onChange={(e) => setAllowPay(e.target.checked)} className="w-5 h-5" />
            <span>Grant PAY Scope (Separate from VIEW/BOOK)</span>
          </label>
          <label className="inline-flex items-center gap-2 min-h-[48px] text-sm font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={isDormantNominee}
              onChange={(e) => setIsDormantNominee(e.target.checked)}
              className="w-5 h-5"
            />
            <span>Dormant Nominee (Requires 2-Person Governance Signoff)</span>
          </label>
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            data-testid="grant-consent-btn"
            onClick={() => {
              void handleGrantConsent();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <UserCheck className="w-4 h-4" aria-hidden="true" />
            <span>Issue Signed Grant</span>
          </button>
          <button
            type="button"
            data-testid="revoke-consent-btn"
            onClick={() => {
              void handleRevokeGrant();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#DC2626] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <ShieldOff className="w-4 h-4" aria-hidden="true" />
            <span>Revoke Grant Immediately</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void handleRequestNomineeActivation();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#6D28D9] text-white font-bold text-sm cursor-pointer"
          >
            Request DPDP §14 Activation
          </button>
        </div>

        <label className="block space-y-1 max-w-md">
          <span className="text-xs font-bold">Active Grant UUID (for Revoke / Nominee Activation)</span>
          <input
            type="text"
            value={activeGrantId}
            onChange={(e) => setActiveGrantId(e.target.value)}
            className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
          />
        </label>
      </section>

      {/* Public Emergency QR Card */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="text-base font-extrabold text-[#991B1B] inline-flex items-center gap-2">
          <QrCode className="w-5 h-5" aria-hidden="true" />
          <span>Public Lock-Screen Emergency Card (Zero ABHA Exposure)</span>
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Blood Group</span>
            <select
              value={bloodGroup}
              onChange={(e) => setBloodGroup(e.target.value as 'O+' | 'A+' | 'B+' | 'AB+')}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-bold text-sm"
            >
              <option value="O+">O+</option>
              <option value="A+">A+</option>
              <option value="B+">B+</option>
              <option value="AB+">AB+</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Severe Allergies</span>
            <input
              type="text"
              value={allergiesText}
              onChange={(e) => setAllergiesText(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">High-Alert Medications</span>
            <input
              type="text"
              value={highAlertMeds}
              onChange={(e) => setHighAlertMeds(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="save-emergency-card-btn"
            onClick={() => {
              void handleSaveEmergencyCard();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#991B1B] text-white font-bold text-sm cursor-pointer"
          >
            Rotate QR Token &amp; Cache Offline
          </button>
          {cardToken ? (
            <Link
              href={`/sos/card/${encodeURIComponent(cardToken)}`}
              className="min-h-[48px] px-4 rounded-xl bg-[#FEF2F2] border border-red-300 text-[#991B1B] font-bold text-xs inline-flex items-center"
            >
              Open Public Card Preview →
            </Link>
          ) : null}
        </div>
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {message ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {message}
        </p>
      ) : null}
    </div>
  );
}
