'use client';

import React, { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Pill, Lock, ShoppingBag, Timer, WifiOff } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { assertOnlineForCommerceAction } from '@/lib/offline-db';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS, type PharmacyStockItem } from '@/lib/types';

interface QuoteResponse {
  quote_id: string;
  expires_at: string;
  base_minor: string;
  discount_minor: string;
  tax_minor: string;
  total_minor: string;
}

export default function ConsumerPharmacyPage() {
  const { session, activeMemberId, activeMember, isOnline } = useAppState();
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [janAushadhiCompare, setJanAushadhiCompare] = useState<boolean>(true);
  const [quote, setQuote] = useState<QuoteResponse | null>(null);
  const [quoteRemainingSec, setQuoteRemainingSec] = useState<number>(0);
  const [orderResult, setOrderResult] = useState<{
    order_id: string;
    payment_intent_id: string;
    checkout_url: string;
  } | null>(null);
  const [actionStatus, setActionStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const stockQuery = useQuery<{ items: PharmacyStockItem[] }>({
    queryKey: ['pharmacy-search', searchTerm, session?.userId ?? 'anon'],
    queryFn: () =>
      apiFetch<{ items: PharmacyStockItem[] }>(
        'core',
        `/v2/pharmacy/search${searchTerm.trim() ? `?q=${encodeURIComponent(searchTerm.trim())}` : ''}`,
        { token: session?.accessToken ?? null },
      ),
    enabled: Boolean(session?.accessToken) && isOnline,
  });

  useEffect(() => {
    if (!quote) {
      return;
    }
    const updateClock = (): void => {
      const diff = Math.max(0, Math.floor((new Date(quote.expires_at).getTime() - Date.now()) / 1000));
      setQuoteRemainingSec(diff);
    };
    updateClock();
    const t = setInterval(updateClock, 1000);
    return () => clearInterval(t);
  }, [quote]);

  const handleLockQuote = async (item: PharmacyStockItem): Promise<void> => {
    setActionStatus('loading');
    setErrorObj(null);
    try {
      assertOnlineForCommerceAction(isOnline, '10-Minute Checkout Quote Lock');
      const res = await apiFetch<QuoteResponse>('core', '/v2/quotes', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          patient_member_id: activeMemberId,
          seller_facility_id: item.facility_id || PILOT_IDS.FAC_PHARMACY_1,
          quote_type: 'PHARMACY',
          lines: [
            {
              inventory_item_id: item.inventory_item_id,
              qty_units: 1,
              loose_requested: item.loose_sale_allowed,
            },
          ],
        },
        isConfirmation: true,
      });
      setQuote(res);
      setOrderResult(null);
      setActionStatus('idle');
      announceAssertive('10-minute checkout quote locked at immutable seller price.');
    } catch (err) {
      setErrorObj(err);
      setActionStatus('error');
    }
  };

  const handleCommitOrder = async (): Promise<void> => {
    if (!quote) {
      return;
    }
    setActionStatus('loading');
    setErrorObj(null);
    try {
      assertOnlineForCommerceAction(isOnline, 'Hosted Order Payment Confirmation');
      const res = await apiFetch<{
        order_id: string;
        payment_intent_id: string;
        checkout_url: string;
      }>('core', '/v2/orders', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          quote_id: quote.quote_id,
          patient_member_id: activeMemberId,
          payment_method: 'HOSTED_UPI',
        },
        isConfirmation: true,
      });
      setOrderResult(res);
      setActionStatus('idle');
      announceAssertive('Order committed via hosted payment flow. Stock reserved atomically.');
    } catch (err) {
      setErrorObj(err);
      setActionStatus('error');
    }
  };

  const items = stockQuery.data?.items ?? [];

  return (
    <div className="max-w-5xl mx-auto space-y-5">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Pill className="w-6 h-6" aria-hidden="true" />
            <span>Verified Nearby Pharmacy · {activeMember.full_name}</span>
          </h1>
          <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
            INV-04 / INV-05 · 10-Min Immutable Quote Lock
          </span>
        </div>

        {!isOnline ? (
          <div
            role="alert"
            data-testid="offline-commerce-blocked-banner"
            className="rounded-xl border-2 border-[#F59E0B] bg-[#FFFBEB] text-[#92400E] p-4 font-bold text-sm flex items-center gap-2"
          >
            <WifiOff className="w-5 h-5 shrink-0" aria-hidden="true" />
            <span>
              Offline Safety Guard: Live stock locks, 10-minute checkout quotes, and payment
              confirmations are strictly blocked while offline.
            </span>
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-3">
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Filter by brand name (e.g. Glycomet, Lipitor)..."
            aria-label="Search pharmacy stock"
            className="flex-1 min-w-[220px] min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm"
          />
          <label className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] inline-flex items-center gap-2 text-xs font-bold cursor-pointer">
            <input
              type="checkbox"
              checked={janAushadhiCompare}
              onChange={(e) => setJanAushadhiCompare(e.target.checked)}
              className="w-4 h-4"
            />
            <span>Show Jan Aushadhi Generic Comparator</span>
          </label>
        </div>
      </div>

      {actionStatus === 'loading' ? <StateBoundary status="loading" /> : null}
      {actionStatus === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setActionStatus('idle')} />
      ) : null}

      {quote ? (
        <section
          data-testid="active-quote-lock-card"
          className="rounded-2xl border-2 border-[#0B6E6E] bg-[#E6F4F4] p-5 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
              <Timer className="w-5 h-5" aria-hidden="true" />
              <span>10-Min Locked Quote · {quote.quote_id.slice(0, 8)}…</span>
            </h2>
            <span className="px-3 py-1 rounded-full bg-white text-[#075353] font-mono font-extrabold text-xs">
              Expires in {Math.floor(quoteRemainingSec / 60)}m {String(quoteRemainingSec % 60).padStart(2, '0')}s
            </span>
          </div>
          <p className="text-sm font-bold text-[#075353]">
            Total INR {(Number(quote.total_minor) / 100).toFixed(2)} (Base {(Number(quote.base_minor) / 100).toFixed(2)} + GST {(Number(quote.tax_minor) / 100).toFixed(2)})
          </p>
          <button
            type="button"
            data-testid="commit-order-btn"
            disabled={!isOnline}
            onClick={() => {
              void handleCommitOrder();
            }}
            className="min-h-[48px] px-5 rounded-xl bg-[#075353] disabled:opacity-50 text-white font-bold text-sm inline-flex items-center gap-2 cursor-pointer"
          >
            <ShoppingBag className="w-4 h-4" aria-hidden="true" />
            <span>{isOnline ? 'Commit Order (Hosted UPI)' : 'Blocked Offline'}</span>
          </button>
          {orderResult ? (
            <p className="text-xs font-bold bg-white p-3 rounded-xl border border-[#0B6E6E] text-[#047857]">
              Order {orderResult.order_id} created · Hosted Checkout: {orderResult.checkout_url} (Zero raw PAN/CVV stored)
            </p>
          ) : null}
        </section>
      ) : null}

      <StateBoundary
        status={
          !session?.accessToken
            ? 'empty'
            : !isOnline
              ? 'degraded'
              : stockQuery.isLoading
                ? 'loading'
                : stockQuery.isError
                  ? 'error'
                  : items.length === 0
                    ? 'empty'
                    : 'success'
        }
        error={stockQuery.error}
        emptyTitle={session?.accessToken ? 'No matching pharmacy inventory' : 'Sign in to search nearby live pharmacy stock'}
        onRetry={() => {
          void stockQuery.refetch();
        }}
      >
        <ul className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {items.map((item) => (
            <li
              key={item.inventory_item_id}
              className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="font-extrabold text-base">
                    {item.brand_name} ({item.strength})
                  </h3>
                  <p className="text-xs font-semibold text-[var(--text-secondary)]">
                    Salt: {item.nfi_salt_code} · Batch {item.batch_no} · Available: {item.available_units}
                  </p>
                </div>
                <span
                  className={`px-2.5 py-1 rounded-full text-xs font-extrabold ${
                    item.is_sellable ? 'bg-[#ECFDF5] text-[#047857]' : 'bg-red-100 text-red-900'
                  }`}
                >
                  {item.is_sellable ? 'SELLABLE' : 'BLOCKED / EXPIRED'}
                </span>
              </div>

              <div className="text-sm font-bold flex flex-wrap gap-3">
                <span>Sale ₹{(Number(item.sale_price_minor) / 100).toFixed(2)}</span>
                <span className="text-[var(--text-secondary)] line-through">
                  MRP ₹{(Number(item.mrp_minor) / 100).toFixed(2)}
                </span>
                {janAushadhiCompare && item.jan_aushadhi_price_minor ? (
                  <span className="text-[#047857]">
                    Jan Aushadhi ₹{(Number(item.jan_aushadhi_price_minor) / 100).toFixed(2)}
                  </span>
                ) : null}
              </div>

              <button
                type="button"
                data-testid={`lock-quote-btn-${item.sku}`}
                disabled={!isOnline || !item.is_sellable}
                onClick={() => {
                  void handleLockQuote(item);
                }}
                className="min-h-[48px] w-full px-4 rounded-xl bg-[#0B6E6E] disabled:opacity-50 text-white font-bold text-xs inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Lock className="w-4 h-4" aria-hidden="true" />
                <span>{isOnline ? 'Lock 10-Min Quote' : 'Quote Locked Offline'}</span>
              </button>
            </li>
          ))}
        </ul>
      </StateBoundary>
    </div>
  );
}
