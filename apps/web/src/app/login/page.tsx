'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { KeyRound, ShieldCheck, Smartphone, CheckCircle2 } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { DEV_TOTP_SECRET_BASE32, type SubRole, type UserRole } from '@/lib/types';

interface PilotAccountPreset {
  label: string;
  phone: string;
  role: UserRole;
  mfa: boolean;
  redirectTo: string;
}

const PILOT_ACCOUNTS: readonly PilotAccountPreset[] = [
  { label: 'Patient (Ramesh Rao)', phone: '+919848000001', role: 'PATIENT', mfa: false, redirectTo: '/app/twin' },
  { label: 'Caregiver (Family)', phone: '+919848000002', role: 'FAMILY_CAREGIVER', mfa: false, redirectTo: '/app/pillbox' },
  { label: 'Clinician 1 (Cardio)', phone: '+919848000003', role: 'CLINICIAN', mfa: true, redirectTo: '/clinician' },
  { label: 'Hospital Bed Manager', phone: '+919848000005', role: 'HOSPITAL_STAFF', mfa: true, redirectTo: '/hospital/er' },
  { label: 'Hospital Fleet Planner', phone: '+919848000006', role: 'HOSPITAL_STAFF', mfa: true, redirectTo: '/hospital/dispatch' },
  { label: 'Hospital Blood Officer', phone: '+919848000007', role: 'HOSPITAL_STAFF', mfa: true, redirectTo: '/hospital/blood' },
  { label: 'Hospital Bill Reviewer', phone: '+919848000008', role: 'HOSPITAL_STAFF', mfa: true, redirectTo: '/hospital/audit' },
  { label: 'Pharmacist (MedPlus)', phone: '+919848000009', role: 'PHARMACIST', mfa: true, redirectTo: '/pharmacy' },
  { label: 'Diagnostic Pathologist', phone: '+919848000011', role: 'DIAGNOSTIC_STAFF', mfa: true, redirectTo: '/diagnostics' },
  { label: 'Payer / TPA Reviewer', phone: '+919848000012', role: 'PAYER_TPA_REVIEWER', mfa: true, redirectTo: '/payer' },
  { label: 'Field RN (Home IV)', phone: '+919848000016', role: 'FIELD_PARTNER', mfa: false, redirectTo: '/field' },
  { label: 'Governance Op 1', phone: '+919848000018', role: 'GOVERNANCE_OPS', mfa: true, redirectTo: '/governance' },
  { label: 'Governance Op 2', phone: '+919848000019', role: 'GOVERNANCE_OPS', mfa: true, redirectTo: '/governance' },
];

async function generateDevTotpFromBase32(base32Secret: string): Promise<string> {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = base32Secret.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = '';
  for (const ch of clean) {
    const val = alphabet.indexOf(ch);
    if (val >= 0) {
      bits += val.toString(2).padStart(5, '0');
    }
  }
  const keyBytes = new Uint8Array(Math.floor(bits.length / 8));
  for (let i = 0; i < keyBytes.length; i += 1) {
    keyBytes[i] = Number.parseInt(bits.slice(i * 8, i * 8 + 8), 2);
  }
  const counter = Math.floor(Date.now() / 1000 / 30);
  const counterBuf = new ArrayBuffer(8);
  const view = new DataView(counterBuf);
  view.setUint32(4, counter, false);

  const cryptoKey = await window.crypto.subtle.importKey(
    'raw',
    keyBytes.buffer,
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await window.crypto.subtle.sign('HMAC', cryptoKey, counterBuf));
  const offset = (sig[sig.length - 1] ?? 0) & 0x0f;
  const codeInt =
    (((sig[offset] ?? 0) & 0x7f) << 24) |
    (((sig[offset + 1] ?? 0) & 0xff) << 16) |
    (((sig[offset + 2] ?? 0) & 0xff) << 8) |
    ((sig[offset + 3] ?? 0) & 0xff);
  return String(codeInt % 1_000_000).padStart(6, '0');
}

interface AuthResponseDto {
  access_token: string;
  expires_in_s: number;
  mfa_required: boolean;
  challenge_token?: string;
  user: {
    id: string;
    role: UserRole;
    sub_role: SubRole;
    org_id: string | null;
  };
}

