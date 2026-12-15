# Google Antigravity Execution Prompt — AarogyaTwin v1 Flutter UI/UX Redesign, Maps & Full Backend Integration

> **Target Engine:** Google Antigravity (Gemini Hydrogen — Reasoning: Very High)  
> **Execution Mode:** Single Autonomous Execution across Phases 0–7  
> **Repository Root:** `/Users/dineshwinpamarti/Desktop/revised health care`  
> **Primary Target App:** `apps/mobile_flutter` (wired to live `services/core-api` on `:4000` and `services/emergency-engine` on `:4100`)

---

## 0. Mission & Non-Negotiable Constraints

You are redesigning the entire **Dart / Flutter** frontend (`apps/mobile_flutter`) of **AarogyaTwin v1** so it looks, feels, and flows like a **modern consumer super-app**—combining **Swiggy's** vibrant bento-grid home, sticky cart bar, and live order timeline with **Rapido / Uber's** map-first split-sheet intake, pulsing live radar, nearby care pins, and real-time tracking—while **preserving 100% of the 10-workspace backend wiring and all 12 engineering invariants (`INV-01`–`INV-12`)**.

### Why the Current UI Must Be Replaced
Audit of `apps/mobile_flutter/lib` shows the backend wiring exists (`ApiClient`, `ReconnectingWsSubscription`, `OfflineStore`), but the UI currently fails as a consumer product because:
1. `HomeScreen` dumps 10 developer-facing cards with raw invariant codes (`INV-01`, `AC-04/06`, `T4B-14`) on the patient's landing screen.
2. `AppShellScaffold` stacks a tall red strip + un-collapsible top bar before content, eating mobile viewport space.
3. `AarogyaTheme` uses flat `elevation: 0` cards with harsh `1px` `#64748B` slate borders on cold gray `#F6F9FC`, lacking depth, warmth, color hierarchy, and modern micro-interactions.
4. `SosScreen` has **no real map** (just a static `ListTile` placeholder) and **hardcodes coordinates** (`17.4156, 78.4483`) instead of using live GPS, reverse geocoding, and interactive nearby pins.

### Mandatory Invariants & Guardrails (DO NOT BREAK)
- **Read `AGENTS.md` and `PHASE_REPORT.md` first.** All rules in `AGENTS.md` apply without exception.
- **`INV-01` (Zero Commercial Ranking in SOS):** Never send ad/sponsor/fee keys to `POST /v2/sos/doctors/search`. Display hospital-site corridor pins only—**never** plot private clinician home/personal GPS coordinates. Keep graceful **Desk / Zero-Map List Mode** when GPS is denied or map tiles fail (`T4B-20`).
- **`INV-02` (Anonymous Transport Independence):** SOS Intake, Specialist Search, and Ambulance Dispatch MUST remain accessible with **zero login**.
- **`INV-08` (Live Grant & Member Isolation):** Switching active family member (`AppController.switchMember`) or receiving `REVOKE_CLEAR` over WebSocket MUST immediately abort in-flight member requests and clear cached clinical UI state.
- **`INV-09` (Zero Raw PII/PCI in Logs):** Never `print()`, `debugPrint()`, or log raw phone numbers, coordinates, PAN/CVV, tokens, or clinical free-text.
- **Accessibility Preservation:** Keep `Senior Mode` (`18pt+` body text, `54dp+` touch targets), `High Contrast` (`WCAG AAA`), 9-locale `l10n` (`en`, `hi`, `te`, `ta`, `kn`, `ml`, `bn`, `mr`, `gu`), `Semantics` labels, and `EmergencyStrip112` (`>=48dp` height, 112 / 108 quick dial).
- **Do NOT modify backend business logic or database migrations** unless a CORS/DTO mismatch prevents a Flutter screen from reading a real endpoint (if any backend change is ever needed, re-run `pnpm typecheck` and `pnpm test`).
- **Execution Discipline:** Execute Phases 0 through 7 sequentially in **this single run**. Do not stop to ask for permission between phases. If a verification command fails, run up to 3 self-healing fix cycles; only halt and write `BLOCKERS.md` if genuinely blocked after 3 cycles.

