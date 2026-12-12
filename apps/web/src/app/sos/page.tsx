'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  Ambulance,
  MapPin,
  Search,
  AlertOctagon,
  Navigation,
  Phone,
} from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import type { SpecialistSearchItem } from '@/lib/types';

type GpsStatus = 'LOCATING' | 'READY' | 'DENIED' | 'OFFLINE';

const PROBLEM_CODES = [
  'chest_pain',
  'head_trauma',
  'possible_stroke',
  'burn',
  'pediatric_seizure',
  'obstetric_emergency',
] as const;

type ProblemCode = (typeof PROBLEM_CODES)[number];

export default function PublicSosIntakePage() {
  const router = useRouter();
  const tSos = useTranslations('sos');
  const { isOnline, locale, activeMemberId, session } = useAppState();

  const [gpsStatus, setGpsStatus] = useState<GpsStatus>(isOnline ? 'LOCATING' : 'OFFLINE');
  const [coords, setCoords] = useState<{ lat: number; lon: number; accuracy_m?: number } | null>({
    lat: 17.392,
    lon: 78.481,
    accuracy_m: 12,
  });
  const [selectedProblem, setSelectedProblem] = useState<ProblemCode>('chest_pain');
  const [transcript, setTranscript] = useState<string>('Chest pain with shortness of breath near Jubilee Hills');
  const [landmark, setLandmark] = useState<string>('MVP Road Junction, Hyderabad');
  const [callbackPhone, setCallbackPhone] = useState<string>('');
  const [submitStatus, setSubmitStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const probeGps = (): void => {
    if (!isOnline) {
      setGpsStatus('OFFLINE');
      return;
    }
    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setGpsStatus('DENIED');
      setCoords(null);
      return;
    }
    setGpsStatus('LOCATING');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({
          lat: Number(pos.coords.latitude.toFixed(6)),
          lon: Number(pos.coords.longitude.toFixed(6)),
          accuracy_m: Math.round(pos.coords.accuracy),
        });
        setGpsStatus('READY');
      },
      () => {
        // Keep manual landmark fallback ready when permission denied or unavailable
        setGpsStatus('DENIED');
        setCoords(null);
      },
      { timeout: 3000, maximumAge: 60_000 },
    );
  };

  useEffect(() => {
    if (!isOnline) {
      setGpsStatus('OFFLINE');
    } else {
      probeGps();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOnline]);

  const handleProblemSelect = (code: ProblemCode): void => {
    setSelectedProblem(code);
    const label = tSos(`problems.${code}`);
    setTranscript(`${label} — urgent triage requested`);
    announceAssertive(`Selected emergency category: ${label}`);
  };

  const handleFindSpecialists = async (): Promise<void> => {
    setSubmitStatus('loading');
    setErrorObj(null);

    const searchPayload: {
      locale: string;
      radius_m: number;
      origin?: { lat: number; lon: number; accuracy_m?: number };
      landmark?: string;
      problem_code: string;
      confirmed_text: string;
    } = {
      locale,
      radius_m: 25000,
      problem_code: selectedProblem,
      confirmed_text: transcript.trim() || tSos(`problems.${selectedProblem}`),
    };

    if (coords) {
      searchPayload.origin = coords;
    } else if (landmark.trim().length >= 2) {
      searchPayload.landmark = landmark.trim();
    }

    try {
      const res = await apiFetch<{
        mode: 'SPECIALIST' | 'GENERAL_ER' | 'DESK';
        cards?: SpecialistSearchItem[];
        doctors?: SpecialistSearchItem[];
      }>('emergency', '/v2/sos/doctors/search', {
        method: 'POST',
        body: searchPayload,
      });

      const list = res.cards ?? res.doctors ?? [];
      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          'aarogyatwin.sos.search',
          JSON.stringify({
            problemCode: selectedProblem,
            confirmedText: searchPayload.confirmed_text,
            origin: coords,
            landmark: landmark.trim(),
            callbackPhone: callbackPhone.trim(),
            mode: res.mode,
            doctors: list,
          }),
        );
      }

      announceAssertive(`Found ${list.length} verified on-duty specialists in ${res.mode} mode.`);
      router.push('/sos/specialists');
    } catch (err) {
      setErrorObj(err);
      setSubmitStatus('error');
    }
  };

  const handleRequestAmbulanceNow = async (): Promise<void> => {
    setSubmitStatus('loading');
    setErrorObj(null);
    const incidentNonce = generateUuid();

    const createPayload: {
      client_incident_nonce: string;
      pickup?: { lat: number; lon: number; accuracy_m?: number };
      landmark?: string;
      callback_phone?: string;
      confirmed_problem_code: string;
      patient_member_id?: string;
    } = {
      client_incident_nonce: incidentNonce,
      confirmed_problem_code: selectedProblem,
    };

    if (coords) {
      createPayload.pickup = coords;
    }
    if (landmark.trim().length >= 2) {
      createPayload.landmark = landmark.trim();
    }
    if (/^\+[1-9]\d{6,14}$/.test(callbackPhone.trim())) {
      createPayload.callback_phone = callbackPhone.trim();
    }
    if (session?.accessToken) {
      createPayload.patient_member_id = activeMemberId;
    }

    try {
      const created = await apiFetch<{
        case_id: string;
        case_receipt: string;
        state: string;
      }>('emergency', '/v2/sos', {
        method: 'POST',
        body: createPayload,
        isConfirmation: true,
      });

      await apiFetch<{ dispatch_id: string; state: string }>(
        'emergency',
        `/v2/sos/cases/${created.case_id}/ambulance`,
        {
          method: 'POST',
          caseReceipt: created.case_receipt,
          body: {
            actor_kind: 'CALLER',
            ...(coords ? { pickup: coords } : {}),
            ...(landmark.trim().length >= 2 ? { landmark: landmark.trim() } : {}),
          },
          isConfirmation: true,
        },
      );

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          `aarogyatwin.sos.receipt.${created.case_id}`,
          created.case_receipt,
        );
      }

      announceAssertive(
        `Emergency case ${created.case_id} active. Ambulance dispatched immediately without waiting for doctor consent.`,
      );
      router.push(`/sos/case/${created.case_id}`);
    } catch (err) {
      setErrorObj(err);
      setSubmitStatus('error');
    }
  };

  const gpsBadgeClass =
    gpsStatus === 'READY'
      ? 'bg-[#ECFDF5] text-[#047857] border-[#6EE7B7]'
      : gpsStatus === 'LOCATING'
        ? 'bg-[#EFF6FF] text-[#1D4ED8] border-blue-300'
        : 'bg-[#FFFBEB] text-[#92400E] border-[#F59E0B]';

  const gpsText =
    gpsStatus === 'READY'
      ? `${tSos('gpsReady')} (±${coords?.accuracy_m ?? 12}m)`
      : gpsStatus === 'LOCATING'
        ? tSos('gpsLocating')
        : gpsStatus === 'DENIED'
          ? tSos('gpsDenied')
          : tSos('gpsOffline');

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      {/* Zero-Login Guarantee Banner */}
      <section className="rounded-2xl border-2 border-[#FCA5A5] bg-[#FEF2F2] p-5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-black text-[#991B1B] inline-flex items-center gap-2">
            <AlertOctagon className="w-6 h-6 shrink-0" aria-hidden="true" />
            <span>{tSos('title')}</span>
          </h1>
          <span
            data-testid="gps-status-badge"
            className={`px-3 py-1.5 rounded-full border text-xs font-extrabold inline-flex items-center gap-1.5 ${gpsBadgeClass}`}
          >
            <MapPin className="w-4 h-4" aria-hidden="true" />
            <span>{gpsText}</span>
          </span>
        </div>
        <p className="text-sm font-medium text-[#7F1D1D]">{tSos('subtitle')}</p>
        <div className="flex flex-wrap gap-2 pt-1">
          <button
            type="button"
            data-testid="retry-gps-btn"
            onClick={probeGps}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-red-300 text-[#991B1B] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:bg-red-50"
          >
            <Navigation className="w-4 h-4" aria-hidden="true" />
            <span>Refresh GPS</span>
          </button>
          <button
            type="button"
            data-testid="simulate-gps-denied-btn"
            onClick={() => {
              setCoords(null);
              setGpsStatus('DENIED');
              announceAssertive('GPS unavailable. Using manual landmark fallback and DESK mode.');
            }}
            className="min-h-[48px] px-4 rounded-xl bg-white border border-amber-400 text-[#92400E] font-bold text-xs cursor-pointer hover:bg-amber-50"
          >
            Use Landmark Fallback (No GPS)
          </button>
        </div>
      </section>

      {/* 9-Language Confirmed Problem Chips */}
      <section
        aria-labelledby="chips-heading"
        className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4"
      >
        <h2 id="chips-heading" className="text-base font-extrabold text-[var(--text-primary)]">
          P-SOS-01 · {tSos('chipsLabel')}
        </h2>
        <div role="group" aria-label={tSos('chipsLabel')} className="flex flex-wrap gap-2.5">
          {PROBLEM_CODES.map((code) => {
            const selected = selectedProblem === code;
            return (
              <button
                key={code}
                type="button"
                data-testid={`sos-chip-${code}`}
                aria-pressed={selected}
                onClick={() => handleProblemSelect(code)}
                className={`min-h-[48px] min-w-[48px] px-4 py-2.5 rounded-full font-bold text-sm border transition-colors cursor-pointer ${
                  selected
                    ? 'bg-[#DC2626] text-white border-[#991B1B]'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-primary)] border-[var(--border)] hover:bg-[#FEF2F2]'
                }`}
              >
                {tSos(`problems.${code}`)}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[var(--text-secondary)]">
              {tSos('landmarkLabel')}
            </span>
            <input
              type="text"
              data-testid="sos-landmark-input"
              value={landmark}
              onChange={(e) => setLandmark(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-semibold text-sm"
              placeholder="Nearest junction, pillar, or village landmark"
            />
          </label>
          <label className="block space-y-1.5">
            <span className="text-xs font-bold text-[var(--text-secondary)] inline-flex items-center gap-1">
              <Phone className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{tSos('callbackLabel')}</span>
            </span>
            <input
              type="tel"
              data-testid="sos-callback-input"
              value={callbackPhone}
              onChange={(e) => setCallbackPhone(e.target.value)}
              className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-semibold text-sm"
              placeholder="+919848000099"
            />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-bold text-[var(--text-secondary)]">
            {tSos('transcriptLabel')}
          </span>
          <textarea
            rows={2}
            data-testid="sos-transcript-input"
            value={transcript}
            onChange={(e) => setTranscript(e.target.value)}
            className="w-full min-h-[72px] p-3 rounded-xl border border-[var(--border)] bg-white font-medium text-sm"
          />
        </label>

        {/* Primary Emergency Actions */}
        <div className="flex flex-wrap gap-3 pt-2">
          <button
            type="button"
            data-testid="find-specialists-btn"
            onClick={() => {
              void handleFindSpecialists();
            }}
            className="min-h-[54px] flex-1 min-w-[220px] px-5 py-3 rounded-2xl bg-[#0B6E6E] hover:bg-[#075353] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Search className="w-5 h-5" aria-hidden="true" />
            <span>{tSos('findSpecialists')}</span>
          </button>

          <button
            type="button"
            data-testid="request-ambulance-now-btn"
            onClick={() => {
              void handleRequestAmbulanceNow();
            }}
            className="min-h-[54px] flex-1 min-w-[220px] px-5 py-3 rounded-2xl bg-[#DC2626] hover:bg-[#991B1B] text-white font-extrabold text-sm inline-flex items-center justify-center gap-2 cursor-pointer"
          >
            <Ambulance className="w-5 h-5" aria-hidden="true" />
            <span>{tSos('requestAmbulance')}</span>
          </button>
        </div>

        <p className="text-xs font-semibold text-[var(--text-secondary)]">
          {tSos('zeroCommercialBanner')}
        </p>
      </section>

      {submitStatus === 'loading' ? <StateBoundary status="loading" /> : null}
      {submitStatus === 'error' ? (
        <StateBoundary
          status="error"
          error={errorObj}
          onRetry={() => setSubmitStatus('idle')}
        />
      ) : null}
    </div>
  );
}