export default function LoginPage() {
  const router = useRouter();
  const { setSession, locale } = useAppState();
  const [phone, setPhone] = useState<string>('+919848000001');
  const [abhaToken, setAbhaToken] = useState<string>('');
  const [otpCode, setOtpCode] = useState<string>('123456');
  const [challengeId, setChallengeId] = useState<string | null>(null);
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState<string>('');
  const [redirectHint, setRedirectHint] = useState<string>('/app/twin');
  const [status, setStatus] = useState<'idle' | 'loading' | 'error' | 'success'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const requestOtp = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ challenge_id: string; expires_in_s: number; dev_otp?: string }>(
        'core',
        '/v2/auth/otp/request',
        {
          method: 'POST',
          body: { phone_e164: phone.trim(), purpose: 'LOGIN' },
        },
      );
      setChallengeId(res.challenge_id);
      if (res.dev_otp) {
        setOtpCode(res.dev_otp);
      }
      setStatus('idle');
      announceAssertive('OTP sent. Enter the 6-digit verification code.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const verifyOtp = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const payload: {
        phone_e164: string;
        otp_code: string;
        purpose: 'LOGIN';
        abha_token?: string;
      } = {
        phone_e164: phone.trim(),
        otp_code: otpCode.trim(),
        purpose: 'LOGIN',
      };
      if (abhaToken.trim().length >= 8) {
        payload.abha_token = abhaToken.trim();
      }
      const res = await apiFetch<AuthResponseDto>('core', '/v2/auth/otp/verify', {
        method: 'POST',
        body: payload,
      });

      if (res.mfa_required && res.challenge_token) {
        setMfaChallengeToken(res.challenge_token);
        if (typeof window !== 'undefined' && window.crypto?.subtle) {
          const generated = await generateDevTotpFromBase32(DEV_TOTP_SECRET_BASE32);
          setTotpCode(generated);
        }
        setStatus('idle');
        announceAssertive('B2B role detected. Enter 6-digit TOTP MFA verification code.');
        return;
      }

      setSession({
        accessToken: res.access_token,
        userId: res.user.id,
        role: res.user.role,
        subRole: res.user.sub_role,
        orgId: res.user.org_id,
        mfaVerified: false,
        locale,
      });
      setStatus('success');
      announceAssertive(`Signed in as ${res.user.role}`);
      router.push(redirectHint);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const verifyMfa = async (): Promise<void> => {
    if (!mfaChallengeToken) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<AuthResponseDto>('core', '/v2/auth/mfa/verify', {
        method: 'POST',
        body: {
          challenge_token: mfaChallengeToken,
          totp_code: totpCode.trim(),
        },
      });
      setSession({
        accessToken: res.access_token,
        userId: res.user.id,
        role: res.user.role,
        subRole: res.user.sub_role,
        orgId: res.user.org_id,
        mfaVerified: true,
        locale,
      });
      setStatus('success');
      announceAssertive(`MFA verified. Signed in as ${res.user.role}`);
      router.push(redirectHint);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 space-y-4">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div>
            <h1 className="text-xl font-extrabold text-[#075353]">
              Phone OTP + Optional ABHA Link + B2B TOTP MFA
            </h1>
            <p className="text-sm text-[var(--text-secondary)]">
              Select a pilot corridor role below or enter any registered E.164 phone number. Emergency SOS never requires sign-in.
            </p>
          </div>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            INV-10 / RBAC
          </span>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-bold text-[var(--text-secondary)]">Quick Pilot Role Presets</p>
          <div className="flex flex-wrap gap-2">
            {PILOT_ACCOUNTS.map((acct) => (
              <button
                key={acct.phone}
                type="button"
                onClick={() => {
                  setPhone(acct.phone);
                  setRedirectHint(acct.redirectTo);
                  setChallengeId(null);
                  setMfaChallengeToken(null);
                }}
                className={`min-h-[48px] px-3 py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                  phone === acct.phone
                    ? 'bg-[#0B6E6E] text-white border-[#0B6E6E]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[#E6F4F4]'
                }`}
              >
                {acct.label} {acct.mfa ? '(MFA)' : ''}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold">Phone Number (E.164)</span>
            <input
              type="tel"
              data-testid="login-phone-input"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-semibold"
              placeholder="+919848000001"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-bold">Optional ABHA Link Token</span>
            <input
              type="text"
              data-testid="login-abha-input"
              value={abhaToken}
              onChange={(e) => setAbhaToken(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-semibold"
              placeholder="ABHA-LINK-OPTIONAL"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="request-otp-btn"
            onClick={() => {
              void requestOtp();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] hover:bg-[#075353] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <Smartphone className="w-4 h-4" aria-hidden="true" />
            <span>Request 6-Digit OTP</span>
          </button>
          {challengeId ? (
            <span className="text-xs font-mono text-[#047857] bg-[#ECFDF5] px-3 py-2 rounded-xl border border-emerald-200">
              Challenge active: {challengeId.slice(0, 8)}…
            </span>
          ) : null}
        </div>

        {!mfaChallengeToken ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4 space-y-3">
            <label className="block space-y-1.5 max-w-xs">
              <span className="text-xs font-bold">6-Digit OTP Code</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                data-testid="login-otp-input"
                value={otpCode}
                onChange={(e) => setOtpCode(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono font-bold text-lg"
              />
            </label>
            <button
              type="button"
              data-testid="verify-otp-btn"
              onClick={() => {
                void verifyOtp();
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#075353] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
              <span>Verify OTP</span>
            </button>
          </div>
        ) : (
          <div
            data-testid="mfa-challenge-panel"
            className="rounded-2xl border-2 border-[#0B6E6E] bg-[#E6F4F4] p-4 space-y-3"
          >
            <div className="flex items-center gap-2 font-extrabold text-sm text-[#075353]">
              <ShieldCheck className="w-5 h-5" aria-hidden="true" />
              <span>Step 2: B2B TOTP MFA Verification Required</span>
            </div>
            <p className="text-xs text-[#075353]">
              Dev Pilot Secret: <code className="font-mono font-bold">{DEV_TOTP_SECRET_BASE32}</code>
            </p>
            <label className="block space-y-1.5 max-w-xs">
              <span className="text-xs font-bold text-[#075353]">6-Digit TOTP Code</span>
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                data-testid="login-totp-input"
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value)}
                className="w-full min-h-[48px] px-3 rounded-xl border border-[#0B6E6E] bg-white font-mono font-bold text-lg"
              />
            </label>
            <button
              type="button"
              data-testid="verify-mfa-btn"
              onClick={() => {
                void verifyMfa();
              }}
              className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
            >
              <KeyRound className="w-4 h-4" aria-hidden="true" />
              <span>Complete MFA &amp; Enter Workspace</span>
            </button>
          </div>
        )}

        {status === 'loading' ? <StateBoundary status="loading" /> : null}
        {status === 'error' ? (
          <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
        ) : null}
      </div>
    </div>
  );
}
