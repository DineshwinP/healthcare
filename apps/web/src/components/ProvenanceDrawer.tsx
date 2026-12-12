'use client';

import React from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X, FileText, ShieldCheck, Database, History } from 'lucide-react';
import type { EvidenceResponse } from '@/lib/types';

export interface ProvenanceDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  evidence: EvidenceResponse | null;
  loading?: boolean;
}

export function ProvenanceDrawer({
  open,
  onOpenChange,
  evidence,
  loading = false,
}: ProvenanceDrawerProps) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-slate-900/60 backdrop-blur-xs z-50" />
        <Dialog.Content
          data-testid="provenance-drawer"
          className="fixed right-0 top-0 bottom-0 w-full max-w-xl bg-[var(--bg-card)] text-[var(--text-primary)] p-6 shadow-2xl z-50 overflow-y-auto border-l border-[var(--border)] flex flex-col gap-5"
        >
          <div className="flex items-start justify-between gap-4 border-b border-[var(--border)] pb-4">
            <div>
              <Dialog.Title className="text-lg font-extrabold text-[#075353]">
                3-Mode Clinical Provenance &amp; Citation Proof (INV-07)
              </Dialog.Title>
              <Dialog.Description className="text-sm text-[var(--text-secondary)]">
                Every clinical fact traces to a document crop, signed e-Rx, or LIS structured accession.
              </Dialog.Description>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close provenance drawer"
                className="min-h-[48px] min-w-[48px] rounded-xl border border-[var(--border)] inline-flex items-center justify-center hover:bg-[var(--bg-subtle)] cursor-pointer"
              >
                <X className="w-5 h-5" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {loading ? (
            <div className="p-6 rounded-xl bg-[var(--bg-subtle)] font-bold text-sm">
              Resolving cryptographic provenance...
            </div>
          ) : evidence ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-[#E6F4F4] text-[#075353]">
                  Mode: {evidence.evidence_kind}
                </span>
                <span className="px-3 py-1 rounded-full text-xs font-extrabold bg-slate-100 text-slate-800">
                  Review Status: {evidence.review_status}
                </span>
              </div>

              {evidence.evidence_kind === 'DOCUMENT_BOX' && (
                <div
                  data-testid="provenance-mode-document-box"
                  className="rounded-2xl border border-[var(--border)] bg-slate-50 p-4 space-y-3"
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-[#075353]">
                    <FileText className="w-4 h-4" aria-hidden="true" />
                    <span>
                      DOCUMENT_BOX · Doc {evidence.document_id ?? 'N/A'} · Page {evidence.page_num ?? 1}
                    </span>
                  </div>
                  <div className="relative rounded-xl border-2 border-dashed border-slate-400 bg-white p-4 font-serif text-sm">
                    <span className="inline-block bg-[#FEF3C7] border-2 border-[#D97706] rounded-md px-2 py-1 font-bold text-slate-900">
                      {evidence.verbatim_text}
                    </span>
                    {evidence.bbox_normalized ? (
                      <p className="mt-2 text-xs font-mono text-slate-600">
                        Normalized Box: x={evidence.bbox_normalized.x}, y={evidence.bbox_normalized.y}, w=
                        {evidence.bbox_normalized.w}, h={evidence.bbox_normalized.h}
                      </p>
                    ) : null}
                  </div>
                </div>
              )}

              {evidence.evidence_kind === 'SIGNED_RESOURCE' && (
                <div
                  data-testid="provenance-mode-signed-resource"
                  className="rounded-2xl border border-emerald-300 bg-[#ECFDF5] p-4 space-y-2"
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-[#047857]">
                    <ShieldCheck className="w-5 h-5" aria-hidden="true" />
                    <span>
                      SIGNED_RESOURCE · {evidence.signature?.algorithm_id ?? 'ML-DSA-65'} (FIPS 204)
                    </span>
                  </div>
                  <p className="text-xs font-mono text-emerald-900 break-all">
                    Resource ID: {evidence.signed_resource_id ?? 'N/A'} (v
                    {evidence.signed_resource_version ?? 1})
                  </p>
                  {evidence.signature ? (
                    <p className="text-xs font-mono text-emerald-900 break-all">
                      Key Version: {evidence.signature.key_version} · SHA-256:{' '}
                      {evidence.signature.digest_sha256}
                    </p>
                  ) : null}
                </div>
              )}

              {evidence.evidence_kind === 'STRUCTURED_FIELD' && (
                <div
                  data-testid="provenance-mode-structured-field"
                  className="rounded-2xl border border-blue-300 bg-[#EFF6FF] p-4 space-y-2"
                >
                  <div className="flex items-center gap-2 font-bold text-sm text-[#1D4ED8]">
                    <Database className="w-5 h-5" aria-hidden="true" />
                    <span>STRUCTURED_FIELD · Accession Field Path</span>
                  </div>
                  <p className="text-xs font-mono text-blue-950">
                    Path: {evidence.accession_field_path ?? 'N/A'}
                  </p>
                  <p className="text-sm font-bold text-blue-950">
                    Value: {evidence.normalized_value ?? evidence.verbatim_text} {evidence.ucum_unit ?? ''}
                  </p>
                </div>
              )}

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Normalized Code</span>
                  <span className="font-bold">{evidence.normalized_code ?? 'Unmapped'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[var(--text-secondary)]">Normalized Value</span>
                  <span className="font-bold">
                    {evidence.normalized_value ?? 'Pending'} {evidence.ucum_unit ?? ''}
                  </span>
                </div>
              </div>

              {/* Amended History Chain (AC-06) */}
              <div
                data-testid="provenance-amended-history"
                className="rounded-2xl border border-[var(--border)] bg-[var(--bg-subtle)] p-4 space-y-2.5"
              >
                <div className="flex items-center gap-2 font-extrabold text-sm">
                  <History className="w-4 h-4 text-[#0B6E6E]" aria-hidden="true" />
                  <span>Immutable Amended History ({evidence.prior_versions.length})</span>
                </div>
                {evidence.prior_versions.length === 0 ? (
                  <p className="text-xs text-[var(--text-secondary)]">
                    Original unamended fact (no prior superseded versions).
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {evidence.prior_versions.map((prev, idx) => (
                      <li
                        key={prev.id}
                        className="rounded-xl border border-amber-300 bg-white p-3 text-xs space-y-1"
                      >
                        <span className="inline-block px-2 py-0.5 rounded-full bg-amber-100 text-amber-900 font-bold">
                          PRIOR VERSION #{idx + 1} (AMENDED / PRESERVED)
                        </span>
                        <p className="font-semibold">Verbatim: {prev.verbatim_text}</p>
                        <p className="text-slate-600">
                          Value: {prev.normalized_value ?? 'Unmapped'} {prev.ucum_unit ?? ''}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <p className="text-sm text-[var(--text-secondary)]">Select a clinical fact to view provenance.</p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