---

## Phase 0 — Environment, Dependency & Live Backend Preflight

1. Inspect `AGENTS.md`, `apps/mobile_flutter/pubspec.yaml`, `apps/mobile_flutter/lib/ui/core/navigation/aarogya_router.dart`, `services/core-api/src/server.ts`, and `services/emergency-engine/internal/server/server.go`.
2. Verify Flutter SDK & toolchain (`flutter --version`, `dart --version`).
3. Ensure Docker infrastructure (`postgres`, `redis`, `minio`, `redpanda`, `opensearch`, `livekit`) is running if available (`docker-compose -f infra/docker-compose.yml --profile full up -d --wait`) and verify `core-api` (`:4000/health`) and `emergency-engine` (`:4100/healthz`) endpoints are reachable or documented for local launch.
4. Update `apps/mobile_flutter/pubspec.yaml` to add clean, key-free, cross-platform packages (compatible with iOS, Android, macOS, Web):
   - `flutter_map` (interactive OpenStreetMap / CartoDB Voyager tile map, zero API key required)
   - `latlong2` (coordinates, distance, bounding boxes)
   - `geolocator` (live device GPS with permission-denied graceful fallback)
   - `geocoding` (reverse-geocoding coordinates to street/neighborhood name, with fallback)
   - Run `flutter pub get` and `flutter gen-l10n` immediately to verify dependency resolution before writing UI code.

---

## Phase 1 — Vibrant Healthcare Design System & Modern UI Primitives

**Goal:** Replace the boring, border-heavy gray UI in `lib/ui/core/theme/aarogya_theme.dart` and `lib/ui/core/widgets/shared_widgets.dart` with a warm, colorful, high-trust consumer healthcare design system.

### 1.1 Color Palette (`AarogyaTokens` & `AarogyaSemanticColors`)
Keep the `ThemeExtension<AarogyaSemanticColors>` contract and `High Contrast` / `Senior Mode` overrides, but upgrade the standard palette to:
- **Canvases:** Warm Pearl `#F8FAFC` / `#FFFDF9` (`bgCanvas`), Pure Elevated White `#FFFFFF` (`bgCard`), Soft Mint-Tint `#F0FDFA` (`bgSubtle`).
- **Primary Brand (Healing Teal):** `#0D9488` (`brand`), Deep Teal `#0F766E` (`brandDark`), Mint Glow `#CCFBF1` (`brandSoft`).
- **Emergency & Blood SOS (Vibrant Coral-Crimson):** `#E11D48` (`danger`), `#BE123C` (`dangerDark`), `#FFF1F2` (`dangerSoft`).
- **Hospital & Specialists (Electric Indigo/Cobalt):** `#4F46E5` (`blue`), `#EEF2FF` (`blueSoft`).
- **Pharmacy & Vitals (Fresh Emerald):** `#059669` (`success`), `#ECFDF5` (`successSoft`).
- **Diagnostics & AI Provenance (Royal Violet):** `#7C3AED` (`purple`), `#F5F3FF` (`purpleSoft`).
- **Safety Gate / `AMBER_REVIEW` (Warm Amber):** `#D97706` (`amber`), `#FFFBEB` (`amberSoft`), `#F59E0B` (`amberBorder`).
- **Soft Borders & Elevation:** Replace harsh `#64748B` borders with subtle `#E2E8F0` hairlines (`1px`) + soft ambient `BoxShadow(color: Color(0x0D0F172A), blurRadius: 18, offset: Offset(0, 6))` on cards. (In `highContrast: true`, automatically restore `#0F172A` `2px` borders and zero-ambiguity AAA contrast.)

