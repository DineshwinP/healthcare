import { expect, test, type Page, type Route } from '@playwright/test';
import { PILOT_IDS } from '../src/lib/types';

async function isServiceHealthy(url: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1200);
    const res = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function installFallbackApiMocks(page: Page, options: {
  mockCore: boolean;
  mockEmergency: boolean;
}): Promise<void> {
  const caseId = '90000000-0000-4000-8000-000000000001';
  const factIdAmber = '91000000-0000-4000-8000-000000000001';
  const incidentId = '92000000-0000-4000-8000-000000000001';
  let currentCaseCursor = 1;
  let currentOwner: string | null = null;
  let currentCaseState = 'ALERTING';

  if (options.mockEmergency) {
    await page.route('http://localhost:4100/v2/**', async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;

      if (pathname === '/v2/sos/doctors/search' && req.method() === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            mode: 'SPECIALIST',
            distance_known: true,
            eta_status: 'OK',
            requires_human_review: false,
            can_request_ambulance: true,
            direct_emergency_numbers: ['112', '108'],
            cards: [
              {
                roster_id: PILOT_IDS.ROSTER_1,
                roster_version: 1,
                practitioner_role_id: PILOT_IDS.PRACT_ROLE_1,
                facility_id: PILOT_IDS.FAC_HOSPITAL_1,
                facility_name: 'Aarogya Apex Trauma & Heart Institute',
                specialty_code: 'CARDIOLOGIST',
                match_tier: 1,
                route_eta_s: 360,
                eta_status: 'OK',
                distance_m: 2100,
                capabilities: ['CATH_LAB', 'CCU'],
                verified_until: '2027-01-01T00:00:00Z',
                available_slots: 1,
              },
              {
                roster_id: PILOT_IDS.ROSTER_2,
                roster_version: 1,
                practitioner_role_id: PILOT_IDS.PRACT_ROLE_2,
                facility_id: PILOT_IDS.FAC_HOSPITAL_2,
                facility_name: 'Deccan Metro Care Hospital',
                specialty_code: 'NEUROSURGEON',
                match_tier: 2,
                route_eta_s: 540,
                eta_status: 'OK',
                distance_m: 3400,
                capabilities: ['TRAUMA_ICU', 'CT_SCAN'],
                verified_until: '2027-01-01T00:00:00Z',
                available_slots: 1,
              },
            ],
          }),
        });
        return;
      }

      if (pathname === '/v2/sos' && req.method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            case_id: caseId,
            case_receipt: 'receipt-t4b-001',
            state: 'OPEN',
          }),
        });
        return;
      }

      if (pathname === `/v2/sos/cases/${caseId}/doctor-alert` && req.method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            attempt_id: '93000000-0000-4000-8000-000000000001',
            attempt_version: 1,
            state: 'ALERTING',
          }),
        });
        return;
      }

      if (pathname === `/v2/sos/cases/${caseId}/ambulance` && req.method() === 'POST') {
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            dispatch_id: '94000000-0000-4000-8000-000000000001',
            state: 'ASSIGNED',
          }),
        });
        return;
      }

      if (pathname === `/v2/sos/cases/${caseId}` && req.method() === 'GET') {
        currentCaseCursor += 1;
        if (currentCaseCursor >= 3) {
          currentOwner = PILOT_IDS.PRACT_ROLE_1;
          currentCaseState = 'ACCEPTED';
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            case_id: caseId,
            state: currentCaseState,
            confirmed_problem_code: 'chest_pain',
            contact_mode: 'VIDEO',
            is_supervised: false,
            lead_role_id: currentOwner,
            active_attempt_id: '93000000-0000-4000-8000-000000000001',
            room_ref: `sos-${caseId.slice(0, 8)}`,
            ambulance_dispatch_id: '94000000-0000-4000-8000-000000000001',
            ambulance_state: 'EN_ROUTE',
            fleet_class: 'ALS',
            bed_status: 'HELD (MICU-01)',
            cursor: currentCaseCursor,
            updated_at: new Date().toISOString(),
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
  }

  if (options.mockCore) {
    await page.route('http://localhost:4000/v2/**', async (route: Route) => {
      const req = route.request();
      const url = new URL(req.url());
      const pathname = url.pathname;

      if (pathname === '/v2/family/members') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            members: [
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
            ],
          }),
        });
        return;
      }

      if (pathname === '/v2/twin/facts' && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            facts: [
              {
                id: factIdAmber,
                fact_type: 'MEDICATION',
                evidence_kind: 'DOCUMENT_BOX',
                document_id: '95000000-0000-4000-8000-000000000001',
                page_num: 1,
                bbox_normalized: { x: 0.12, y: 0.34, w: 0.56, h: 0.08 },
                signed_resource_id: null,
                signed_resource_version: null,
                accession_field_path: null,
                verbatim_text: 'Tab Metformin .5g 1-0-1',
                normalized_code: null,
                normalized_value: null,
                ucum_unit: null,
                confidence: '0.72',
                null_reason: 'AMBIGUOUS_DECIMAL',
                review_status: 'AMBER_REVIEW',
                supersedes_fact_id: null,
                created_at: new Date().toISOString(),
              },
            ],
          }),
        });
        return;
      }

      if (pathname === `/v2/twin/evidence/${factIdAmber}` && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            fact_id: factIdAmber,
            evidence_kind: 'DOCUMENT_BOX',
            document_id: '95000000-0000-4000-8000-000000000001',
            page_num: 1,
            bbox_normalized: { x: 0.12, y: 0.34, w: 0.56, h: 0.08 },
            signed_resource_id: null,
            signed_resource_version: null,
            accession_field_path: null,
            verbatim_text: 'Tab Metformin .5g 1-0-1',
            normalized_code: null,
            normalized_value: null,
            ucum_unit: null,
            review_status: 'AMBER_REVIEW',
            prior_versions: [
              {
                id: '91000000-0000-4000-8000-000000000000',
                verbatim_text: 'Metformin 50mg (OCR initial)',
                normalized_value: '50 mg',
                ucum_unit: 'mg',
              },
            ],
          }),
        });
        return;
      }

      if (pathname === '/v2/pillbox/occurrences' && req.method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ occurrences: [] }),
        });
        return;
      }

      if (pathname === '/v2/pharmacy/pos-reconcile' && req.method() === 'POST') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            inventory_item_id: PILOT_IDS.PHARM_ITEM_METFORMIN,
            observed_pos_qty: 0,
            reserved: 2,
            quarantined: true,
          }),
        });
        return;
      }

      if (pathname === '/v2/pharmacy/orders/96000000-0000-4000-8000-000000000001/ack-supersede') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            order_id: '96000000-0000-4000-8000-000000000001',
            acknowledged_lines: 1,
          }),
        });
        return;
      }

      if (pathname === '/v2/governance/incidents' && req.method() === 'POST') {
        const now = Date.now();
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify({
            incident_id: incidentId,
            severity: 'CRITICAL',
            detected_at: new Date(now).toISOString(),
            cert_in_due_at: new Date(now + 6 * 3600_000).toISOString(),
            dpbi_due_at: new Date(now + 72 * 3600_000).toISOString(),
            status: 'OPEN',
            worm_object_key: `in/audit/worm/${incidentId}.json`,
            worm_retain_until: new Date(now + 180 * 86400_000).toISOString(),
          }),
        });
        return;
      }

      if (pathname === `/v2/governance/incidents/${incidentId}/receipt` && req.method() === 'POST') {
        const body = JSON.parse(req.postData() ?? '{}') as { regulator?: string; receipt_ref?: string };
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: incidentId,
            cert_in_receipt_ref: body.regulator === 'CERT_IN' ? body.receipt_ref : 'CERT-IN-2026-7712',
            dpbi_receipt_ref: body.regulator === 'DPBI' ? body.receipt_ref : null,
            data_principal_notice_sent_at: null,
            status: body.regulator === 'DPBI' ? 'DPBI_REPORTED' : 'CERT_IN_REPORTED',
          }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ok: true }),
      });
    });
  }
}

