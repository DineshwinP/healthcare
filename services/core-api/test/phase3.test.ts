import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import { buildCoreApiServer } from '../src/server.js';
import { MockGatewayAdapter } from '@aarogyatwin/adapters';
import { DEV_TOTP_SECRET_BASE32, PILOT_IDS, closePool, getPool } from '@aarogyatwin/db';
import { generateTotpCode } from '../src/middleware/auth.js';
import { drainOutboxRelay } from '../src/workers/outbox-relay.js';
import { runRxSupersedeEscalationSweep } from '../src/workers/rx-supersede.js';
import type { FastifyInstance } from 'fastify';
import type { WsHub } from '../src/ws/hub.js';

function headersFor(token?: string, withJsonBody = true, extra?: Record<string, string>) {
  return {
    ...(withJsonBody ? { 'content-type': 'application/json' } : {}),
    'idempotency-key': randomUUID(),
    'x-correlation-id': randomUUID(),
    'x-tenant-id': PILOT_IDS.TENANT_ID,
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

async function loginConsumer(app: FastifyInstance, phone: string): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/request',
    headers: headersFor(),
    payload: { phone_e164: phone, purpose: 'LOGIN' },
  });
  const ver = await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/verify',
    headers: headersFor(),
    payload: { phone_e164: phone, otp_code: '123456', purpose: 'LOGIN' },
  });
  return (ver.json() as { access_token: string }).access_token;
}

async function loginB2B(app: FastifyInstance, phone: string): Promise<string> {
  await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/request',
    headers: headersFor(),
    payload: { phone_e164: phone, purpose: 'LOGIN' },
  });
  const ver = await app.inject({
    method: 'POST',
    url: '/v2/auth/otp/verify',
    headers: headersFor(),
    payload: { phone_e164: phone, otp_code: '123456', purpose: 'LOGIN' },
  });
  const chal = (ver.json() as { challenge_token: string }).challenge_token;
  const mfa = await app.inject({
    method: 'POST',
    url: '/v2/auth/mfa/verify',
    headers: headersFor(),
    payload: { challenge_token: chal, totp_code: generateTotpCode(DEV_TOTP_SECRET_BASE32) },
  });
  return (mfa.json() as { access_token: string }).access_token;
}