### 1.2 New Reusable Modern Primitives (`shared_widgets.dart`)
Build clean, reusable widgets:
1. `BentoServiceTile`: Swiggy-style rounded (`22dp`) gradient/pastel card with subtle icon badge, bold title, concise 1-line subtitle, optional live badge (e.g., `"10 min"`, `"24x7"`, `"3 nearby"`), and gentle `InkWell` ripple.
2. `FloatingPillSearchBar`: Swiggy-inspired rounded (`999dp`) search & voice-mic trigger bar (`"Search doctors, medicines, labs, symptoms..."`).
3. `StickyBottomCartBar`: Floating emerald/teal checkout bar (shows item count, `₹` total in integer paise formatting, and live `MM:SS` 10-min quote lock countdown when active).
4. `ModernBottomSheetHandle` & `SectionHeaderRow` (title + `"See all >"` action).
5. `LivePulseDot`: Subtle animated radar dot for active SOS / Ambulance / Live Bed feeds (respects `MediaQuery.disableAnimations`).
6. Keep `EmergencyStrip112`, `OfflineStatusBanner`, `StatusPill`, `SectionCard`, and `StateBoundary` backward-compatible so existing keys and accessibility semantics remain intact.

---

## Phase 2 — Real GPS Location Service & Interactive `AarogyaMapView`

**Goal:** Eliminate hardcoded coordinates and the static map placeholder. Bring Rapido/Uber-grade live maps and nearby discovery to Flutter.

### 2.1 `LocationService` (`lib/data/services/location_service.dart`)
- Uses `geolocator` + `geocoding` wrapped in safe try/catch for all platforms (macOS, Web, iOS, Android).
- Exposes `LocationState` (`lat`, `lon`, `accuracyM`, `addressLabel`, `status`: `gpsLive` | `permissionDenied` | `manualLandmark`).
- Default fallback when GPS is unavailable/denied: `"Hyderabad Corridor (Simulated / Manual)"` (`17.4156, 78.4483`) with a clear 1-tap **"Use Landmark Instead"** toggle—never blocking SOS (`INV-02`).
- Integrates into `AppController` so the user's current neighborhood (`"Panjagutta, Hyderabad ▾"`) is shared across Home, SOS, Pharmacy, Labs, and Field Partner.

### 2.2 `AarogyaMapView` (`lib/ui/core/widgets/aarogya_map_view.dart`)
- Built with `flutter_map` + `latlong2` using clean CartoDB Voyager / OpenStreetMap tiles (`https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png` with OSM fallback).
- Supports:
  - **User Pickup Pin** with pulsing teal/crimson radar ring.
  - **Typed Facility Pins** (Hospital ER in Indigo, Pharmacy in Emerald, Diagnostic Lab in Violet, Ambulance in Crimson, Blood Bank in Rose) with tap-to-select callback showing a clean bottom card.
  - **Route Polyline** (dashed/solid) between user pickup and selected Hospital/Ambulance.
  - **Floating Map Controls:** Recenter GPS button, Map-Outage / Desk-Mode toggle button.
  - **Strict `INV-01` & `T4B-20` Compliance:** Never renders private clinician GPS; if `_mapFailed` or GPS denied in Desk Mode, smoothly swaps to the accessible **Zero-Map Corridor List** without breaking layout or keyboard navigation.

---

## Phase 3 — Decluttered App Shell & Swiggy-Style Consumer Super-App Home

**Goal:** Transform the landing experience into an inviting, colorful, effortless consumer healthcare super-app.

### 3.1 Streamlined `AppShellScaffold` (`lib/ui/core/widgets/app_shell_scaffold.dart`)
- Retain the mandatory `EmergencyStrip112` (compact `48dp` slim red bar at top) + `OfflineStatusBanner` when offline.
- Replace the cluttered top bar with a **clean, modern Swiggy-style header**:
  - **Left:** Location selector pill (`📍 Panjagutta, Hyderabad ▾`) — tapping opens a sleek location/landmark picker sheet.
  - **Right:** Active Family Member avatar chip (`Ravi ▾` — opens `INV-08` Member Switcher sheet), Role/Workspace Switcher icon (opens clean **Workspace & Role Drawer/Sheet** for B2B roles), and Preferences/Settings icon (`Senior Mode`, `High Contrast`, `9-Locale`, `Backend URLs`).
- Bottom `NavigationBar` (mobile `<720dp`) / `NavigationRail` (`>=720dp`): Clean 5-tab structure with modern icons & active pill indicator:
  1. `Home`
  2. `SOS & Map`
  3. `Health` (Twin, Pillbox, Pharmacy, Labs, Voice)
  4. `Care Ops` (Clinician, Hospital, Pharmacy Ops, Diagnostics, Payer — role-scoped)
  5. `Field & Gov` (Driver/EMT/RN/Attendant & Governance)

