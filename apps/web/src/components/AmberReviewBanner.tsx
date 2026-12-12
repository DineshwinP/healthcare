'use client';

import React from 'react';
import { ShieldAlert, Lock } from 'lucide-react';

export interface AmberReviewBannerProps {
  factId: string;
  nullReason: string | null;
  confidence: string | null;
  verbatimText: string;
  onResolveClick?: () => void;
}

export function AmberReviewBanner({
  factId,
  nullReason,
  confidence,
  verbatimText,
  onResolveClick,
}: AmberReviewBannerProps) {
  return (
    <div
      role="alert"
      data-testid={`amber-review-banner-${factId}`}
      className="rounded-2xl border-2 border-[#F59E0B] bg-[#FFFBEB] text-[#92400E] p-4 space-y-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-2 font-extrabold text-sm">
          <ShieldAlert className="w-5 h-5 shrink-0" aria-hidden="true" />
          <span>AMBER_REVIEW · MANDATORY HUMAN VERIFICATION (INV-07)</span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-1 rounded-full bg-amber-200 text-amber-950">
          <Lock className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Schedule &amp; Order Activation Blocked</span>
        </span>
      </div>

      <p className="text-sm font-medium">
        Extracted text: <span className="font-bold">&ldquo;{verbatimText}&rdquo;</span>
      </p>

      <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
        <span>Trigger: {nullReason ?? 'CONFIDENCE_BELOW_0_85'}</span>
        <span>Confidence: {confidence ?? '0.00'} (Gate &lt; 0.85 or Unmapped Salt)</span>
      </div>

      {onResolveClick ? (
        <div>
          <button
            type="button"
            data-testid={`resolve-amber-btn-${factId}`}
            onClick={onResolveClick}
            className="min-h-[48px] min-w-[48px] px-4 rounded-xl bg-[#B45309] text-white font-bold text-sm hover:bg-amber-800 cursor-pointer"
          >
            Correct NFI-2026 Salt &amp; Dose to Activate
          </button>
        </div>
      ) : null}
    </div>
  );
}