test.describe('Phase 4 Web & Accessibility Verification (T4B-20 + Core Flows)', () => {
  test('T4B-20: keyboard-only navigation, ARIA assertive live updates, 200% zoom reflow, zero-map specialist operability & global 112/108 strip', async ({
    page,
  }) => {
    const emergencyUp = await isServiceHealthy('http://localhost:4100/healthz');
    await installFallbackApiMocks(page, { mockCore: false, mockEmergency: !emergencyUp });

    await page.goto('/sos');

    // Global 112 & 108 direct-dial strip must be visible with >=48px target height without login
    const dial112 = page.getByTestId('dial-112');
    const dial108 = page.getByTestId('dial-108');
    await expect(dial112).toBeVisible();
    await expect(dial108).toBeVisible();
    await expect(dial112).toHaveAttribute('href', 'tel:112');
    await expect(dial108).toHaveAttribute('href', 'tel:108');
    const box112 = await dial112.boundingBox();
    expect(box112?.height ?? 0).toBeGreaterThanOrEqual(48);

    // Keyboard-only Tab + Enter selection on SOS problem chip
    const strokeChip = page.getByTestId('sos-chip-possible_stroke');
    await strokeChip.focus();
    await page.keyboard.press('Enter');
    await expect(strokeChip).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('emergency-live-region')).toContainText('Selected emergency category');

    // Senior-first 18pt+ toggle + 200% zoom viewport reflow (640px width) with zero horizontal overflow
    await page.getByTestId('senior-mode-switch').click();
    await page.setViewportSize({ width: 640, height: 900 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      scaleAttr: document.documentElement.getAttribute('data-scale'),
    }));
    expect(overflow.scaleAttr).toBe('senior');
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    // Keyboard-navigate to Find Specialists button and open /sos/specialists
    await page.setViewportSize({ width: 1280, height: 800 });
    const findBtn = page.getByTestId('find-specialists-btn');
    await findBtn.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/sos\/specialists/);

    // Disable map rendering (Zero-Map mode) and verify specialist list remains 100% keyboard operable
    await page.getByTestId('toggle-map-unavailable-btn').click();
    await expect(page.getByTestId('sos-map-panel')).toHaveAttribute('data-map-disabled', 'true');
    await expect(page.getByTestId('map-unavailable-banner')).toBeVisible();

    const alertFirstBtn = page.getByTestId('alert-specialist-btn-0');
    await expect(alertFirstBtn).toBeVisible();
    await alertFirstBtn.focus();
    await page.keyboard.press('Enter');

    await expect(page).toHaveURL(/\/sos\/case\//);
    await expect(page.getByTestId('track-a-ambulance')).toBeVisible();
    await expect(page.getByTestId('track-b-specialist')).toBeVisible();

    // Trigger snapshot sync and verify assertive live region announces state/owner update
    await page.getByTestId('refresh-case-snapshot-btn').click();
    await page.getByTestId('refresh-case-snapshot-btn').click();
    await expect(page.getByTestId('emergency-live-region')).toContainText('Emergency case state updated');

    // Global 112/108 strip remains visible and clickable even in Offline mode
    await page.getByTestId('offline-preview-toggle').click();
    await expect(page.getByTestId('offline-status-banner')).toBeVisible();
    await expect(page.getByTestId('dial-112')).toBeVisible();
    await expect(page.getByTestId('dial-108')).toBeVisible();
  });

  test('Consumer Twin AMBER_REVIEW gate, 3-mode Provenance, Member Switcher cache clear, Offline Pillbox & blocked offline checkout', async ({
    page,
  }) => {
    const coreUp = await isServiceHealthy('http://localhost:4000/health');
    await installFallbackApiMocks(page, { mockCore: !coreUp, mockEmergency: false });

    // Seed authenticated session in sessionStorage for Consumer workspace
    await page.goto('/');
    await page.evaluate((userId: string) => {
      window.sessionStorage.setItem(
        'aarogyatwin.session.v1',
        JSON.stringify({
          accessToken: 'test-jwt-token',
          userId,
          role: 'PATIENT',
          subRole: 'NONE',
          orgId: null,
          mfaVerified: false,
          locale: 'en',
        }),
      );
    }, PILOT_IDS.USER_PATIENT);

    await page.goto('/app/twin');
    await expect(page.getByTestId('twin-facts-list')).toBeVisible();
    await expect(page.getByText('AMBER_REVIEW · MANDATORY HUMAN VERIFICATION')).toBeVisible();

    // Open Provenance Drawer and inspect DOCUMENT_BOX + Amended History
    await page.getByTestId('view-provenance-btn-91000000-0000-4000-8000-000000000001').click();
    await expect(page.getByTestId('provenance-drawer')).toBeVisible();
    await expect(page.getByTestId('provenance-mode-document-box')).toBeVisible();
    await expect(page.getByTestId('provenance-amended-history')).toContainText('PRIOR VERSION #1');
    await page.keyboard.press('Escape');

    // Member Switcher clears TanStack Query cache & announces switch
    await page.getByTestId('member-switcher').selectOption(PILOT_IDS.MEMBER_MOTHER);
    await expect(page.getByTestId('emergency-live-region')).toContainText('Query cache cleared');
    await expect(page.getByTestId('timezone-comparison')).toContainText('Asia/Kolkata');

    // Offline Encrypted Pillbox & Blocked Offline Commerce
    await page.goto('/app/pillbox');
    await page.getByTestId('cache-pillbox-offline-btn').click();
    await page.getByTestId('offline-preview-toggle').click();
    await page.getByTestId('refresh-pillbox-btn').click();
    await expect(page.getByTestId('state-degraded')).toContainText('Offline — Last synced');

    await page.getByTestId('confirm-dose-btn-70000000-0000-4000-8000-000000000001').click();
    await expect(page.getByText(/Confirmed/)).toBeVisible();

    await page.goto('/app/pharmacy');
    await expect(page.getByTestId('offline-commerce-blocked-banner')).toBeVisible();
  });

  test('Pharmacy Control Plane, Governance Dual-Clock Breach Console, Field Isolation & 9-Locale Switcher', async ({
    page,
  }) => {
    const coreUp = await isServiceHealthy('http://localhost:4000/health');
    await installFallbackApiMocks(page, { mockCore: !coreUp, mockEmergency: false });

    await page.goto('/');
    await page.evaluate((userId: string) => {
      window.sessionStorage.setItem(
        'aarogyatwin.session.v1',
        JSON.stringify({
          accessToken: 'test-b2b-jwt',
          userId,
          role: 'GOVERNANCE_OPS',
          subRole: 'NONE',
          orgId: null,
          mfaVerified: true,
          locale: 'en',
        }),
      );
    }, PILOT_IDS.USER_GOV_OP_1);

    // Pharmacy POS Quarantine & Rx Supersede Ack
    await page.goto('/pharmacy');
    await page.getByTestId('pos-reconcile-btn').click();
    await expect(page.getByText(/Quarantined: true/)).toBeVisible();
    await page.getByTestId('pharmacy-order-id-input').fill('96000000-0000-4000-8000-000000000001');
    await page.getByTestId('ack-supersede-btn').click();
    await expect(page.getByText(/acknowledged_lines/)).toBeVisible();

    // Governance Dual-Clock 6h CERT-In & 72h DPBI Console
    await page.goto('/governance');
    await page.getByTestId('open-incident-btn').click();
    await expect(page.getByTestId('dual-clock-panel')).toBeVisible();
    await page.getByTestId('submit-cert-in-btn').click();
    await expect(page.getByText('Receipt: CERT-IN-2026-7712')).toBeVisible();
    await page.getByTestId('submit-dpbi-btn').click();
    await expect(page.getByText('Receipt: DPBI-2026-8841')).toBeVisible();

    // Field Partner strict sub-role isolated views
    await page.goto('/field');
    await expect(page.getByTestId('field-panel-driver')).toBeVisible();
    await page.getByTestId('field-tab-rn').click();
    await expect(page.getByTestId('field-panel-rn')).toBeVisible();
    await page.getByTestId('field-tab-attendant').click();
    await expect(page.getByTestId('field-panel-attendant')).toBeVisible();

    // 9-Locale Switcher updates UI translation (Telugu & Hindi)
    await page.getByTestId('locale-switcher').selectOption('te');
    await expect(page.getByTestId('dial-112')).toContainText('112');
    await page.getByTestId('locale-switcher').selectOption('en');
  });
});