### 3.2 Swiggy-Inspired `HomeScreen` (`lib/ui/features/home/home_screen.dart`)
**Remove the 10 developer cards from the Home feed.** Replace with:
1. **Personalized Greeting + Floating Search Bar** (`"Hi Ravi, how can we help today?"` + `FloatingPillSearchBar` with voice mic shortcut to `/health?tab=voice`).
2. **Hero SOS & Quick Dispatch Banner** (Vibrant coral-to-crimson gradient card):
   - 1-Tap **"SOS Emergency & Ambulance"** (zero login) + **"Emergency QR Card"** button.
3. **Vibrant Bento Grid ("Healthcare Services")** — 2-column colorful pastel/gradient tiles:
   - **Instant Specialist** (Cobalt): `"Nearby ER & doctors · Zero-ad ranking"` -> `/sos`
   - **10-Min Pharmacy** (Emerald): `"Rx-to-cart · Locked quotes"` -> `/health?tab=store`
   - **Lab & Diagnostics** (Violet): `"NABL-verified home pickup"` -> `/health?tab=store`
   - **Home Nurse & Care** (Teal): `"Verified RN / Attendant shifts"` -> `/health?tab=store`
   - **Blood SOS Ring** (Rose): `"Live donor & blood bank ring"` -> `/ops?tab=hospital`
   - **Health Twin & Pillbox** (Amber-Teal): `"MedGemma OCR & offline doses"` -> `/health?tab=twin`
4. **Today's Pillbox Strip** (Horizontal scrollable dose cards for active member: `"Metformin 500mg · 8:00 PM"` with 1-tap **"Mark Taken"** wired to `OfflineStore` + `/v2/pillbox`).
5. **Nearby Care Around You (Live Map Preview + Horizontal Cards)**:
   - Compact interactive `AarogyaMapView` preview (`160dp` tall, tap to expand) + horizontal cards for nearby Hospital ERs, Pharmacies, and Labs from live backend/corridor data showing distance & ETA.
6. **Clean "Switch Professional Workspace" Footer Card**:
   - Single sleek card at the bottom: `"Doctor, Hospital, Pharmacist, Lab, Field Partner or Governance?"` -> opens Role Login / Workspace Switcher (`/login` or bottom sheet) so all 10 workspaces remain 1-tap reachable without cluttering the consumer home!

---

## Phase 4 — Rapido / Uber-Style Emergency SOS, Live Map & Nearby Tracking

**Goal:** Rebuild `apps/mobile_flutter/lib/ui/features/emergency_sos/sos_screen.dart` as a true map-first emergency experience.

1. **Map-First Split Layout (Rapido / Uber Pattern):**
   - Top 45–50% of screen: Live `AarogyaMapView` showing user pickup pin, nearby Hospital ER pins, and (when dispatched) live Ambulance route polyline + pulsing status.
   - Bottom Interactive Sheet / Scrollable Panel with 4 clean pill tabs (`SOS Intake`, `Specialists`, `Live Tracker`, `Emergency QR`):
2. **SOS Intake (`P-SOS-01`):**
   - Auto-populated GPS status pill (`GPS Live` / `Desk Landmark Mode` toggle) + editable Landmark & Callback Phone.
   - Colorful, large-tap **Emergency Symptom Chips** (`Chest Pain`, `Head Trauma`, `Possible Stroke`, `Severe Burn`, `Child Seizure`, `Obstetric`) + voice/text symptom box.
   - Prominent dual CTA: **"Request Ambulance Now (No Login)"** (`POST /v2/sos` + `POST /v2/sos/cases/{id}/ambulance`) and **"Find Nearby Specialists"** (`POST /v2/sos/doctors/search`).
   - Keep `"Verify INV-01 Reject (400)"` tucked neatly in an expandable *"Safety & Compliance Checks"* chip so it remains testable without cluttering the emergency UI.
