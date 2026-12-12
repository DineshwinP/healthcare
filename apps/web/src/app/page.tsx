'use client';

import React from 'react';
import Link from 'next/link';
import {
  Ambulance,
  HeartPulse,
  Pill,
  Stethoscope,
  Building2,
  FlaskConical,
  ShieldCheck,
  Truck,
  FileSpreadsheet,
  Mic,
  UserPlus,
  Lock,
} from 'lucide-react';
import { useAppState } from '@/components/AppProviders';

interface RoleWorkspaceCard {
  roleCode: string;
  title: string;
  subtitle: string;
  href: string;
  badge: string;
  icon: React.ReactNode;
  accentClass: string;
}

const WORKSPACES: readonly RoleWorkspaceCard[] = [
  {
    roleCode: 'PUBLIC_EMERGENCY',
    title: 'Zero-Login Emergency SOS (P-SOS-01..03)',
    subtitle: 'Roadside emergency intake, GPS/landmark fallback, zero-commercial specialist ranking & parallel ambulance.',
    href: '/sos',
    badge: 'No Login Required · INV-01/02',
    icon: <Ambulance className="w-6 h-6 text-[#991B1B]" aria-hidden="true" />,
    accentClass: 'border-red-300 bg-[#FEF2F2]',
  },
  {
    roleCode: 'PATIENT / FAMILY_CAREGIVER',
    title: 'Family Health Twin & Provenance',
    subtitle: 'Upload clinical PDFs/photos, resolve AMBER_REVIEW gates, inspect 3-mode provenance & amended history.',
    href: '/app/twin',
    badge: 'Patient & Caregiver · INV-07',
    icon: <HeartPulse className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'PATIENT / PILLBOX',
    title: 'Offline-Ready Pillbox & Refill Ledger',
    subtitle: 'Web Crypto AES-GCM offline daily doses, snooze caps, and conservative vs optimistic strip runway.',
    href: '/app/pillbox',
    badge: 'Offline Cached · AC-15',
    icon: <Pill className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'CLINICIAN',
    title: 'Clinician Loop 4B & Signed e-Rx',
    subtitle: 'CAS specialist accept/decline, split room + Twin brief, BLS→ALS/ICU upgrade, ML-DSA-65 e-Rx.',
    href: '/clinician',
    badge: 'B2B MFA · INV-03/06/08',
    icon: <Stethoscope className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'HOSPITAL_STAFF',
    title: 'Hospital Dispatch, ER Beds, Blood & Pre-Audit',
    subtitle: 'Fleet takeover plans, atomic bed holds + ADT quarantine, concentric Blood SOS, variance flag audit.',
    href: '/hospital',
    badge: 'B2B MFA · Loop 4B',
    icon: <Building2 className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'PHARMACIST',
    title: 'Pharmacy Control Plane',
    subtitle: 'Sole-writer inventory CSV staging, POS shortfall quarantine, rx.superseded.v1 ack & double-entry ledger.',
    href: '/pharmacy',
    badge: 'B2B MFA · INV-04/05/06',
    icon: <Pill className="w-6 h-6 text-[#1D4ED8]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'DIAGNOSTIC_STAFF',
    title: 'Diagnostics Control Plane',
    subtitle: 'NABL scope & asset availability controls plus structured LOINC/UCUM accession result publishing.',
    href: '/diagnostics',
    badge: 'B2B MFA · AC-11',
    icon: <FlaskConical className="w-6 h-6 text-[#1D4ED8]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'PAYER_TPA_REVIEWER',
    title: 'Payer / TPA Scoped Claim Review',
    subtitle: 'Live CLAIM_REVIEW consent-enforced claim adjudication with immutable access audit trail.',
    href: '/payer',
    badge: 'B2B MFA · INV-08',
    icon: <FileSpreadsheet className="w-6 h-6 text-[#6D28D9]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'FIELD_PARTNER',
    title: 'Field Partner PWA (Isolated Sub-Roles)',
    subtitle: 'Strict isolated tabs for DRIVER, PARAMEDIC, RN (Home IV + aseptic), and ATTENDANT (ADL + OTP).',
    href: '/field',
    badge: 'Strict Isolation · AC-08',
    icon: <Truck className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
  {
    roleCode: 'GOVERNANCE_OPS',
    title: 'Governance, 2-Person Nominee & Breach Console',
    subtitle: 'Provider KYC approval, DPDP §14 nominee dual-signoff, 6h CERT-In + 72h DPBI clocks, 180d India WORM.',
    href: '/governance',
    badge: 'B2B MFA · INV-10',
    icon: <ShieldCheck className="w-6 h-6 text-[#6D28D9]" aria-hidden="true" />,
    accentClass: 'border-[var(--border)] bg-[var(--bg-card)]',
  },
];

export default function HomeLauncherPage() {
  const { activeMember, session } = useAppState();

  return (
    <div className="space-y-6">
      {/* Hero SOS + Quick Entry */}
      <section className="rounded-3xl bg-gradient-to-br from-[#0B6E6E] to-[#075353] text-white p-6 shadow-md flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 max-w-2xl">
            <span className="inline-block px-3 py-1 rounded-full bg-white/15 text-xs font-extrabold">
              AarogyaTwin v1 · India Pilot Corridor (Hyderabad)
            </span>
            <h1 className="text-2xl font-black tracking-tight">
              Voice-First Accessible Family Health Twin &amp; 60-Second Emergency Coordination
            </h1>
            <p className="text-sm text-teal-50">
              Active member: <strong>{activeMember.full_name}</strong> ({activeMember.relationship} ·{' '}
              {activeMember.care_timezone}).{' '}
              {session ? `Signed in as ${session.role}.` : 'Public SOS works immediately with zero login.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/sos"
              data-testid="hero-sos-cta"
              className="min-h-[48px] px-6 py-3 rounded-2xl bg-[#DC2626] hover:bg-[#991B1B] text-white font-extrabold text-sm inline-flex items-center gap-2 shadow-sm"
            >
              <Ambulance className="w-5 h-5" aria-hidden="true" />
              <span>Start Zero-Login SOS</span>
            </Link>
            <Link
              href="/login"
              data-testid="hero-login-cta"
              className="min-h-[48px] px-5 py-3 rounded-2xl bg-white text-[#075353] hover:bg-teal-50 font-extrabold text-sm inline-flex items-center gap-2"
            >
              <Lock className="w-4 h-4" aria-hidden="true" />
              <span>OTP / MFA Sign In</span>
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap gap-2 pt-2">
          <Link
            href="/app/family"
            className="min-h-[48px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-2"
          >
            <UserPlus className="w-4 h-4" aria-hidden="true" />
            <span>Family MPI &amp; Minors</span>
          </Link>
          <Link
            href="/app/pharmacy"
            className="min-h-[48px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-2"
          >
            <Pill className="w-4 h-4" aria-hidden="true" />
            <span>10-Min Pharmacy Quote Lock</span>
          </Link>
          <Link
            href="/app/diagnostics"
            className="min-h-[48px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-2"
          >
            <FlaskConical className="w-4 h-4" aria-hidden="true" />
            <span>2-Site Lab Matcher</span>
          </Link>
          <Link
            href="/app/voice"
            className="min-h-[48px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-white font-bold text-xs inline-flex items-center gap-2"
          >
            <Mic className="w-4 h-4" aria-hidden="true" />
            <span>9-Language Voice Planner</span>
          </Link>
        </div>
      </section>

      {/* All 10 Role Workspaces */}
      <section aria-labelledby="workspaces-heading" className="space-y-3">
        <h2 id="workspaces-heading" className="text-lg font-extrabold text-[var(--text-primary)]">
          All 10 Role Workspaces
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {WORKSPACES.map((ws) => (
            <Link
              key={ws.href}
              href={ws.href}
              data-testid={`workspace-card-${ws.href.replace(/\//g, '-')}`}
              className={`rounded-2xl border p-5 flex flex-col justify-between gap-4 shadow-xs hover:border-[#0B6E6E] transition-colors min-h-[140px] ${ws.accentClass}`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="p-2.5 rounded-xl bg-[var(--bg-subtle)]">{ws.icon}</span>
                  <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#E6F4F4] text-[#075353]">
                    {ws.badge}
                  </span>
                </div>
                <h3 className="font-extrabold text-base text-[var(--text-primary)]">{ws.title}</h3>
                <p className="text-sm text-[var(--text-secondary)]">{ws.subtitle}</p>
              </div>
              <span className="text-xs font-extrabold text-[#0B6E6E] underline">
                Open {ws.roleCode} Workspace →
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
