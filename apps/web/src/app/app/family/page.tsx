'use client';

import React, { useState } from 'react';
import { UserPlus, ShieldCheck, Users } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

export default function FamilyMpiPage() {
  const { session, members, activeMemberId, switchMember, refreshFamilyMembers } = useAppState();
  const [guardianProvider, setGuardianProvider] = useState<'DIGILOCKER' | 'ABHA'>('DIGILOCKER');
  const [guardianToken, setGuardianToken] = useState<string>('DIGI_PROOF_VALID_2026');
  const [proofRef, setProofRef] = useState<string>('');
  const [fullName, setFullName] = useState<string>('');
  const [dob, setDob] = useState<string>('2014-05-10');
  const [relationship, setRelationship] = useState<string>('CHILD');
  const [careTz, setCareTz] = useState<string>('Asia/Kolkata');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);
  const [lastCreatedMsg, setLastCreatedMsg] = useState<string>('');

  const handleVerifyGuardian = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ proof_ref: string; provider: string }>('core', '/v1/consent/guardian-verify', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          family_id: PILOT_IDS.FAMILY_1,
          provider: guardianProvider,
          verification_token: guardianToken.trim(),
        },
        isConfirmation: true,
      });
      setProofRef(res.proof_ref);
      setStatus('success');
      announceAssertive(`Guardian proof verified via ${res.provider}. Minor onboarding unlocked.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleAddMember = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{
        member_id: string;
        is_minor: boolean;
        tracking_disabled: boolean;
        care_timezone: string;
      }>('core', '/v2/family/members', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          family_id: PILOT_IDS.FAMILY_1,
          full_name: fullName.trim(),
          aliases: [],
          dob: dob.trim(),
          dob_precision: 'EXACT',
          relationship: relationship.trim(),
          care_timezone: careTz.trim(),
          ...(proofRef ? { guardian_proof_ref: proofRef } : {}),
        },
        isConfirmation: true,
      });
      await refreshFamilyMembers();
      setLastCreatedMsg(
        `Added member ${res.member_id.slice(0, 8)}… · Minor: ${res.is_minor} · Behavioral Tracking Disabled: ${res.tracking_disabled}`,
      );
      setFullName('');
      setStatus('success');
      announceAssertive('Family member added to MPI.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Users className="w-6 h-6" aria-hidden="true" />
            <span>Family Master Patient Index (MPI)</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            {members.length} / 7 Roster (6-Dependent Cap · INV-10)
          </span>
        </div>

        <ul className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {members.map((m) => {
            const isActive = m.id === activeMemberId;
            return (
              <li
                key={m.id}
                className={`rounded-2xl border p-4 flex items-center justify-between gap-3 ${
                  isActive
                    ? 'border-2 border-[#0B6E6E] bg-[#E6F4F4]/50'
                    : 'border-[var(--border)] bg-[var(--bg-subtle)]'
                }`}
              >
                <div className="space-y-1">
                  <p className="font-extrabold text-base">{m.full_name}</p>
                  <p className="text-xs font-semibold text-[var(--text-secondary)]">
                    {m.relationship} · DOB {m.dob} · TZ: {m.care_timezone}
                  </p>
                  {m.is_minor ? (
                    <span className="inline-block px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 text-xs font-bold">
                      Minor · Zero Behavioral Tracking ({String(m.tracking_disabled)})
                    </span>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    void switchMember(m.id);
                  }}
                  className={`min-h-[48px] px-4 rounded-xl text-xs font-extrabold cursor-pointer ${
                    isActive
                      ? 'bg-[#075353] text-white'
                      : 'bg-white border border-[var(--border)] text-[var(--text-primary)]'
                  }`}
                >
                  {isActive ? 'Active' : 'Switch To'}
                </button>
              </li>
            );
          })}
        </ul>
      </section>

      {/* DigiLocker / ABHA Guardian Verification for Minors */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="text-base font-extrabold text-[#075353] inline-flex items-center gap-2">
          <ShieldCheck className="w-5 h-5" aria-hidden="true" />
          <span>1. Guardian Proof Verification (Required for Minors &lt; 18 · INV-10)</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Provider</span>
            <select
              value={guardianProvider}
              onChange={(e) => setGuardianProvider(e.target.value as 'DIGILOCKER' | 'ABHA')}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-semibold text-sm"
            >
              <option value="DIGILOCKER">DigiLocker Guardian Proof</option>
              <option value="ABHA">ABHA Guardian Link</option>
            </select>
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Verification Token (DIGI_* or ABHA_*)</span>
            <input
              type="text"
              value={guardianToken}
              onChange={(e) => setGuardianToken(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="verify-guardian-btn"
            onClick={() => {
              void handleVerifyGuardian();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
          >
            Verify Guardian Proof
          </button>
          {proofRef ? (
            <span className="text-xs font-mono bg-[#ECFDF5] text-[#047857] px-3 py-2 rounded-xl border border-emerald-200">
              Verified Ref: {proofRef}
            </span>
          ) : null}
        </div>
      </section>

      {/* Add Family Member Form */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="text-base font-extrabold text-[#075353] inline-flex items-center gap-2">
          <UserPlus className="w-5 h-5" aria-hidden="true" />
          <span>2. Add Family Member / Dependent</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <label className="block space-y-1">
            <span className="text-xs font-bold">Full Name</span>
            <input
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Aarav Rao"
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Date of Birth (YYYY-MM-DD)</span>
            <input
              type="text"
              value={dob}
              onChange={(e) => setDob(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Relationship</span>
            <input
              type="text"
              value={relationship}
              onChange={(e) => setRelationship(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
            />
          </label>
          <label className="block space-y-1">
            <span className="text-xs font-bold">Care Timezone (IANA)</span>
            <input
              type="text"
              value={careTz}
              onChange={(e) => setCareTz(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-sm"
            />
          </label>
        </div>

        <button
          type="button"
          data-testid="add-family-member-btn"
          onClick={() => {
            void handleAddMember();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm cursor-pointer"
        >
          Add Member to Family MPI
        </button>

        {lastCreatedMsg ? (
          <p className="text-xs font-bold text-[#047857] bg-[#ECFDF5] p-3 rounded-xl border border-emerald-200">
            {lastCreatedMsg}
          </p>
        ) : null}
        {status === 'loading' ? <StateBoundary status="loading" /> : null}
        {status === 'error' ? (
          <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
        ) : null}
      </section>
    </div>
  );
}
