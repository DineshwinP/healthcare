'use client';

import React from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, RefreshCw, WifiOff, Inbox } from 'lucide-react';
import { ApiRequestError } from '@/lib/api-client';

export type BoundaryState = 'loading' | 'empty' | 'error' | 'degraded' | 'success';

export interface StateBoundaryProps {
  status: BoundaryState;
  error?: unknown;
  onRetry?: () => void;
  emptyTitle?: string;
  emptyDescription?: string;
  emptyActionLabel?: string;
  onEmptyAction?: () => void;
  degradedSyncedAt?: string | null;
  children?: React.ReactNode;
}

export function StateBoundary({
  status,
  error,
  onRetry,
  emptyTitle,
  emptyDescription,
  emptyActionLabel,
  onEmptyAction,
  degradedSyncedAt,
  children,
}: StateBoundaryProps) {
  const t = useTranslations('states');

  if (status === 'loading') {
    return (
      <div
        role="status"
        aria-busy="true"
        data-testid="state-loading"
        className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-6 space-y-3"
      >
        <p className="text-sm font-bold text-[#075353]">{t('loading')}</p>
        <div className="h-6 rounded-lg bg-slate-200 animate-pulse w-2/3" />
        <div className="h-20 rounded-xl bg-slate-100 animate-pulse w-full" />
        <div className="h-12 rounded-xl bg-slate-100 animate-pulse w-1/2" />
      </div>
    );
  }

  if (status === 'error') {
    const apiErr = error instanceof ApiRequestError ? error : null;
    const message =
      apiErr?.message ??
      (error instanceof Error ? error.message : 'Unexpected clinical service error');
    const code = apiErr?.code ?? 'REQUEST_FAILED';
    const correlationId = apiErr?.correlationId ?? 'none';

    return (
      <div
        role="alert"
        data-testid="state-error"
        className="rounded-2xl border-2 border-[#DC2626] bg-[#FEF2F2] text-[#991B1B] p-5 space-y-3"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <h3 className="font-extrabold text-base">
              {t('errorPrefix')} ({code})
            </h3>
            <p className="text-sm font-medium">{message}</p>
            <p className="text-xs font-mono bg-white/80 px-2.5 py-1 rounded-lg border border-red-200 w-fit">
              {t('correlationId')}: {correlationId}
            </p>
          </div>
        </div>
        {onRetry ? (
          <button
            type="button"
            data-testid="state-retry-btn"
            onClick={onRetry}
            className="min-h-[48px] min-w-[48px] px-5 rounded-xl bg-[#991B1B] text-white font-bold text-sm inline-flex items-center gap-2 hover:bg-red-900 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" aria-hidden="true" />
            <span>{t('retry')}</span>
          </button>
        ) : null}
      </div>
    );
  }

  if (status === 'empty') {
    return (
      <div
        data-testid="state-empty"
        className="rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg-card)] p-6 text-center space-y-3"
      >
        <Inbox className="w-10 h-10 mx-auto text-[#0B6E6E]" aria-hidden="true" />
        <h3 className="font-extrabold text-base">{emptyTitle ?? t('emptyTitle')}</h3>
        {emptyDescription ? (
          <p className="text-sm text-[var(--text-secondary)] max-w-lg mx-auto">{emptyDescription}</p>
        ) : null}
        {onEmptyAction ? (
          <button
            type="button"
            data-testid="state-empty-cta"
            onClick={onEmptyAction}
            className="min-h-[48px] min-w-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm inline-flex items-center gap-2 hover:bg-[#075353] cursor-pointer"
          >
            <span>{emptyActionLabel ?? t('emptyCta')}</span>
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {status === 'degraded' ? (
        <div
          role="status"
          data-testid="state-degraded"
          className="rounded-2xl border-2 border-[#F59E0B] bg-[#FFFBEB] text-[#92400E] px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm font-bold"
        >
          <span className="inline-flex items-center gap-2">
            <WifiOff className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              {t('degradedPrefix')} {degradedSyncedAt ?? 'N/A'} — Showing encrypted offline cache
            </span>
          </span>
          {onRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="min-h-[48px] min-w-[48px] px-4 rounded-xl bg-[#B45309] text-white font-bold text-xs cursor-pointer"
            >
              {t('retry')}
            </button>
          ) : null}
        </div>
      ) : null}
      {children}
    </div>
  );
}