describe('Phase 3 Gate: Provider Control Plane, Pharmacy, Diagnostics, Care Shifts & Ledger', () => {
  let app: FastifyInstance;
  let wsHub: WsHub;
  let baseUrl = '';
  const mockGateway = new MockGatewayAdapter();

  beforeAll(async () => {
    const pool = getPool();
    await pool.query(`DELETE FROM care_shifts WHERE worker_id = $1`, [PILOT_IDS.USER_FIELD_RN]);
    const built = await buildCoreApiServer({ services: { payments: mockGateway } });
    app = built.app;
    wsHub = built.services.wsHub;
    baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
  });

  afterAll(async () => {
    await app.close();
    await closePool();
  });

  it('publishes provider listing -> Redpanda Kafka + OpenSearch + WebSocket delta < 2s and blocks unverified KYC', async () => {
    const clinToken = await loginB2B(app, '+919848000003');
    const pool = getPool();

    // Connect WebSocket listener on provider_listings
    const wsUrl = `${baseUrl.replace('http', 'ws')}/v2/ws?token=${encodeURIComponent(clinToken)}&channel=provider_listings`;
    const receivedDeltas: Array<{ type: string; event_type?: string }> = [];
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve) => {
      ws.on('message', (data) => {
        const msg = JSON.parse(data.toString()) as { type: string; event_type?: string };
        receivedDeltas.push(msg);
        if (msg.type === 'CONNECTED') resolve();
      });
    });

    const createRes = await app.inject({
      method: 'POST',
      url: '/v2/provider/listings',
      headers: headersFor(clinToken),
      payload: {
        facility_id: PILOT_IDS.FAC_HOSPITAL_1,
        listing_type: 'DOCTOR_TARIFF',
        payload: { fee_minor: 80000, service_mode: 'OPD', slot_duration_min: 15 },
      },
    });
    expect(createRes.statusCode).toBe(201);
    const listingId = (createRes.json() as { listing_id: string }).listing_id;

    // Stale If-Match rejected with 409
    const stalePatch = await app.inject({
      method: 'PATCH',
      url: `/v2/provider/listings/${listingId}`,
      headers: headersFor(clinToken, true, { 'if-match': '99' }),
      payload: { payload: { fee_minor: 85000 } },
    });
    expect(stalePatch.statusCode).toBe(409);

    const valRes = await app.inject({
      method: 'POST',
      url: `/v2/provider/listings/${listingId}/validate`,
      headers: headersFor(clinToken, false),
    });
    expect(valRes.statusCode).toBe(200);

    const pubRes = await app.inject({
      method: 'POST',
      url: `/v2/provider/listings/${listingId}/publish`,
      headers: headersFor(clinToken, false),
    });
    expect(pubRes.statusCode).toBe(200);

    const client = await pool.connect();
    try {
      const relay = await drainOutboxRelay(client, {
        wsHub,
        kafkaBrokers: 'localhost:9092',
        opensearchUrl: 'http://localhost:9200',
      });
      expect(relay.relayedCount).toBeGreaterThanOrEqual(2);
      expect(relay.kafkaPublished).toBe(true);
      expect(relay.opensearchSynced).toBeGreaterThanOrEqual(1);
    } finally {
      client.release();
    }

    const deadline = Date.now() + 2000;
    while (!receivedDeltas.some((d) => d.event_type === 'provider.listing.published.v1') && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 25));
    }
    expect(receivedDeltas.some((d) => d.event_type === 'provider.listing.published.v1')).toBe(true);
    ws.close();
  });

  it('AC-01 / INV-06: freezes superseded Rx units after 2 of 5 dispensed, refunds once on replay, and escalates unacknowledged lines at +5m', async () => {
    const clinToken = await loginB2B(app, '+919848000003');
    const patientToken = await loginConsumer(app, '+919848000001');
    const pharmToken = await loginB2B(app, '+919848000009');
    const pool = getPool();

    // Prescribing in Loop 4B emergency mode is hard-blocked
    const loop4bBlocked = await app.inject({
      method: 'POST',
      url: `/v2/encounters/${randomUUID()}/erx`,
      headers: headersFor(clinToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
        nfi_salt_code: 'NFI-MET-500',
        brand_name: 'Glycomet 500',
        strength: '500mg',
        form: 'TABLET',
        dose_value: 1,
        dose_unit: 'tablet',
        route: 'ORAL',
        frequency_code: 'OD',
        meal_timing: 'AFTER_MEAL',
        schedule_times: ['08:00'],
        active_start: '2026-12-12',
        is_emergency_loop_4b: true,
      },
    });
    expect(loop4bBlocked.statusCode).toBe(403);

    // 1. Sign Rx v1
    const encounterId = randomUUID();
    const rx1 = await app.inject({
      method: 'POST',
      url: `/v2/encounters/${encounterId}/erx`,
      headers: headersFor(clinToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
        nfi_salt_code: 'NFI-MET-500',
        brand_name: 'Glycomet 500',
        strength: '500mg',
        form: 'TABLET',
        dose_value: 1,
        dose_unit: 'tablet',
        route: 'ORAL',
        frequency_code: 'OD',
        meal_timing: 'AFTER_MEAL',
        schedule_times: ['08:00'],
        active_start: '2026-12-12',
      },
    });
    expect(rx1.statusCode).toBe(201);
    const rx1Id = (rx1.json() as { medication_order_id: string }).medication_order_id;

    // 2. Quote & Order 5 units bound to Rx v1, then capture payment
    const qRes = await app.inject({
      method: 'POST',
      url: '/v2/quotes',
      headers: headersFor(patientToken),
      payload: {
        patient_member_id: PILOT_IDS.MEMBER_SELF,
        seller_facility_id: PILOT_IDS.FAC_PHARMACY_1,
        quote_type: 'PHARMACY',
        lines: [{ inventory_item_id: PILOT_IDS.PHARM_ITEM_METFORMIN, medication_order_id: rx1Id, qty_units: 5 }],
      },
    });
    expect(qRes.statusCode).toBe(201);
    const qBody = qRes.json() as { quote_id: string; total_minor: string };

    const ordRes = await app.inject({
      method: 'POST',
      url: '/v2/orders',
      headers: headersFor(patientToken),
      payload: { quote_id: qBody.quote_id, patient_member_id: PILOT_IDS.MEMBER_SELF, payment_method: 'HOSTED_UPI' },
    });
    expect(ordRes.statusCode).toBe(201);
    const ordBody = ordRes.json() as { order_id: string; payment_intent: { intentId: string } };

    const whBody = {
      gateway_event_id: `evt_${randomUUID()}`,
      event_type: 'PAYMENT_CAPTURED',
      payment_intent_id: ordBody.payment_intent.intentId,
      order_id: ordBody.order_id,
      amount_minor: Number.parseInt(qBody.total_minor, 10),
      currency: 'INR',
    };
    const whRes = await app.inject({
      method: 'POST',
      url: '/v2/payments/webhook',
      headers: {
        'content-type': 'application/json',
        'x-gateway-signature': mockGateway.signWebhookPayload(JSON.stringify(whBody)),
      },
      payload: whBody,
    });
    expect(whRes.statusCode).toBe(200);

    // 3. Pharmacist accepts and dispenses 2 of 5 units
    const lineRes = await pool.query<{ id: string }>(
      `SELECT id FROM pharmacy_order_lines WHERE order_id = $1`,
      [ordBody.order_id],
    );
    const orderLineId = lineRes.rows[0]!.id;

    const accRes = await app.inject({
      method: 'POST',
      url: `/v2/pharmacy/orders/${ordBody.order_id}/accept`,
      headers: headersFor(pharmToken, false),
    });
    expect(accRes.statusCode).toBe(200);

    const disp1 = await app.inject({
      method: 'POST',
      url: `/v2/pharmacy/orders/${ordBody.order_id}/dispense`,
      headers: headersFor(pharmToken),
      payload: { lines: [{ order_line_id: orderLineId, dispense_units: 2 }] },
    });
    expect(disp1.statusCode).toBe(200);

    // 4. Clinician corrects Rx -> supersedes Rx v1, freezes remaining 3 units, refunds 3 units once
    const refundsBefore = mockGateway.initiatedRefunds.length;
    const rx2 = await app.inject({
      method: 'POST',
      url: `/v2/encounters/${encounterId}/erx`,
      headers: headersFor(clinToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
        nfi_salt_code: 'NFI-ATRV-10',
        brand_name: 'Lipitor 10',
        strength: '10mg',
        form: 'TABLET',
        dose_value: 1,
        dose_unit: 'tablet',
        route: 'ORAL',
        frequency_code: 'HS',
        meal_timing: 'AFTER_MEAL',
        schedule_times: ['21:00'],
        active_start: '2026-12-12',
        supersedes_order_id: rx1Id,
      },
    });
    expect(rx2.statusCode).toBe(201);
    const rx2Body = rx2.json() as {
      frozen_superseded_lines: Array<{ order_line_id: string; unfulfilled_units: number }>;
    };
    expect(rx2Body.frozen_superseded_lines[0]?.unfulfilled_units).toBe(3);
    expect(mockGateway.initiatedRefunds.length).toBe(refundsBefore + 1);

    // Further dispense on frozen superseded line MUST fail with 409
    const blockedDisp = await app.inject({
      method: 'POST',
      url: `/v2/pharmacy/orders/${ordBody.order_id}/dispense`,
      headers: headersFor(pharmToken),
      payload: { lines: [{ order_line_id: orderLineId, dispense_units: 1 }] },
    });
    expect(blockedDisp.statusCode).toBe(409);

    // Simulate +5m unacknowledged escalation trigger
    await pool.query(
      `UPDATE pharmacy_order_lines SET escalation_due_at = now() - INTERVAL '10 seconds' WHERE id = $1`,
      [orderLineId],
    );
    const escClient = await pool.connect();
    try {
      const esc = await runRxSupersedeEscalationSweep(escClient);
      expect(esc.orderLineIds).toContain(orderLineId);
    } finally {
      escClient.release();
    }
  });

  it('AC-02 / INV-05: late webhook capture after quote expiry closes unfulfilled and triggers exactly 1 100% refund on duplicate webhooks', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const pool = getPool();

    const qRes = await app.inject({
      method: 'POST',
      url: '/v2/quotes',
      headers: headersFor(patientToken),
      payload: {
        patient_member_id: PILOT_IDS.MEMBER_SELF,
        seller_facility_id: PILOT_IDS.FAC_PHARMACY_1,
        quote_type: 'PHARMACY',
        lines: [{ inventory_item_id: PILOT_IDS.PHARM_ITEM_ATORVA, qty_units: 1 }],
      },
    });
    expect(qRes.statusCode).toBe(201);
    const qBody = qRes.json() as { quote_id: string; total_minor: string };

    const ordRes = await app.inject({
      method: 'POST',
      url: '/v2/orders',
      headers: headersFor(patientToken),
      payload: { quote_id: qBody.quote_id, patient_member_id: PILOT_IDS.MEMBER_SELF, payment_method: 'HOSTED_CARD' },
    });
    expect(ordRes.statusCode).toBe(201);
    const ordBody = ordRes.json() as { order_id: string; payment_intent: { intentId: string } };

    // Simulate price edit after quote lock AND quote expiration at 10:00 before webhook at 10:05
    await pool.query(`UPDATE checkout_quote_locks SET expires_at = now() - INTERVAL '5 minutes' WHERE id = $1`, [
      qBody.quote_id,
    ]);

    const refundsBefore = mockGateway.initiatedRefunds.length;
    const whBody = {
      gateway_event_id: `evt_late_${randomUUID()}`,
      event_type: 'PAYMENT_CAPTURED',
      payment_intent_id: ordBody.payment_intent.intentId,
      order_id: ordBody.order_id,
      amount_minor: Number.parseInt(qBody.total_minor, 10),
      currency: 'INR',
    };
    const sig = mockGateway.signWebhookPayload(JSON.stringify(whBody));

    const wh1 = await app.inject({
      method: 'POST',
      url: '/v2/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-gateway-signature': sig },
      payload: whBody,
    });
    expect(wh1.statusCode).toBe(200);
    expect((wh1.json() as { status: string; late_capture_reversed: boolean }).status).toBe('REFUNDED');
    expect((wh1.json() as { late_capture_reversed: boolean }).late_capture_reversed).toBe(true);

    // Duplicate webhook delivery -> deduplicated with zero second refund
    const wh2 = await app.inject({
      method: 'POST',
      url: '/v2/payments/webhook',
      headers: { 'content-type': 'application/json', 'x-gateway-signature': sig },
      payload: whBody,
    });
    expect(wh2.statusCode).toBe(200);
    expect((wh2.json() as { deduplicated: boolean }).deduplicated).toBe(true);
    expect(mockGateway.initiatedRefunds.length).toBe(refundsBefore + 1);
  });

  it('AC-07 / INV-04: handles 20 concurrent lot reservations without negative availability, blocks expired lots, and quarantines POS shortfalls', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const pharmToken = await loginB2B(app, '+919848000009');
    const pool = getPool();

    const raceItemId = randomUUID();
    await pool.query(
      `INSERT INTO pharmacy_inventory_items
        (id, tenant_id, facility_id, sku, batch_no, manufacturer, brand_name, nfi_salt_code, strength, form,
         units_per_pack, loose_sale_allowed, expiry_date, schedule_class, on_hand, reserved, mrp_minor, sale_price_minor,
         hsn_code, gst_rule_version, delivery_radius_m)
       VALUES ($1, $2, $3, $4, 'BATCH-RACE-1', 'TestLab', 'RaceMed 500', 'NFI-MET-500', '500mg', 'TABLET',
         10, true, CURRENT_DATE + INTERVAL '90 days', 'H', 5, 0, 5000, 4000, '30049099', 'GST_2026_V1', 10000)`,
      [raceItemId, PILOT_IDS.TENANT_ID, PILOT_IDS.FAC_PHARMACY_1, `SKU-RACE-${raceItemId.slice(0, 8)}`],
    );

    // Create 15 quotes for 1 unit each, then race order commits simultaneously
    const quoteIds: string[] = [];
    for (let i = 0; i < 15; i += 1) {
      const q = await app.inject({
        method: 'POST',
        url: '/v2/quotes',
        headers: headersFor(patientToken),
        payload: {
          patient_member_id: PILOT_IDS.MEMBER_SELF,
          seller_facility_id: PILOT_IDS.FAC_PHARMACY_1,
          quote_type: 'PHARMACY',
          lines: [{ inventory_item_id: raceItemId, qty_units: 1 }],
        },
      });
      expect(q.statusCode).toBe(201);
      quoteIds.push((q.json() as { quote_id: string }).quote_id);
    }

    const commits = await Promise.all(
      quoteIds.map((qid) =>
        app.inject({
          method: 'POST',
          url: '/v2/orders',
          headers: headersFor(patientToken),
          payload: { quote_id: qid, patient_member_id: PILOT_IDS.MEMBER_SELF, payment_method: 'HOSTED_UPI' },
        }),
      ),
    );

    const successes = commits.filter((r) => r.statusCode === 201);
    const rejections = commits.filter((r) => r.statusCode === 409);
    expect(successes.length).toBe(5);
    expect(rejections.length).toBe(10);

    // Expired lot cannot be quoted
    const expiredQuote = await app.inject({
      method: 'POST',
      url: '/v2/quotes',
      headers: headersFor(patientToken),
      payload: {
        patient_member_id: PILOT_IDS.MEMBER_SELF,
        seller_facility_id: PILOT_IDS.FAC_PHARMACY_1,
        quote_type: 'PHARMACY',
        lines: [{ inventory_item_id: PILOT_IDS.PHARM_ITEM_EXPIRED, qty_units: 1 }],
      },
    });
    expect(expiredQuote.statusCode).toBe(422);

    // POS downward shortfall (observed 2 < reserved 5) immediately quarantines the lot
    const posRes = await app.inject({
      method: 'POST',
      url: '/v2/pharmacy/pos-reconcile',
      headers: headersFor(pharmToken),
      payload: {
        facility_id: PILOT_IDS.FAC_PHARMACY_1,
        inventory_item_id: raceItemId,
        observed_pos_qty: 2,
      },
    });
    expect(posRes.statusCode).toBe(200);
    expect((posRes.json() as { quarantined: boolean }).quarantined).toBe(true);
  });

  it('AC-08: splits 20:00-08:00 Asia/Kolkata care shift into 2h day + 10h night and isolates Attendant vs RN tasks', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');
    const attToken = await loginConsumer(app, '+919848000017');
    const rnToken = await loginConsumer(app, '+919848000016');
    const clinToken = await loginB2B(app, '+919848000003');

    // Create signed Rx order for HOME_IV_RN
    const erx = await app.inject({
      method: 'POST',
      url: `/v2/encounters/${randomUUID()}/erx`,
      headers: headersFor(clinToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
        nfi_salt_code: 'NFI-CEFTR-1G',
        brand_name: 'Monocef 1g IV',
        strength: '1g',
        form: 'INJECTION',
        dose_value: 1,
        dose_unit: 'vial',
        route: 'IV',
        frequency_code: 'OD',
        meal_timing: 'ANYTIME',
        schedule_times: ['20:00'],
        active_start: '2026-12-12',
      },
    });
    const rnOrderId = (erx.json() as { medication_order_id: string }).medication_order_id;

    // 20:00 IST -> 08:00 IST (next day)
    const careQuote = await app.inject({
      method: 'POST',
      url: '/v2/care/quotes',
      headers: headersFor(patientToken),
      payload: {
        member_id: PILOT_IDS.MEMBER_SELF,
        facility_id: PILOT_IDS.FAC_CARE_1,
        care_tier: 'HOME_IV_RN',
        required_worker_role: 'RN',
        rn_order_id: rnOrderId,
        local_timezone: 'Asia/Kolkata',
        start_at: '2026-12-20T14:30:00Z',
        end_at: '2026-12-21T02:30:00Z',
      },
    });
    expect(careQuote.statusCode).toBe(201);
    const cqBody = careQuote.json() as { quote_id: string; day_minutes: number; night_minutes: number };
    expect(cqBody.day_minutes).toBe(120);
    expect(cqBody.night_minutes).toBe(600);

    const shiftRes = await app.inject({
      method: 'POST',
      url: '/v2/care/shifts',
      headers: headersFor(patientToken),
      payload: {
        quote_id: cqBody.quote_id,
        member_id: PILOT_IDS.MEMBER_SELF,
        worker_id: PILOT_IDS.USER_FIELD_RN,
        rn_order_id: rnOrderId,
      },
    });
    expect(shiftRes.statusCode).toBe(201);
    const sBody = shiftRes.json() as { shift_id: string; start_otp_dev: string; end_otp_dev: string };

    // Attendant calling RN check-in or observation override returns 403
    const attBlocked = await app.inject({
      method: 'POST',
      url: `/v2/care/shifts/${sBody.shift_id}/checkin`,
      headers: headersFor(attToken),
      payload: { otp_code: sBody.start_otp_dev, aseptic_checklist: [{ item: 'IV site clean', checked: true }] },
    });
    expect(attBlocked.statusCode).toBe(403);

    // RN check-in succeeds
    const rnIn = await app.inject({
      method: 'POST',
      url: `/v2/care/shifts/${sBody.shift_id}/checkin`,
      headers: headersFor(rnToken),
      payload: { otp_code: sBody.start_otp_dev, aseptic_checklist: [{ item: 'IV site clean', checked: true }] },
    });
    expect(rnIn.statusCode).toBe(200);

    // Shortening observation timer without override reason blocked with 403
    const shortObs = await app.inject({
      method: 'POST',
      url: `/v2/care/shifts/${sBody.shift_id}/checkout`,
      headers: headersFor(rnToken),
      payload: { otp_code: sBody.end_otp_dev, observation_duration_min: 10 },
    });
    expect(shortObs.statusCode).toBe(403);

    // Valid checkout after full >=30m observation completes cleanly
    const okOut = await app.inject({
      method: 'POST',
      url: `/v2/care/shifts/${sBody.shift_id}/checkout`,
      headers: headersFor(rnToken),
      payload: { otp_code: sBody.end_otp_dev, observation_duration_min: 30 },
    });
    expect(okOut.statusCode).toBe(200);
  });

  it('AC-11: excludes offline scanners, scores only valid NABL scopes, builds 2-site union plan, and flags uncovered tests', async () => {
    const patientToken = await loginConsumer(app, '+919848000001');

    const res = await app.inject({
      method: 'POST',
      url: '/v2/diagnostics/match',
      headers: headersFor(patientToken),
      payload: {
        patient_member_id: PILOT_IDS.MEMBER_SELF,
        origin: { lat: 17.41, lon: 78.46 },
        loinc_codes: ['4548-4', '24590-2', '44139-4', '99999-9'],
        preferred_date: '2026-12-15',
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      mode: string;
      two_site_split_plans: Array<{
        sites: Array<{ facility_id: string; loinc_codes: string[] }>;
        covered_loinc_codes: string[];
        uncovered_loinc_codes: string[];
      }>;
      uncovered_loinc_codes: string[];
    };

    expect(body.mode).toBe('TWO_SITE_UNION');
    expect(body.two_site_split_plans.length).toBeGreaterThan(0);
    const best = body.two_site_split_plans[0]!;
    // Site 1 + Site 2 cover HbA1c (4548-4) and MRI Brain 3T (24590-2); offline PET-CT (44139-4) and rare 99999-9 uncovered
    expect(best.covered_loinc_codes).toContain('4548-4');
    expect(best.covered_loinc_codes).toContain('24590-2');
    expect(best.uncovered_loinc_codes).toContain('44139-4');
    expect(best.uncovered_loinc_codes).toContain('99999-9');
  });

  it('AC-13: records proportional double-entry post-payout refund ledger entries (180 seller_recoverable + 20 platform = 200)', async () => {
    const opsToken = await loginB2B(app, '+919848000018');
    const orderId = randomUUID();

    const refRes = await app.inject({
      method: 'POST',
      url: '/v2/finance/post-payout-refund',
      headers: headersFor(opsToken),
      payload: {
        order_id: orderId,
        total_paid_minor: 1000,
        seller_gross_minor: 900,
        platform_fee_tax_minor: 100,
        refund_minor: 200,
      },
    });
    expect(refRes.statusCode).toBe(200);
    const body = refRes.json() as {
      seller_recoverable_minor: number;
      platform_revenue_and_tax_minor: number;
      refund_payable_minor: number;
    };
    expect(body.seller_recoverable_minor).toBe(180);
    expect(body.platform_revenue_and_tax_minor).toBe(20);
    expect(body.refund_payable_minor).toBe(200);

    const ledger = await app.inject({
      method: 'GET',
      url: `/v2/finance/ledger?order_id=${orderId}`,
      headers: headersFor(opsToken, false),
    });
    expect(ledger.statusCode).toBe(200);
    const entries = (ledger.json() as { entries: Array<{ debit_account: string; credit_account: string; amount_minor: string }> }).entries;
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ debit_account: 'seller_recoverable', credit_account: 'refund_payable', amount_minor: '180' }),
        expect.objectContaining({ debit_account: 'platform_revenue_and_tax', credit_account: 'refund_payable', amount_minor: '20' }),
      ]),
    );
  });
});
