'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { FileUp, Eye, ShieldCheck, AlertCircle } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { AmberReviewBanner } from '@/components/AmberReviewBanner';
import { ProvenanceDrawer } from '@/components/ProvenanceDrawer';
import { useAppState } from '@/components/AppProviders';
import type { ClinicalFactRecord, EvidenceResponse } from '@/lib/types';

export default function FamilyTwinPage() {
  const { session, activeMemberId, activeMember } = useAppState();
  const [uploadNote, setUploadNote] = useState<string>('Rx: Tab Metformin 500mg 1-0-1 after meals');
  const [uploadResult, setUploadResult] = useState<{
    document_id: string;
    deduplicated: boolean;
    receipt_count: number;
  } | null>(null);
  const [uploadError, setUploadError] = useState<unknown>(null);
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [evidenceLoading, setEvidenceLoading] = useState<boolean>(false);
  const [activeEvidence, setActiveEvidence] = useState<EvidenceResponse | null>(null);

  const factsQuery = useQuery<{ facts: ClinicalFactRecord[] }>({
    queryKey: ['twin-facts', activeMemberId, session?.userId ?? 'anon'],
    queryFn: () =>
      apiFetch<{ facts: ClinicalFactRecord[] }>(
        'core',
        `/v2/twin/facts?member_id=${encodeURIComponent(activeMemberId)}`,
        {
          token: session?.accessToken ?? null,
        },
      ),
    enabled: Boolean(session?.accessToken),
  });

  const handleUploadDocument = async (): Promise<void> => {
    setUploadError(null);
    try {
      const b64 =
        typeof window !== 'undefined'
          ? window.btoa(unescape(encodeURIComponent(uploadNote)))
          : 'UklGRg==';
      const res = await apiFetch<{
        document_id: string;
        deduplicated: boolean;
        receipt_count: number;
      }>('core', '/v2/twin/documents', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          member_id: activeMemberId,
          source_kind: 'UPLOAD_PHOTO',
          mime_type: 'image/jpeg',
          page_count: 1,
          content_base64: b64,
        },
        isConfirmation: true,
      });
      setUploadResult(res);
      announceAssertive(
        res.deduplicated
          ? `Document deduplicated by SHA-256. Receipt #${res.receipt_count} recorded.`
          : 'Document encrypted with AES-256-GCM and clinical facts extracted.',
      );
      await factsQuery.refetch();
    } catch (err) {
      setUploadError(err);
    }
  };

  const handleOpenEvidence = async (factId: string): Promise<void> => {
    setDrawerOpen(true);
    setEvidenceLoading(true);
    try {
      const ev = await apiFetch<EvidenceResponse>('core', `/v2/twin/evidence/${factId}`, {
        token: session?.accessToken ?? null,
      });
      setActiveEvidence(ev);
    } catch (err) {
      setUploadError(err);
      setDrawerOpen(false);
    } finally {
      setEvidenceLoading(false);
    }
  };

  const facts = factsQuery.data?.facts ?? [];
  const boundaryStatus = !session?.accessToken
    ? 'empty'
    : factsQuery.isLoading
      ? 'loading'
      : factsQuery.isError
        ? 'error'
        : facts.length === 0
          ? 'empty'
          : 'success';

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#075353]">
            Verified Family Health Twin · {activeMember.full_name}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">
            AES-256-GCM Vault · MedGemma 2 &lt; 0.85 AMBER_REVIEW Gate · 3-Mode Cryptographic Provenance
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
          INV-07 / AC-04 / AC-06
        </span>
      </div>

      {/* Upload Encrypted Document */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
          <FileUp className="w-5 h-5" aria-hidden="true" />
          <span>Upload Clinical Document (SHA-256 Dedup + Per-Record DEK)</span>
        </h2>
        <label className="block space-y-1">
          <span className="text-xs font-bold">Document Content / Scan Payload</span>
          <textarea
            rows={2}
            data-testid="twin-upload-text"
            value={uploadNote}
            onChange={(e) => setUploadNote(e.target.value)}
            className="w-full p-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
        </label>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            data-testid="upload-twin-doc-btn"
            onClick={() => {
              void handleUploadDocument();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] hover:bg-[#075353] text-white font-bold text-sm cursor-pointer"
          >
            Encrypt &amp; Upload to Twin Vault
          </button>
          {uploadResult ? (
            <Link
              href={`/app/twin/verify/${uploadResult.document_id}`}
              className="min-h-[48px] px-4 rounded-xl bg-[#E6F4F4] text-[#075353] font-bold text-xs inline-flex items-center"
            >
              Open Verification View ({uploadResult.document_id.slice(0, 8)}…) · Receipts:{' '}
              {uploadResult.receipt_count}
            </Link>
          ) : null}
        </div>
        {uploadError ? (
          <StateBoundary status="error" error={uploadError} onRetry={() => setUploadError(null)} />
        ) : null}
      </section>

      {/* Clinical Facts with AMBER_REVIEW Gate & Provenance Drawer */}
      <section aria-labelledby="facts-heading" className="space-y-3">
        <h2 id="facts-heading" className="text-base font-extrabold">
          Clinical Facts Ledger ({facts.length})
        </h2>

        <StateBoundary
          status={boundaryStatus}
          error={factsQuery.error}
          onRetry={() => {
            void factsQuery.refetch();
          }}
          emptyTitle={
            session?.accessToken
              ? 'No clinical facts recorded for this member yet'
              : 'Sign in via OTP to access protected Family Health Twin records'
          }
          emptyActionLabel={session?.accessToken ? 'Upload First Document' : 'Go to Sign In'}
          onEmptyAction={() => {
            if (session?.accessToken) {
              void handleUploadDocument();
            } else if (typeof window !== 'undefined') {
              window.location.href = '/login';
            }
          }}
        >
          <ul data-testid="twin-facts-list" className="space-y-4">
            {facts.map((fact) => {
              const isAmber = fact.review_status === 'AMBER_REVIEW';
              const targetDoc = fact.document_id ?? 'unattached';
              return (
                <li
                  key={fact.id}
                  data-testid={`twin-fact-${fact.id}`}
                  className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 text-xs font-extrabold">
                        {fact.fact_type}
                      </span>
                      <span
                        className={`px-2.5 py-1 rounded-full text-xs font-extrabold inline-flex items-center gap-1 ${
                          isAmber
                            ? 'bg-amber-100 text-amber-900'
                            : fact.review_status === 'REJECTED'
                              ? 'bg-red-100 text-red-900'
                              : 'bg-[#ECFDF5] text-[#047857]'
                        }`}
                      >
                        {isAmber ? (
                          <AlertCircle className="w-3.5 h-3.5" aria-hidden="true" />
                        ) : (
                          <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                        )}
                        <span>{fact.review_status}</span>
                      </span>
                      <span className="px-2.5 py-1 rounded-full bg-[#EFF6FF] text-[#1D4ED8] text-xs font-bold">
                        {fact.evidence_kind}
                      </span>
                    </div>
                    <span className="text-xs font-mono text-[var(--text-secondary)]">
                      Code: {fact.normalized_code ?? 'UNMAPPED'}
                    </span>
                  </div>

                  {isAmber ? (
                    <AmberReviewBanner
                      factId={fact.id}
                      nullReason={fact.null_reason}
                      confidence={fact.confidence}
                      verbatimText={fact.verbatim_text}
                    />
                  ) : (
                    <p className="text-sm font-bold text-[var(--text-primary)]">
                      {fact.verbatim_text}{' '}
                      {fact.normalized_value ? `→ ${fact.normalized_value} ${fact.ucum_unit ?? ''}` : ''}
                    </p>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      data-testid={`view-provenance-btn-${fact.id}`}
                      onClick={() => {
                        void handleOpenEvidence(fact.id);
                      }}
                      className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer hover:bg-[#E6F4F4]"
                    >
                      <Eye className="w-4 h-4 text-[#0B6E6E]" aria-hidden="true" />
                      <span>Inspect Provenance &amp; History</span>
                    </button>
                    <Link
                      href={`/app/twin/verify/${targetDoc}?factId=${fact.id}`}
                      data-testid={`verify-fact-link-${fact.id}`}
                      className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs inline-flex items-center"
                    >
                      Verify / Correct &amp; Activate Pillbox
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </StateBoundary>
      </section>

      <ProvenanceDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        evidence={activeEvidence}
        loading={evidenceLoading}
      />
    </div>
  );
}
