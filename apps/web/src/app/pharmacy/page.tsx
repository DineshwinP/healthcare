'use client';

import React, { useState } from 'react';
import {
  Pill,
  Upload,
  AlertTriangle,
  FileText,
  CheckCircle2,
  BookOpen,
} from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import { announceAssertive } from '@/lib/a11y';
import { StateBoundary } from '@/components/StateBoundary';
import { useAppState } from '@/components/AppProviders';
import { PILOT_IDS } from '@/lib/types';

interface LedgerRow {
  id: string;
  order_id: string;
  debit_account: string;
  credit_account: string;
  amount_minor: string;
  gateway_event_id: string | null;
}

export default function PharmacyControlPlanePage() {
  const { session } = useAppState();
  const [sku, setSku] = useState<string>('SKU-GLYC-2026-NEW');
  const [batchNo, setBatchNo] = useState<string>('BATCH-HYD-99');
  const [saleMinor, setSaleMinor] = useState<number>(3800);
  const [mrpMinor, setMrpMinor] = useState<number>(4500);
  const [onHand, setOnHand] = useState<number>(80);
  const [posObserved, setPosObserved] = useState<number>(0);
  const [posItemId, setPosItemId] = useState<string>(PILOT_IDS.PHARM_ITEM_METFORMIN);
  const [orderId, setOrderId] = useState<string>('');
  const [ledgerRows, setLedgerRows] = useState<LedgerRow[]>([]);
  const [status, setStatus] = useState<'idle' | 'loading' | 'error'>('idle');
  const [msg, setMsg] = useState<string>('');
  const [errorObj, setErrorObj] = useState<unknown>(null);

  const handleImportBatch = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ imported_count: number }>('core', '/v2/pharmacy/import', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          facility_id: PILOT_IDS.FAC_PHARMACY_1,
          commit: true,
          rows: [
            {
              sku: sku.trim(),
              batch_no: batchNo.trim(),
              manufacturer: 'USV Pharma',
              brand_name: 'Glycomet 500 SR',
              nfi_salt_code: 'NFI-MET-500',
              strength: '500mg',
              form: 'TABLET',
              units_per_pack: 10,
              loose_sale_allowed: true,
              expiry_date: '2028-09-30',
              schedule_class: 'H',
              on_hand: onHand,
              mrp_minor: mrpMinor,
              sale_price_minor: saleMinor,
              discount_minor: 0,
              hsn_code: '30049099',
              gst_rule_version: 'GST_2026_V1',
              delivery_radius_m: 15000,
              is_24x7_icu: true,
            },
          ],
        },
        isConfirmation: true,
      });
      setMsg(`Atomic CSV Inventory Import committed (${res.imported_count} lot).`);
      setStatus('idle');
      announceAssertive('Pharmacy inventory lot imported cleanly.');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handlePosReconcile = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{
        inventory_item_id: string;
        observed_pos_qty: number;
        reserved: number;
        quarantined: boolean;
      }>('core', '/v2/pharmacy/pos-reconcile', {
        method: 'POST',
        token: session?.accessToken ?? null,
        body: {
          facility_id: PILOT_IDS.FAC_PHARMACY_1,
          inventory_item_id: posItemId.trim(),
          observed_pos_qty: posObserved,
        },
        isConfirmation: true,
      });
      setMsg(
        `POS Reconciled: Observed ${res.observed_pos_qty} vs Reserved ${res.reserved} · Quarantined: ${String(
          res.quarantined,
        )}`,
      );
      setStatus('idle');
      announceAssertive(
        res.quarantined
          ? 'POS shortfall detected. Lot immediately quarantined and blocked from sale.'
          : 'POS inventory synchronized.',
      );
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const handleOrderAction = async (
    action: 'accept' | 'ack-supersede' | 'invoice',
  ): Promise<void> => {
    if (!orderId.trim()) {
      return;
    }
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<Record<string, unknown>>(
        'core',
        `/v2/pharmacy/orders/${orderId.trim()}/${action}`,
        {
          method: 'POST',
          token: session?.accessToken ?? null,
          body: {},
          isConfirmation: true,
        },
      );
      setMsg(`Order ${orderId.trim()} → ${action}: ${JSON.stringify(res)}`);
      setStatus('idle');
      announceAssertive(`Pharmacy order ${action} completed.`);
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  const loadLedger = async (): Promise<void> => {
    setStatus('loading');
    setErrorObj(null);
    try {
      const res = await apiFetch<{ entries: LedgerRow[] }>(
        'core',
        `/v2/finance/ledger${orderId.trim() ? `?order_id=${encodeURIComponent(orderId.trim())}` : ''}`,
        { token: session?.accessToken ?? null },
      );
      setLedgerRows(res.entries);
      setStatus('idle');
    } catch (err) {
      setErrorObj(err);
      setStatus('error');
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-extrabold text-[#075353] inline-flex items-center gap-2">
            <Pill className="w-6 h-6" aria-hidden="true" />
            <span>Pharmacy Self-Service Control Plane</span>
          </h1>
          <p className="text-xs font-semibold text-[var(--text-secondary)]">
            Sole-Writer Inventory (INV-04) · MRP Ceiling · POS Shortfall Quarantine · rx.superseded.v1 Ack · Double-Entry Ledger
          </p>
        </div>
        <span className="px-3 py-1 rounded-full bg-[#E6F4F4] text-[#075353] text-xs font-extrabold">
          PHARMACIST MFA
        </span>
      </div>

      {/* Atomic CSV Inventory Staging */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
          <Upload className="w-5 h-5" aria-hidden="true" />
          <span>Sole-Writer Lot Staging &amp; MRP Validation</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <input
            type="text"
            aria-label="SKU"
            value={sku}
            onChange={(e) => setSku(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-xs font-mono"
          />
          <input
            type="text"
            aria-label="Batch number"
            value={batchNo}
            onChange={(e) => setBatchNo(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-xs font-mono"
          />
          <input
            type="number"
            aria-label="On hand quantity"
            value={onHand}
            onChange={(e) => setOnHand(Number.parseInt(e.target.value, 10) || 0)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm font-bold"
          />
          <input
            type="number"
            aria-label="Sale price paise"
            value={saleMinor}
            onChange={(e) => setSaleMinor(Number.parseInt(e.target.value, 10) || 0)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm font-bold"
          />
          <input
            type="number"
            aria-label="MRP ceiling paise"
            value={mrpMinor}
            onChange={(e) => setMrpMinor(Number.parseInt(e.target.value, 10) || 0)}
            className="min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white text-sm font-bold"
          />
        </div>
        <button
          type="button"
          data-testid="pharmacy-import-btn"
          onClick={() => {
            void handleImportBatch();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#0B6E6E] text-white font-bold text-sm cursor-pointer"
        >
          Validate &amp; Publish Lot (MRP Ceiling Enforced)
        </button>
      </section>

      {/* POS Shortfall Quarantine */}
      <section className="rounded-2xl border border-amber-300 bg-[#FFFBEB] p-5 space-y-3">
        <h2 className="font-extrabold text-base text-[#92400E] inline-flex items-center gap-2">
          <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          <span>POS Shortfall Reconciliation &amp; Immediate Lot Quarantine (AC-07)</span>
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <input
            type="text"
            aria-label="Inventory item UUID"
            value={posItemId}
            onChange={(e) => setPosItemId(e.target.value)}
            className="min-h-[48px] px-3 rounded-xl border border-amber-300 bg-white font-mono text-xs"
          />
          <input
            type="number"
            aria-label="Observed POS quantity"
            value={posObserved}
            onChange={(e) => setPosObserved(Number.parseInt(e.target.value, 10) || 0)}
            className="min-h-[48px] px-3 rounded-xl border border-amber-300 bg-white font-bold text-sm"
          />
        </div>
        <button
          type="button"
          data-testid="pos-reconcile-btn"
          onClick={() => {
            void handlePosReconcile();
          }}
          className="min-h-[48px] px-5 rounded-xl bg-[#B45309] text-white font-bold text-sm cursor-pointer"
        >
          Reconcile POS Count (Quarantine if Observed &lt; Reserved)
        </button>
      </section>

      {/* Order Fulfillment & Superseded Rx Escalation Ack */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--bg-card)] p-5 space-y-4">
        <h2 className="font-extrabold text-base text-[#075353] inline-flex items-center gap-2">
          <FileText className="w-5 h-5" aria-hidden="true" />
          <span>Order Fulfillment, rx.superseded.v1 Ack (+5m SLA) &amp; Double-Entry Ledger</span>
        </h2>

        <input
          type="text"
          aria-label="Pharmacy Order UUID"
          data-testid="pharmacy-order-id-input"
          value={orderId}
          onChange={(e) => setOrderId(e.target.value)}
          placeholder="Pharmacy Order UUID (optional for global ledger)"
          className="w-full min-h-[48px] px-3 rounded-xl border border-[var(--border)] bg-white font-mono text-xs"
        />

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => {
              void handleOrderAction('accept');
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#047857] text-white font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <CheckCircle2 className="w-4 h-4" aria-hidden="true" />
            <span>Accept Order</span>
          </button>
          <button
            type="button"
            data-testid="ack-supersede-btn"
            onClick={() => {
              void handleOrderAction('ack-supersede');
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#DC2626] text-white font-bold text-xs cursor-pointer"
          >
            Acknowledge Superseded Rx (Stops +5m Escalation)
          </button>
          <button
            type="button"
            onClick={() => {
              void handleOrderAction('invoice');
            }}
            className="min-h-[48px] px-4 rounded-xl bg-[#0B6E6E] text-white font-bold text-xs cursor-pointer"
          >
            Generate FY2026-27 GST Invoice
          </button>
          <button
            type="button"
            data-testid="load-finance-ledger-btn"
            onClick={() => {
              void loadLedger();
            }}
            className="min-h-[48px] px-4 rounded-xl border border-[var(--border)] bg-[var(--bg-subtle)] font-bold text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <BookOpen className="w-4 h-4" aria-hidden="true" />
            <span>View Double-Entry Ledger ({ledgerRows.length})</span>
          </button>
        </div>

        {ledgerRows.length > 0 ? (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-[var(--border)]">
                  <th className="py-2 pr-3">Order</th>
                  <th className="py-2 pr-3">Debit</th>
                  <th className="py-2 pr-3">Credit</th>
                  <th className="py-2">Amount (INR)</th>
                </tr>
              </thead>
              <tbody>
                {ledgerRows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--border)]">
                    <td className="py-2 pr-3 font-mono">{row.order_id.slice(0, 8)}…</td>
                    <td className="py-2 pr-3 font-bold">{row.debit_account}</td>
                    <td className="py-2 pr-3 font-bold">{row.credit_account}</td>
                    <td className="py-2 font-mono">₹{(Number(row.amount_minor) / 100).toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>

      {status === 'loading' ? <StateBoundary status="loading" /> : null}
      {status === 'error' ? (
        <StateBoundary status="error" error={errorObj} onRetry={() => setStatus('idle')} />
      ) : null}
      {msg ? (
        <p className="text-xs font-bold bg-[#ECFDF5] text-[#047857] p-3 rounded-xl border border-emerald-200">
          {msg}
        </p>
      ) : null}
    </div>
  );
}