3. **Specialists View:**
   - Displays `INV-01` Zero-Commercial guarantee banner cleanly.
   - Maps hospital-site pins on `AarogyaMapView` + ranked specialist cards below showing **Match Tier**, **Route ETA badge** (`"6 min · LIVE"`), **On-Duty status pill**, and 1-tap **"Alert Specialist"** (`POST /v2/sos/cases/{id}/doctor-alert`).
   - Full `T4B-20` Map-Outage toggle smoothly switches to accessible zero-map list mode.
4. **Uber-Style Live Case Tracker:**
   - Visual **3-step progress timeline** (`SOS Opened` → `Doctor Ringing (15s→20s→60s SLA)` → `Ambulance En Route`).
   - Live WebSocket (`ReconnectingWsSubscription`) updates, 1-tap **"Share Health Twin with Lead"** (`GRANT`) and **"Revoke Immediately"** (`REVOKE` + `REVOKE_CLEAR` keeping ambulance alive).
5. **Public Rotating Emergency QR Card:**
   - Styled like a crisp physical medical ID wallet card (Blood Group badge, Severe Allergies, High-Alert Meds, ICE Contacts, AES-256-GCM offline seal status).

---

## Phase 5 — Consumer Health Hub (Twin, Pillbox, Swiggy Pharmacy Cart, Labs, Voice)

**Goal:** Upgrade `apps/mobile_flutter/lib/ui/features/consumer_health/*` so every consumer workflow is colorful, intuitive, and 100% wired to `core-api :4000`.

1. **Health Hub Shell (`health_hub_screen.dart`):**
   - Replace raw tab bar with a clean, scrollable **colorful pill segment bar**: `Health Twin`, `Pillbox`, `Pharmacy & Labs`, `Family & Consent`, `Voice & Telemed`.
2. **Family Health Twin (`twin_section.dart`):**
   - Document upload + visual **`AMBER_REVIEW` Safety Gate card** (amber highlight, confidence score badge, NFI-2026 salt mapping status, clinician/user verify action).
   - **3-Mode Provenance Badges** (`DOCUMENT_BOX`, `SIGNED_RESOURCE`, `STRUCTURED_FIELD`) rendered as interactive expandable chips + amended version history timeline.
3. **Offline Pillbox (`pillbox_section.dart`):**
   - Morning / Afternoon / Evening / Night timeline cards with color-coded dose pills, 1-tap **"Take Dose"** (AES-256-GCM `OfflineStore` + idempotent sync), snooze cap indicator, and PRN `COUNT_REQUIRED` badge.
4. **Swiggy Instamart-Style Store (`marketplace_section.dart`):**
   - **Nearby Pharmacies & NABL Labs** selector with distance/ETA badges.
   - Clean medicine / lab test cards with MRP vs. Sale Price (`₹` formatted from integer paise), Rx-bound badge, and `+ Add` stepper.
   - **Sticky Bottom Cart Bar** showing `10:00` countdown timer when `checkout_quote_locks` is created, plus offline-mode checkout lock banner (`"Offline: Checkout paused for safety"`).
   - Home Care (RN / Attendant) shift booking cards with `20:00–08:00` IST day/night split preview.
5. **Family MPI, Consent & 9-Lang Voice (`family_consent_section.dart`, `telemed_voice_section.dart`):**
   - 6-member family roster cards, DigiLocker guardian proof badge for minors, live consent grant/revoke switches (`INV-08`).
   - Interactive **9-Language Voice Concierge** wave/mic UI + LiveKit telemed session card with explicit confirmation modal.

---

## Phase 6 — Role-Scoped B2B Ops, Field Partner & Governance Hubs + Full Wiring Audit

**Goal:** Give all B2B, Field, and Governance roles clean, clutter-free dashboards in `ops_hub_screen.dart` and `field_gov_hub_screen.dart`, and verify every endpoint connection.

