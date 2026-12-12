'use client';

import React from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import * as Switch from '@radix-ui/react-switch';
import {
  PhoneCall,
  ShieldAlert,
  Volume2,
  Wifi,
  WifiOff,
  Clock,
  Eye,
  Accessibility,
  UserCheck,
} from 'lucide-react';
import { LOCALE_METADATA, SUPPORTED_LOCALES, isSupportedLocale } from '@/i18n/locales';
import { announceAssertive, useAssertiveAnnouncements } from '@/lib/a11y';
import { useAppState } from './AppProviders';

interface NavRouteItem {
  href: string;
  key:
    | 'home'
    | 'sos'
    | 'family'
    | 'twin'
    | 'pillbox'
    | 'refills'
    | 'pharmacy'
    | 'diagnostics'
    | 'care'
    | 'consent'
    | 'voice'
    | 'clinician'
    | 'hospital'
    | 'pharmacyOps'
    | 'diagnosticsOps'
    | 'payer'
    | 'field'
    | 'governance'
    | 'login';
  testId: string;
}

const WORKSPACE_NAV_ITEMS: readonly NavRouteItem[] = [
  { href: '/', key: 'home', testId: 'nav-home' },
  { href: '/sos', key: 'sos', testId: 'nav-sos' },
  { href: '/login', key: 'login', testId: 'nav-login' },
  { href: '/app/family', key: 'family', testId: 'nav-family' },
  { href: '/app/twin', key: 'twin', testId: 'nav-twin' },
  { href: '/app/pillbox', key: 'pillbox', testId: 'nav-pillbox' },
  { href: '/app/refills', key: 'refills', testId: 'nav-refills' },
  { href: '/app/pharmacy', key: 'pharmacy', testId: 'nav-pharmacy' },
  { href: '/app/diagnostics', key: 'diagnostics', testId: 'nav-diagnostics' },
  { href: '/app/care', key: 'care', testId: 'nav-care' },
  { href: '/app/consent', key: 'consent', testId: 'nav-consent' },
  { href: '/app/voice', key: 'voice', testId: 'nav-voice' },
  { href: '/clinician', key: 'clinician', testId: 'nav-clinician' },
  { href: '/hospital', key: 'hospital', testId: 'nav-hospital' },
  { href: '/pharmacy', key: 'pharmacyOps', testId: 'nav-pharmacy-ops' },
  { href: '/diagnostics', key: 'diagnosticsOps', testId: 'nav-diagnostics-ops' },
  { href: '/payer', key: 'payer', testId: 'nav-payer' },
  { href: '/field', key: 'field', testId: 'nav-field' },
  { href: '/governance', key: 'governance', testId: 'nav-governance' },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const tShell = useTranslations('shell');
  const tNav = useTranslations('nav');
  const liveAnnouncement = useAssertiveAnnouncements();
  const {
    session,
    members,
    activeMemberId,
    activeMember,
    switchMember,
    caregiverTimezone,
    locale,
    changeLocale,
    seniorMode,
    setSeniorMode,
    highContrast,
    setHighContrast,
    offlinePreview,
    setOfflinePreview,
    isOnline,
    lastSyncedAt,
    speak,
  } = useAppState();

  return (
    <div className="min-h-screen flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)] overflow-x-hidden">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:bg-[#0B6E6E] focus:text-white focus:px-4 focus:py-3 focus:rounded-lg focus:font-bold"
      >
        {tShell('skipToContent')}
      </a>

      {/* Assertive screen-reader emergency live region (T4B-20) */}
      <div
        data-testid="emergency-live-region"
        role="status"
        aria-live="assertive"
        aria-atomic="true"
        className="sr-only"
      >
        {liveAnnouncement.message}
      </div>

      {/* Persistent Global 112 / 108 Emergency Direct-Dial Strip (Always rendered offline or on API errors) */}
      <div
        role="region"
        aria-label="Global Emergency Direct Dial"
        data-testid="global-emergency-strip"
        className="bg-[#991B1B] text-white px-4 py-2 flex flex-wrap items-center justify-between gap-2 border-b border-red-900"
      >
        <div className="flex items-center gap-2 font-bold text-sm">
          <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>{tShell('emergencyStrip')}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="tel:112"
            data-testid="dial-112"
            onClick={() => announceAssertive('Dialing 112 National Emergency Services')}
            className="min-h-[48px] min-w-[48px] px-4 py-2 rounded-full bg-white text-[#991B1B] font-extrabold text-sm inline-flex items-center gap-2 hover:bg-red-50 focus-visible:outline-3 focus-visible:outline-white"
          >
            <PhoneCall className="w-4 h-4" aria-hidden="true" />
            <span>{tShell('dial112')}</span>
          </a>
          <a
            href="tel:108"
            data-testid="dial-108"
            onClick={() => announceAssertive('Dialing 108 Emergency Ambulance')}
            className="min-h-[48px] min-w-[48px] px-4 py-2 rounded-full bg-red-800 border border-white/60 text-white font-extrabold text-sm inline-flex items-center gap-2 hover:bg-red-700 focus-visible:outline-3 focus-visible:outline-white"
          >
            <PhoneCall className="w-4 h-4" aria-hidden="true" />
            <span>{tShell('dial108')}</span>
          </a>
        </div>
      </div>

      {/* Offline / Degraded Timestamp Banner */}
      {!isOnline && (
        <div
          role="alert"
          data-testid="offline-status-banner"
          className="bg-[#FFFBEB] text-[#92400E] border-b border-[#F59E0B] px-4 py-2 flex flex-wrap items-center justify-between gap-2 text-sm font-bold"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>
              Offline — Last synced {lastSyncedAt ?? 'Not yet synced'} (Pillbox &amp; Emergency Card cached; quotes &amp; checkout locked)
            </span>
          </span>
        </div>
      )}

      {/* Primary Header Bar */}
      <header className="bg-[var(--bg-card)] border-b border-[var(--border)] px-4 py-3">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href="/"
              className="min-h-[48px] px-3 py-2 rounded-xl bg-[#0B6E6E] text-white font-extrabold inline-flex items-center gap-2 hover:bg-[#075353]"
            >
              <span>{tShell('appName')}</span>
              <span className="text-xs font-semibold bg-white/20 px-2 py-0.5 rounded-full">v1</span>
            </Link>

            {/* Member Switcher with Care TZ vs Caregiver TZ */}
            <div className="flex flex-wrap items-center gap-2 bg-[var(--bg-subtle)] border border-[var(--border)] rounded-xl px-3 py-1.5">
              <label htmlFor="member-switcher" className="text-xs font-bold text-[var(--text-secondary)]">
                {tShell('memberSwitchLabel')}:
              </label>
              <select
                id="member-switcher"
                data-testid="member-switcher"
                value={activeMemberId}
                onChange={(e) => {
                  void switchMember(e.target.value);
                }}
                className="min-h-[48px] bg-transparent font-bold text-sm pr-2 rounded-lg"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.full_name} ({m.relationship})
                  </option>
                ))}
              </select>
              <span
                data-testid="timezone-comparison"
                className="inline-flex items-center gap-1 text-xs font-semibold px-2.5 py-1 rounded-full bg-[#E6F4F4] text-[#075353]"
              >
                <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {tShell('careTimezone')}: {activeMember.care_timezone} · {tShell('caregiverTimezone')}:{' '}
                  {caregiverTimezone}
                </span>
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* 9-Locale Selector */}
            <div className="flex items-center gap-1.5 bg-[#E6F4F4] border border-[#0B6E6E]/30 rounded-xl px-2.5">
              <label htmlFor="locale-switcher" className="text-xs font-bold text-[#075353]">
                {tShell('localeLabel')}
              </label>
              <select
                id="locale-switcher"
                data-testid="locale-switcher"
                value={locale}
                onChange={(e) => {
                  const val = e.target.value;
                  if (isSupportedLocale(val)) {
                    changeLocale(val);
                  }
                }}
                className="min-h-[48px] bg-transparent text-[#075353] font-bold text-sm rounded-lg"
              >
                {SUPPORTED_LOCALES.map((loc) => (
                  <option key={loc} value={loc}>
                    {LOCALE_METADATA[loc].nativeLabel} ({LOCALE_METADATA[loc].label})
                  </option>
                ))}
              </select>
            </div>

            {/* Senior-First 18pt+ Switch */}
            <div className="min-h-[48px] px-3 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] inline-flex items-center gap-2">
              <Accessibility className="w-4 h-4 text-[#0B6E6E]" aria-hidden="true" />
              <label htmlFor="senior-mode-switch" className="text-xs font-bold cursor-pointer">
                {tShell('seniorMode')}
              </label>
              <Switch.Root
                id="senior-mode-switch"
                data-testid="senior-mode-switch"
                checked={seniorMode}
                onCheckedChange={(checked) => {
                  setSeniorMode(checked);
                  announceAssertive(checked ? 'Senior 18pt+ mode enabled' : 'Standard text scale enabled');
                }}
                className="w-12 h-7 bg-slate-300 rounded-full relative data-[state=checked]:bg-[#0B6E6E] transition-colors cursor-pointer"
              >
                <Switch.Thumb className="block w-5 h-5 bg-white rounded-full shadow translate-x-1 transition-transform data-[state=checked]:translate-x-6" />
              </Switch.Root>
            </div>

            {/* High Contrast Switch */}
            <div className="min-h-[48px] px-3 py-1 rounded-xl border border-[var(--border)] bg-[var(--bg-card)] inline-flex items-center gap-2">
              <Eye className="w-4 h-4 text-[#0B6E6E]" aria-hidden="true" />
              <label htmlFor="contrast-mode-switch" className="text-xs font-bold cursor-pointer">
                {tShell('highContrast')}
              </label>
              <Switch.Root
                id="contrast-mode-switch"
                data-testid="contrast-mode-switch"
                checked={highContrast}
                onCheckedChange={(checked) => {
                  setHighContrast(checked);
                  announceAssertive(checked ? 'High contrast mode enabled' : 'Standard contrast enabled');
                }}
                className="w-12 h-7 bg-slate-300 rounded-full relative data-[state=checked]:bg-[#0B6E6E] transition-colors cursor-pointer"
              >
                <Switch.Thumb className="block w-5 h-5 bg-white rounded-full shadow translate-x-1 transition-transform data-[state=checked]:translate-x-6" />
              </Switch.Root>
            </div>

            {/* Offline Preview Switch */}
            <button
              type="button"
              data-testid="offline-preview-toggle"
              onClick={() => {
                const next = !offlinePreview;
                setOfflinePreview(next);
                announceAssertive(next ? 'Offline mode enabled' : 'Live sync restored');
              }}
              className={`min-h-[48px] min-w-[48px] px-3 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer ${
                isOnline
                  ? 'bg-[#ECFDF5] text-[#047857] border-[#6EE7B7]'
                  : 'bg-[#FFFBEB] text-[#92400E] border-[#F59E0B]'
              }`}
            >
              {isOnline ? <Wifi className="w-4 h-4" aria-hidden="true" /> : <WifiOff className="w-4 h-4" aria-hidden="true" />}
              <span>{isOnline ? tShell('onlineBadge') : tShell('offlineBadge')}</span>
            </button>

            {/* Speak Aloud */}
            <button
              type="button"
              data-testid="speak-aloud-btn"
              onClick={() =>
                speak(
                  `${tShell('appName')}. ${activeMember.full_name}. ${
                    liveAnnouncement.message || tShell('emergencyStrip')
                  }`,
                )
              }
              aria-label={tShell('speakAloud')}
              className="min-h-[48px] min-w-[48px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] text-[#075353] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#E6F4F4]"
            >
              <Volume2 className="w-4 h-4" aria-hidden="true" />
              <span>{tShell('speakAloud')}</span>
            </button>

            {/* Session Badge */}
            {session ? (
              <span
                data-testid="session-role-badge"
                className="min-h-[48px] px-3 rounded-xl bg-[#EFF6FF] border border-blue-200 text-[#1D4ED8] text-xs font-bold inline-flex items-center gap-1.5"
              >
                <UserCheck className="w-4 h-4" aria-hidden="true" />
                <span>
                  {session.role}
                  {session.subRole !== 'NONE' ? ` · ${session.subRole}` : ''}
                </span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Keyboard-accessible Role Workspace Navigation */}
        <nav
          aria-label="Role workspaces"
          className="max-w-7xl mx-auto mt-3 pt-2 border-t border-[var(--border)] flex flex-wrap gap-1.5"
        >
          {WORKSPACE_NAV_ITEMS.map((item) => {
            const active =
              item.href === '/'
                ? pathname === '/'
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const isSos = item.href === '/sos';
            return (
              <Link
                key={item.href}
                href={item.href}
                data-testid={item.testId}
                aria-current={active ? 'page' : undefined}
                className={`min-h-[48px] min-w-[48px] px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center transition-colors ${
                  active
                    ? isSos
                      ? 'bg-[#DC2626] text-white'
                      : 'bg-[#0B6E6E] text-white'
                    : isSos
                      ? 'bg-[#FEF2F2] text-[#991B1B] border border-red-300 hover:bg-red-100'
                      : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border border-[var(--border)] hover:bg-[#E6F4F4]'
                }`}
              >
                {tNav(item.key)}
              </Link>
            );
          })}
        </nav>
      </header>

      <main id="main-content" className="flex-1 w-full max-w-7xl mx-auto px-4 py-6">
        {children}
      </main>
    </div>
  );
}
