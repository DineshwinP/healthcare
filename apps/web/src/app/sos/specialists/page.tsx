'use client';

import React, { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  MapPin,
  ShieldCheck,
  Ambulance,
  AlertTriangle,
  ListOrdered,
  Map as MapIcon,
} from 'lucide-react';
import { apiFetch, generateUuid } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { PILOT_IDS, type SpecialistSearchItem } from '@/lib/types';

interface SavedSosSearch {
  problemCode: string;
  confirmedText: string;
  origin: { lat: number; lon: number; accuracy_m?: number } | null;
  landmark: string;
  callbackPhone: string;
  mode: 'SPECIALIST' | 'GENERAL_ER' | 'GEO' | 'DESK';
  doctors: SpecialistSearchItem[];
}

export default function SosSpecialistsPage() {
  const router = useRouter();
  const tSos = useTranslations('sos');

  const [searchState, setSearchState] = useState<SavedSosSearch | null>(null);
  const [selectedRosterId, setSelectedRosterId] = useState<string | null>(null);
  const [mapUnavailable, setMapUnavailable] = useState<boolean>(false);
  const [actionStatus, setActionStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  useEffect(() => {
    try {
      const raw = window.sessionStorage.getItem('aarogyatwin.sos.search');
      if (raw) {
        const parsed = JSON.parse(raw) as SavedSosSearch;
        setSearchState(parsed);
        if (parsed.doctors[0]) {
          setSelectedRosterId(parsed.doctors[0].roster_id);
        }
        return;
      }
    } catch {
      // ignore storage error
    }

    // Load live deterministic list via POST /v2/sos/doctors/search if user navigated directly
    void apiFetch<{
      mode: 'SPECIALIST' | 'GENERAL_ER' | 'DESK';
      cards?: SpecialistSearchItem[];
      doctors?: SpecialistSearchItem[];
    }>('emergency', '/v2/sos/doctors/search', {
      method: 'POST',
      body: {
        locale: 'en',
        radius_m: 25000,
        origin: { lat: 17.392, lon: 78.481 },
        problem_code: 'chest_pain',
      },
    })
      .then((res) => {
        const list = res.cards ?? res.doctors ?? [];
        setSearchState({
          problemCode: 'chest_pain',
          confirmedText: 'Chest pain',
          origin: { lat: 17.392, lon: 78.481 },
          landmark: 'Hyderabad Pilot Corridor',
          callbackPhone: '',
          mode: res.mode,
          doctors: list,
        });
        if (list[0]) {
          setSelectedRosterId(list[0].roster_id);
        }
      })
      .catch((err: unknown) => {
        setErrorObj(err);
        setActionStatus('error');
      });
  }, []);

  const handleTriggerWithSpecialist = async (doc: SpecialistSearchItem): Promise<void> => {
    setActionStatus('loading');
    setErrorObj(null);
    const problemCode = searchState?.problemCode ?? 'chest_pain';

    try {
      const created = await apiFetch<{
        case_id: string;
        case_receipt: string;
        state: string;
      }>('emergency', '/v2/sos', {
        method: 'POST',
        body: {
          client_incident_nonce: generateUuid(),
          ...(searchState?.origin ? { pickup: searchState.origin } : {}),
          ...(searchState?.landmark ? { landmark: searchState.landmark } : {}),
          confirmed_problem_code: problemCode,
        },
        isConfirmation: true,
      });

      await Promise.all([
        apiFetch('emergency', `/v2/sos/cases/${created.case_id}/doctor-alert`, {
          method: 'POST',
          caseReceipt: created.case_receipt,
          body: {
            roster_id: doc.roster_id,
            roster_version: doc.roster_version,
            problem_code: problemCode,
            description: searchState?.confirmedText ?? 'Emergency specialist alert',
          },
          isConfirmation: true,
        }),
        apiFetch('emergency', `/v2/sos/cases/${created.case_id}/ambulance`, {
          method: 'POST',
          caseReceipt: created.case_receipt,
          body: {
            actor_kind: 'CALLER',
            ...(searchState?.origin ? { pickup: searchState.origin } : {}),
            ...(searchState?.landmark ? { landmark: searchState.landmark } : {}),
            preferred_hospital_id: doc.facility_id || PILOT_IDS.FAC_HOSPITAL_1,
          },
          isConfirmation: true,
        }),
      ]);

      if (typeof window !== 'undefined') {
        window.sessionStorage.setItem(
          `aarogyatwin.sos.receipt.${created.case_id}`,
          created.case_receipt,
        );
      }

      announceAssertive(
        `Emergency SOS ${created.case_id} started. Alerting ${doc.specialty_code} at ${doc.facility_name} and dispatching ambulance in parallel.`,
      );
      router.push(`/sos/case/${created.case_id}`);
    } catch (err) {
      setErrorObj(err);
      setActionStatus('error');
    }
  };

  const doctors = searchState?.doctors ?? [];

  return (
    <div className="space-y-5">
      <div className="rounded-2xl border border-[#0B6E6E]/30 bg-[#E6F4F4] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="text-lg font-extrabold text-[#075353]">
            P-SOS-02 · Verified On-Duty Specialists ({searchState?.mode ?? 'GEO'} Mode)
          </h1>
          <p className="text-xs font-bold text-[#075353]">{tSos('zeroCommercialBanner')}</p>
        </div>
        <button
          type="button"
          data-testid="toggle-map-unavailable-btn"
          onClick={() => {
            const next = !mapUnavailable;
            setMapUnavailable(next);
            announceAssertive(
              next
                ? 'Map disabled. Ordered specialist list remains fully keyboard accessible.'
                : 'Map panel restored.',
            );
          }}
          className="min-h-[48px] px-4 rounded-xl bg-white border border-[#0B6E6E] text-[#075353] font-bold text-xs cursor-pointer"
        >
          {mapUnavailable ? 'Restore Site Map' : 'Test Zero-Map Mode (T4B-20)'}
        </button>
      </div>

      {actionStatus === 'loading' ? <StateBoundary status="loading" /> : null}
      {actionStatus === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setActionStatus('idle')} />
      ) : null}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left/Top: Synced Hospital-Site Map (Graceful fallback when disabled/failed) */}
        <section
          aria-label="Hospital Site Map"
          data-testid="sos-map-panel"
          data-map-disabled={mapUnavailable ? 'true' : 'false'}
          className="lg:col-span-5 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2 className="font-extrabold text-sm inline-flex items-center gap-2">
              <MapIcon className="w-4 h-4 text-[#0B6E6E]" aria-hidden="true" />
              <span>Hospital Site Corridor Map</span>
            </h2>
            <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-slate-100">
              {mapUnavailable ? 'Map Disabled' : 'Synced with List'}
            </span>
          </div>

          {mapUnavailable ? (
            <div
              role="status"
              data-testid="map-unavailable-banner"
              className="rounded-xl border-2 border-dashed border-amber-400 bg-[#FFFBEB] p-5 text-sm font-bold text-[#92400E] space-y-2"
            >
              <AlertTriangle className="w-6 h-6" aria-hidden="true" />
              <p>{tSos('mapUnavailableFallback')}</p>
            </div>
          ) : (
            <div className="rounded-xl border border-[var(--border)] bg-slate-100 p-4 min-h-[240px] flex flex-col justify-between gap-3">
              <p className="text-xs font-semibold text-slate-600">
                Pilot Corridor Pins (100% keyboard-mirrored in the ordered list):
              </p>
              <div className="space-y-2">
                {doctors.map((doc, idx) => (
                  <button
                    key={doc.roster_id}
                    type="button"
                    onClick={() => setSelectedRosterId(doc.roster_id)}
                    className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-left text-xs font-bold flex items-center justify-between cursor-pointer ${
                      selectedRosterId === doc.roster_id
                        ? 'bg-[#0B6E6E] text-white border-[#075353]'
                        : 'bg-white text-slate-900 border-slate-300'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 shrink-0" aria-hidden="true" />
                      <span>
                        #{idx + 1} {doc.facility_name}
                      </span>
                    </span>
                    <span>
                      {doc.route_eta_s !== null
                        ? `${Math.ceil(doc.route_eta_s / 60)} min`
                        : 'DESK'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Right/Bottom: Ordered Keyboard-Accessible Specialist List (Always 100% operable) */}
        <section
          aria-labelledby="ordered-list-heading"
          className="lg:col-span-7 rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h2
              id="ordered-list-heading"
              className="font-extrabold text-base inline-flex items-center gap-2"
            >
              <ListOrdered className="w-5 h-5 text-[#0B6E6E]" aria-hidden="true" />
              <span>Ordered Verified Specialists ({doctors.length})</span>
            </h2>
            <span className="text-xs font-extrabold px-2.5 py-1 rounded-full bg-[#ECFDF5] text-[#047857]">
              Rank: Match Tier → ETA → Distance
            </span>
          </div>

          {doctors.length === 0 ? (
            <StateBoundary
              status="empty"
              emptyTitle="No specialists loaded yet"
              emptyDescription="Return to SOS Intake or dial 112/108 immediately."
              emptyActionLabel="Back to SOS Intake"
              onEmptyAction={() => router.push('/sos')}
            />
          ) : (
            <ol data-testid="specialist-ordered-list" className="space-y-3">
              {doctors.map((doc, index) => {
                const isSelected = selectedRosterId === doc.roster_id;
                const etaMin =
                  doc.route_eta_s !== null ? `${Math.ceil(doc.route_eta_s / 60)} min ETA` : 'DESK Mode';
                const km = (doc.distance_m / 1000).toFixed(1);
                return (
                  <li
                    key={doc.roster_id}
                    data-testid={`specialist-card-${index}`}
                    className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                      isSelected
                        ? 'border-2 border-[#0B6E6E] bg-[#E6F4F4]/40'
                        : 'border-[var(--border)] bg-[var(--bg-subtle)]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2.5 py-0.5 rounded-full bg-slate-900 text-white text-xs font-extrabold">
                            Rank #{index + 1} · Tier {doc.match_tier}
                          </span>
                          <span className="px-2.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#047857] text-xs font-extrabold inline-flex items-center gap-1">
                            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                            <span>NMC / HFR Verified</span>
                          </span>
                        </div>
                        <h3 className="text-base font-extrabold text-[var(--text-primary)]">
                          {doc.specialty_code} · {doc.facility_name}
                        </h3>
                        <p className="text-xs font-semibold text-[var(--text-secondary)]">
                          {etaMin} · {km} km · Capabilities:{' '}
                          {(doc.capabilities && doc.capabilities.length > 0
                            ? doc.capabilities.join(', ')
                            : doc.eta_status) ?? 'ER Ready'}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        data-testid={`select-specialist-btn-${index}`}
                        onClick={() => setSelectedRosterId(doc.roster_id)}
                        className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-white font-bold text-xs cursor-pointer hover:bg-slate-50"
                      >
                        Focus Pin
                      </button>
                      <button
                        type="button"
                        data-testid={`alert-specialist-btn-${index}`}
                        onClick={() => {
                          void handleTriggerWithSpecialist(doc);
                        }}
                        className="min-h-[48px] px-5 rounded-xl bg-[#DC2626] hover:bg-[#991B1B] text-white font-extrabold text-sm inline-flex items-center gap-2 cursor-pointer"
                      >
                        <Ambulance className="w-4 h-4" aria-hidden="true" />
                        <span>Start SOS &amp; Alert Specialist</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
