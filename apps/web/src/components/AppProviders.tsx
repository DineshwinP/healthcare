'use client';

import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { QueryClientProvider, type QueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import {
  DEFAULT_LOCALE,
  LOCALE_METADATA,
  isSupportedLocale,
  type SupportedLocale,
} from '@/i18n/locales';
import {
  apiFetch,
  createAppQueryClient,
  switchActiveMember,
} from '@/lib/api-client';
import {
  announceAssertive,
  applyAccessibilityDocumentFlags,
  speakTextInLocale,
} from '@/lib/a11y';
import {
  PILOT_IDS,
  type AuthSession,
  type FamilyMemberRecord,
} from '@/lib/types';

const DEFAULT_MEMBERS: FamilyMemberRecord[] = [
  {
    id: PILOT_IDS.MEMBER_SELF,
    family_id: PILOT_IDS.FAMILY_1,
    full_name: 'Ramesh Rao',
    dob: '1985-04-12',
    relationship: 'SELF',
    care_timezone: 'Asia/Kolkata',
    is_minor: false,
    tracking_disabled: false,
  },
  {
    id: PILOT_IDS.MEMBER_MOTHER,
    family_id: PILOT_IDS.FAMILY_1,
    full_name: 'Lakshmi Devi',
    dob: '1958-09-01',
    relationship: 'MOTHER',
    care_timezone: 'Asia/Kolkata',
    is_minor: false,
    tracking_disabled: false,
  },
];

export interface AppStateContextValue {
  queryClient: QueryClient;
  session: AuthSession | null;
  setSession: (next: AuthSession | null) => void;
  members: FamilyMemberRecord[];
  setMembers: React.Dispatch<React.SetStateAction<FamilyMemberRecord[]>>;
  activeMemberId: string;
  activeMember: FamilyMemberRecord;
  switchMember: (nextMemberId: string) => Promise<void>;
  caregiverTimezone: string;
  locale: SupportedLocale;
  changeLocale: (nextLocale: SupportedLocale) => void;
  seniorMode: boolean;
  setSeniorMode: (next: boolean) => void;
  highContrast: boolean;
  setHighContrast: (next: boolean) => void;
  browserOnline: boolean;
  offlinePreview: boolean;
  setOfflinePreview: (next: boolean) => void;
  isOnline: boolean;
  lastSyncedAt: string | null;
  setLastSyncedAt: (iso: string | null) => void;
  speak: (text: string) => void;
  refreshFamilyMembers: () => Promise<void>;
}

const AppStateContext = createContext<AppStateContextValue | null>(null);

const SESSION_STORAGE_KEY = 'aarogyatwin.session.v1';
const OFFLINE_PREVIEW_STORAGE_KEY = 'aarogyatwin.offline_preview.v1';

export function AppProviders({
  children,
  initialLocale,
}: {
  children: React.ReactNode;
  initialLocale: SupportedLocale;
}) {
  const router = useRouter();
  const [queryClient] = useState<QueryClient>(() => createAppQueryClient());
  const [session, setSessionState] = useState<AuthSession | null>(null);
  const [members, setMembers] = useState<FamilyMemberRecord[]>(DEFAULT_MEMBERS);
  const [activeMemberId, setActiveMemberId] = useState<string>(PILOT_IDS.MEMBER_SELF);
  const [locale, setLocale] = useState<SupportedLocale>(
    isSupportedLocale(initialLocale) ? initialLocale : DEFAULT_LOCALE,
  );
  const [seniorMode, setSeniorMode] = useState<boolean>(false);
  const [highContrast, setHighContrast] = useState<boolean>(false);
  const [browserOnline, setBrowserOnline] = useState<boolean>(true);
  const [offlinePreview, setOfflinePreviewState] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [caregiverTimezone, setCaregiverTimezone] = useState<string>('Asia/Kolkata');

  useEffect(() => {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz) {
        setCaregiverTimezone(tz);
      }
    } catch {
      setCaregiverTimezone('Asia/Kolkata');
    }

    if (typeof navigator !== 'undefined') {
      setBrowserOnline(navigator.onLine);
    }

    const handleOnline = (): void => {
      setBrowserOnline(true);
      announceAssertive('Network connection restored.');
    };
    const handleOffline = (): void => {
      setBrowserOnline(false);
      announceAssertive('Network offline. Cached Pillbox and Emergency Card remain available.');
    };
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    try {
      const stored = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
      if (stored) {
        const parsed = JSON.parse(stored) as AuthSession;
        if (parsed.accessToken && parsed.userId) {
          setSessionState(parsed);
        }
      }
    } catch {
      // ignore storage errors
    }
    try {
      if (window.sessionStorage.getItem(OFFLINE_PREVIEW_STORAGE_KEY) === 'true') {
        setOfflinePreviewState(true);
      }
    } catch {
      // ignore storage errors
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    applyAccessibilityDocumentFlags({
      seniorMode,
      highContrast,
      locale,
    });
  }, [seniorMode, highContrast, locale]);

  const setSession = useCallback((next: AuthSession | null) => {
    setSessionState(next);
    try {
      if (next) {
        window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(next));
      } else {
        window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const refreshFamilyMembers = useCallback(async (): Promise<void> => {
    if (!session?.accessToken) {
      return;
    }
    try {
      const res = await apiFetch<{ members: FamilyMemberRecord[] }>('core', '/v2/family/members', {
        token: session.accessToken,
      });
      if (res.members.length > 0) {
        setMembers(res.members);
        const firstMember = res.members[0];
        if (firstMember && !res.members.some((m) => m.id === activeMemberId)) {
          setActiveMemberId(firstMember.id);
        }
      }
    } catch {
      // keep existing roster when API unavailable
    }
  }, [session?.accessToken, activeMemberId]);

  useEffect(() => {
    if (session?.accessToken) {
      void refreshFamilyMembers();
    }
  }, [session?.accessToken, refreshFamilyMembers]);

  const switchMember = useCallback(
    async (nextMemberId: string): Promise<void> => {
      await switchActiveMember({
        queryClient,
        nextMemberId,
        onMemberChange: (id) => {
          setActiveMemberId(id);
          const found = members.find((m) => m.id === id);
          announceAssertive(
            `Switched active family member to ${found?.full_name ?? id}. Query cache cleared and pending confirmations cancelled.`,
          );
        },
      });
    },
    [queryClient, members],
  );

  const changeLocale = useCallback(
    (nextLocale: SupportedLocale): void => {
      setLocale(nextLocale);
      if (typeof document !== 'undefined') {
        document.cookie = `NEXT_LOCALE=${nextLocale}; path=/; max-age=31536000; SameSite=Lax`;
      }
      announceAssertive(`Language changed to ${LOCALE_METADATA[nextLocale].label}`);
      router.refresh();
    },
    [router],
  );

  const speak = useCallback(
    (text: string): void => {
      speakTextInLocale(text, locale);
    },
    [locale],
  );

  const activeMember = useMemo<FamilyMemberRecord>(() => {
    return members.find((m) => m.id === activeMemberId) ?? members[0] ?? DEFAULT_MEMBERS[0]!;
  }, [members, activeMemberId]);

  const setOfflinePreview = useCallback(
    (next: boolean | ((prev: boolean) => boolean)): void => {
      const persist = (resolved: boolean): void => {
        if (typeof window !== 'undefined') {
          try {
            if (resolved) {
              window.sessionStorage.setItem(OFFLINE_PREVIEW_STORAGE_KEY, 'true');
            } else {
              window.sessionStorage.removeItem(OFFLINE_PREVIEW_STORAGE_KEY);
            }
          } catch {
            // ignore storage errors
          }
        }
      };
      if (typeof next === 'function') {
        setOfflinePreviewState((prev) => {
          const resolved = next(prev);
          persist(resolved);
          return resolved;
        });
        return;
      }
      persist(next);
      setOfflinePreviewState(next);
    },
    [],
  );

  const isOnline = browserOnline && !offlinePreview;

  const value = useMemo<AppStateContextValue>(
    () => ({
      queryClient,
      session,
      setSession,
      members,
      setMembers,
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
      browserOnline,
      offlinePreview,
      setOfflinePreview,
      isOnline,
      lastSyncedAt,
      setLastSyncedAt,
      speak,
      refreshFamilyMembers,
    }),
    [
      queryClient,
      session,
      setSession,
      members,
      activeMemberId,
      activeMember,
      switchMember,
      caregiverTimezone,
      locale,
      changeLocale,
      seniorMode,
      highContrast,
      browserOnline,
      offlinePreview,
      isOnline,
      lastSyncedAt,
      speak,
      refreshFamilyMembers,
    ],
  );

  return (
    <QueryClientProvider client={queryClient}>
      <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
    </QueryClientProvider>
  );
}

export function useAppState(): AppStateContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used inside AppProviders');
  }
  return ctx;
}
