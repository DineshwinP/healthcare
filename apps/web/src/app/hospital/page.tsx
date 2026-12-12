'use client';

import React from 'react';
import Link from 'next/link';
import { Ambulance, BedDouble, Droplets, FileSearch, Building2 } from 'lucide-react';

const HOSPITAL_SUBWORKSPACES = [
  {
    href: '/hospital/dispatch',
    title: 'H-SOS-01 · Fleet Dispatch & BLS→ALS Takeover',
    desc: 'Merged caller+clinician dispatch, owned & contracted ambulances, fence_epoch takeover.',
    icon: <Ambulance className="w-6 h-6 text-[#DC2626]" aria-hidden="true" />,
  },
  {
    href: '/hospital/er',
    title: 'H-SOS-02 · Atomic Bed Board & ER Readback',
    desc: 'Single active bed hold lock, HMS ADT conflict quarantine, +30s ER handover ack.',
    icon: <BedDouble className="w-6 h-6 text-[#0B6E6E]" aria-hidden="true" />,
  },
  {
    href: '/hospital/blood',
    title: 'Blood / SDP Concentric Ring Lifeline',
    desc: 'Officer-verified blood SOS, 5/10/15/20km rings, <3s auto-closure fan-out on reserve.',
    icon: <Droplets className="w-6 h-6 text-[#991B1B]" aria-hidden="true" />,
  },
  {
    href: '/hospital/audit',
    title: 'Claims Pre-Audit & Variance Flag Workbench',
    desc: 'Resolve price variances with signed reasons before NHCX claim export.',
    icon: <FileSearch className="w-6 h-6 text-[#1D4ED8]" aria-hidden="true" />,
  },
] as const;

export default function HospitalHubPage() {
  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Building2 className="w-6 h-6" aria-hidden="true" />
            <span>Hospital Operations Control Plane</span>
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            Sub-role segmented portals for Fleet Planners, Bed Managers, Blood Officers, and Bill Reviewers.
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
          B2B TOTP MFA · INV-03
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {HOSPITAL_SUBWORKSPACES.map((item) => (
          <Link
            key={item.href}
            href={item.href}
            className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-2 hover:border-[#0B6E6E]"
          >
            <div className="p-2.5 rounded-xl bg-[var(--bg-subtle)] w-fit">{item.icon}</div>
            <h2 className="font-extrabold text-base">{item.title}</h2>
            <p className="text-sm text-[var(--text-secondary)]">{item.desc}</p>
            <span className="inline-block text-xs font-extrabold text-[#0B6E6E] underline">
              Open Module →
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}