1. **Ops Hub (`ops_hub_screen.dart` & `ops/*.dart`):**
   - **Clinician (`clinician_section.dart`):** Live Loop 4B incoming SOS alert card (CAS Accept `200`/`409` conflict handling, Decline), split consent view, ICU transport upgrade (`revision + 1`), and `ML-DSA-65` signed e-Rx builder.
   - **Hospital ER (`hospital_section.dart`):** Atomic Bed Board (ICU / HDU / General / Ventilator counters with live tap +/-), ADT failover quarantine toggle, Owned/Partner fleet dispatch takeover, Blood SOS donor ring tracker, and Pre-Audit bill resolution.
   - **Pharmacy Ops (`pharmacy_ops_section.dart`):** Inventory lot cards (batch, expiry, `0 <= reserved <= on_hand` bar, POS shortfall quarantine alert), CSV bulk import trigger, and `rx.superseded.v1` `+5 min` urgency escalation banner.
   - **Diagnostics & Payer (`diagnostics_payer_section.dart`):** NABL scope & scanner online/offline toggles, LOINC/UCUM result publisher, and Payer `CLAIM_REVIEW` live-grant gated claim audit view.
2. **Field Partner & Governance (`field_gov_hub_screen.dart` & `field_gov/*.dart`):**
   - **Field Partner (`field_partner_section.dart`):** Integrated `AarogyaMapView` route card for Driver (strictly enforcing route-only `403` isolation on clinical data), Paramedic emergency card view, RN IV OTP verification, and Attendant ADL checklist.
   - **Governance (`governance_section.dart`):** Live **Dual Breach Clocks** (`6h` CERT-In & `72h` DPBI countdown badges), `180d` India WORM ICT log status, Provider KYC queue, and 2-person DPDP §14 nominee approval workflow.
3. **Full Backend Wiring Audit:**
   - Verify every API call in `apps/mobile_flutter/lib` uses `ApiClient` (`core-api :4000` / `emergency-engine :4100`), sends `Idempotency-Key` on mutations, passes `X-Case-Receipt` / `Authorization` / `If-Match` where required, and handles `ApiException` cleanly with user-friendly retryable error cards (no raw stack traces in UI).
   - Ensure `AarogyaRouter` preserves all existing routes (`/`, `/login`, `/sos`, `/sos/card/:token`, `/health`, `/ops`, `/hospital`, `/pharmacy-ops`, `/diagnostics-ops`, `/payer`, `/field-gov`, `/governance`) so deep links never break.

---

## Phase 7 — Verification, Tests, Accessibility & `INV-09` Static Audit

Run all verification commands inside `apps/mobile_flutter` (and repo root if any shared file changed). Fix any issues up to 3 cycles:

1. **Localization & Codegen:**
   ```bash
   cd apps/mobile_flutter && flutter gen-l10n
   ```
2. **Static Analysis (Zero errors, zero warnings):**
   ```bash
   cd apps/mobile_flutter && flutter analyze
   ```
3. **Widget & Crypto Unit Tests (`test/widget_test.dart`, `test/offline_crypto_test.dart`):**
   - Update/expand `test/widget_test.dart` to verify:
     - New Swiggy-style `HomeScreen` renders Bento tiles, Pillbox strip, and Nearby Care without developer `INV-*` clutter.
     - `SosScreen` renders `AarogyaMapView` AND smoothly switches to zero-map Desk Fallback when GPS/map fails (`T4B-20`).
     - `AppController.switchMember` increments `memberCacheEpoch` and clears member state (`INV-08`).
     - `Senior Mode` (`18pt+` / `54dp+`) and `High Contrast` themes build cleanly without overflow.
   - Run:
     ```bash
     cd apps/mobile_flutter && flutter test
     ```
4. **Build Smoke Verification:**
   ```bash
   cd apps/mobile_flutter && flutter build web --no-tree-shake-icons
   ```
   *(Or `flutter build macos --debug` / `apk --debug` depending on available local SDK targets.)*
5. **`INV-09` Static PII/PCI Log Audit across `apps/mobile_flutter/lib`:**
   - Grep `apps/mobile_flutter/lib` for any `print(`, `debugPrint(`, or logging of `lat`, `lon`, `phone`, `pan`, `cvv`, `token`, or clinical free-text — must return **0 violations**.
6. **Final Report:**
   - Summarize all redesigned screens, new Map & Location services, backend endpoints wired, and exact passing output of `flutter analyze`, `flutter test`, and build verification.
