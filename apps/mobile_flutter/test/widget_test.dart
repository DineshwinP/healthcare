import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:aarogyatwin_mobile/data/services/api_client.dart';
import 'package:aarogyatwin_mobile/data/services/location_service.dart';
import 'package:aarogyatwin_mobile/domain/models/pilot_constants.dart';
import 'package:aarogyatwin_mobile/main.dart';
import 'package:aarogyatwin_mobile/ui/core/state/app_controller.dart';
import 'package:aarogyatwin_mobile/ui/core/widgets/aarogya_map_view.dart';

MockClient _createUiTestClient() {
  return MockClient((http.Request req) async {
    final path = req.url.path;
    if (path == '/v2/sos/doctors/search') {
      final body = jsonDecode(req.body) as Map<String, dynamic>;
      if (body.containsKey('ad_boost')) {
        return http.Response(
          jsonEncode(<String, dynamic>{
            'code': 'UNKNOWN_FIELDS',
            'retryable': false,
            'correlation_id': 'corr-inv01',
            'message': 'Unknown or commercial parameters rejected (INV-01)',
          }),
          400,
        );
      }
      return http.Response(
        jsonEncode(<String, dynamic>{
          'mode': body.containsKey('origin') ? 'SPECIALIST' : 'DESK',
          'distance_known': body.containsKey('origin'),
          'eta_status': body.containsKey('origin') ? 'LIVE' : 'UNAVAILABLE',
          'requires_human_review': false,
          'can_request_ambulance': true,
          'direct_emergency_numbers': <String>['112', '108'],
          'cards': <Map<String, dynamic>>[
            <String, dynamic>{
              'roster_id': PilotIds.roster1,
              'roster_version': 1,
              'practitioner_role_id': PilotIds.practRole1,
              'specialty_code': 'CARDIOLOGIST',
              'facility_id': PilotIds.facHospital1,
              'facility_name': 'Aarogya Apex Trauma & Heart Institute',
              'match_tier': 1,
              'route_eta_s': 420,
              'eta_status': 'LIVE',
              'distance_m': 2400,
              'verified_until': '2026-12-31T00:00:00Z',
              'available_slots': 2,
            },
          ],
        }),
        200,
      );
    }

    if (path == '/v2/pharmacy/search') {
      return http.Response(jsonEncode(<String, dynamic>{'items': <Object>[]}), 200);
    }

    if (path == '/v2/auth/otp/request') {
      return http.Response(jsonEncode(<String, dynamic>{'challenge_id': 'c-1', 'dev_otp': '123456'}), 201);
    }

    if (path == '/v2/auth/otp/verify') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'access_token': 'test-jwt-token',
          'expires_in_s': 900,
          'mfa_required': false,
          'user': <String, dynamic>{
            'id': PilotIds.userPatient,
            'role': 'PATIENT',
            'sub_role': 'NONE',
            'org_id': null,
          },
        }),
        200,
      );
    }

    if (path == '/v2/twin/salts') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'salts': <Map<String, dynamic>>[
            <String, dynamic>{'salt_code': 'NFI-TELM-H', 'generic_name': 'Telmisartan 40mg + HCTZ 12.5mg', 'therapeutic_class': 'ANTIHYPERTENSIVE'},
            <String, dynamic>{'salt_code': 'NFI-PANT-40', 'generic_name': 'Pantoprazole 40mg', 'therapeutic_class': 'PPI'},
          ],
        }),
        200,
      );
    }

    if (path == '/v2/twin/facts') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'facts': <Map<String, dynamic>>[
            <String, dynamic>{
              'id': 'fact-amber-1',
              'fact_type': 'MEDICATION',
              'evidence_kind': 'DOCUMENT_BOX',
              'document_id': 'doc-rx-1',
              'page_num': 1,
              'bbox_normalized': <String, dynamic>{'x': 0.1, 'y': 0.2, 'w': 0.7, 'h': 0.1},
              'verbatim_text': 'Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30d',
              'normalized_code': 'NFI-TELM-H',
              'normalized_value': '1 TAB',
              'ucum_unit': 'TAB',
              'confidence': '0.810',
              'null_reason': 'LOW_CONFIDENCE',
              'review_status': 'AMBER_REVIEW',
              'metadata_jsonb': <String, dynamic>{
                'brandName': 'Telma-H',
                'strength': '40/12.5mg',
                'frequency': '1-0-0',
                'mealTiming': 'BEFORE_MEAL',
                'durationDays': 30,
              },
              'created_at': '2026-12-10T10:00:00Z',
            },
          ],
        }),
        200,
      );
    }

    if (path.startsWith('/v2/twin/facts/') && req.method == 'PATCH') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'fact_id': 'fact-amber-1',
          'review_status': 'VERIFIED',
          'medication_order_id': 'ord-telma-1',
          'occurrences_created': 2,
          'opening_units_recorded': 30,
        }),
        200,
      );
    }

    if (path == '/v2/twin/documents' && req.method == 'GET') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'documents': <Map<String, dynamic>>[
            <String, dynamic>{
              'id': 'doc-labs-1',
              'title': '12-Month Metabolic Panel',
              'document_date': '2026-12-01',
              'source_kind': 'LAB_REPORT',
              'mime_type': 'application/pdf',
              'share_with_brief': true,
              'model_version': 'medgemma-2-4b-v1',
              'inference_backend': 'ollama',
              'content_sha256': 'abcd1234',
              'created_at': '2026-12-01T10:00:00Z',
            },
          ],
        }),
        200,
      );
    }

    if (path == '/v2/twin/patient-brief') {
      final loc = req.url.queryParameters['locale'] ?? 'en';
      return http.Response.bytes(
        utf8.encode(
          jsonEncode(<String, dynamic>{
            'member': <String, dynamic>{'fullName': 'Arjun Sharma'},
            'locale': loc,
            'pillbox_today': <String, dynamic>{'taken': 1, 'total': 3, 'pendingBrands': <String>['Apixaban']},
            'amber_count': 1,
            'brief': <String, dynamic>{
              'modelVersion': 'medgemma-2-e4b-clinical-engine',
              'inferenceBackend': 'ollama',
              'locale': loc,
              'plainSummary': loc == 'te'
                  ? 'మీ రోజువారీ ఆరోగ్య సారాంశం: 1/3 మోతాదులు తీసుకున్నారు.'
                  : 'Daily Care Brief: 1/3 doses taken today. HbA1c crossed 6.5% threshold.',
              'medicationInstructions': <Object>[],
              'driftPrompts': <String>['My HbA1c changed from 5.9% to 6.6% - review timing?'],
              'caregiverNotice': 'Safety check: Duplicate Pantoprazole detected.',
            },
            'biomarker_deltas': <Map<String, dynamic>>[
              <String, dynamic>{
                'code': '4548-4',
                'label': 'HbA1c (Glycated Hemoglobin)',
                'unit': '%',
                'latestValue': '6.6',
                'previousValue': '5.9',
                'deltaLabel': '5.9% -> 6.6% (+0.7%)',
                'thresholdValue': 6.5,
                'thresholdLabel': '6.5% Threshold',
                'isDrifting': true,
                'docId': 'doc-labs-1',
                'series': <Map<String, dynamic>>[
                  <String, dynamic>{'label': 'Dec 25', 'value': 5.9, 'recordedAt': '2025-12-15'},
                  <String, dynamic>{'label': 'Dec 26', 'value': 6.6, 'recordedAt': '2026-12-01'},
                ],
              },
            ],
            'duplicate_salt_alerts': <Map<String, dynamic>>[
              <String, dynamic>{
                'nfiSaltCode': 'NFI-PANT-40',
                'genericName': 'Pantoprazole 40mg',
                'items': <Map<String, dynamic>>[
                  <String, dynamic>{'brand': 'Pantocid DSR', 'prescriber': 'Dr. Rao'},
                  <String, dynamic>{'brand': 'Pan-40', 'prescriber': 'Dr. Mehta'},
                ],
              },
            ],
            'refill_summaries': <Object>[],
          }),
        ),
        200,
        headers: const <String, String>{'content-type': 'application/json; charset=utf-8'},
      );
    }

    if (path == '/v2/refills/member-summary') {
      return http.Response(
        jsonEncode(<String, dynamic>{
          'member_id': PilotIds.memberSelf,
          'medications': <Map<String, dynamic>>[
            <String, dynamic>{
              'medication_order_id': 'ord-apix-1',
              'brand_name': 'Apixaban',
              'nfi_salt_code': 'NFI-APIX-5',
              'strength': '5mg',
              'forecast': <String, dynamic>{'optimisticUnits': 11, 'optimisticDaysRemaining': 5, 'status': 'OK'},
            },
          ],
        }),
        200,
      );
    }

    if (path == '/v2/twin/flags') {
      return http.Response(
        jsonEncode(<String, dynamic>{'flags': <Object>[], 'flag_id': 'flag-1'}),
        req.method == 'POST' ? 201 : 200,
      );
    }

    if (path == '/v2/consent/grants') {
      return http.Response(jsonEncode(<String, dynamic>{'grants': <Object>[]}), 200);
    }

    return http.Response(jsonEncode(<String, dynamic>{'status': 'ok'}), 200);
  });
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets(
      'Swiggy-style Home, >=48dp 112/108 strip, Map-First SOS, Desk Fallback (T4B-20) & 200% scaling',
      (WidgetTester tester) async {
    final semantics = tester.ensureSemantics();
    try {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final controller = AppController(
        apiClient: ApiClient(clientFactory: _createUiTestClient),
        locationService: LocationService(
          detectorOverride: () async => const LocationState(
            lat: 17.4256,
            lon: 78.4508,
            accuracyM: 12,
            addressLabel: 'Panjagutta, Hyderabad',
            status: LocationStatus.gpsLive,
          ),
        ),
      );
      await controller.initialize();
      await controller.refreshGpsLocation();

      await tester.pumpWidget(AarogyaTwinApp(controller: controller));
      await tester.pumpAndSettle();

      // Persistent >=48dp 112 & 108 Emergency Strip + Skip-to-content visible unauthenticated
      final dial112 = find.byKey(const Key('dial_112_btn'));
      final dial108 = find.byKey(const Key('dial_108_btn'));
      expect(dial112, findsOneWidget);
      expect(dial108, findsOneWidget);
      expect(find.byKey(const Key('skip_to_content_btn')), findsOneWidget);
      expect(tester.getSize(dial112).height, greaterThanOrEqualTo(48));
      expect(tester.getSize(dial108).height, greaterThanOrEqualTo(48));

      // HomeScreen shows Swiggy-style Bento Grid, Pillbox strip, Nearby Map — zero raw INV-* codes
      expect(find.byKey(const Key('home_search_bar')), findsOneWidget);
      expect(find.byKey(const Key('home_hero_sos_card')), findsOneWidget);
      expect(find.textContaining('INV-'), findsNothing);
      expect(find.textContaining('AC-'), findsNothing);
      expect(find.textContaining('T4B-'), findsNothing);

      final homeScrollable = find
          .descendant(
            of: find.byKey(const Key('home_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;
      await tester.scrollUntilVisible(
        find.byKey(const Key('bento_tile_twin')),
        250,
        scrollable: homeScrollable,
      );
      expect(find.byKey(const Key('bento_tile_specialist')), findsOneWidget);
      expect(find.byKey(const Key('bento_tile_pharmacy')), findsOneWidget);
      expect(find.byKey(const Key('bento_tile_twin')), findsOneWidget);

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));

      await tester.scrollUntilVisible(
        find.byKey(const Key('home_workspace_switcher_btn')),
        250,
        scrollable: homeScrollable,
      );
      expect(find.byKey(const Key('home_nearby_map')), findsOneWidget);
      expect(find.byKey(const Key('home_workspace_switcher_btn')), findsOneWidget);

      // Open Zero-Login Emergency SOS & Map via bottom navigation
      await tester.tap(find.text('SOS & Map').last);
      await tester.pumpAndSettle();

      expect(find.byType(AarogyaMapView), findsWidgets);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));

      final sosScrollable = find
          .descendant(
            of: find.byKey(const Key('sos_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;
      final sosFindBtn = find.byKey(const Key('sos_find_specialists_btn'));
      await tester.scrollUntilVisible(
        sosFindBtn,
        250,
        scrollable: sosScrollable,
      );
      await tester.ensureVisible(sosFindBtn);
      await tester.pumpAndSettle();
      await tester.tap(sosFindBtn);
      await tester.pumpAndSettle();
      expect(find.textContaining('CARDIOLOGIST'), findsOneWidget);

      // Simulate map outage -> accessible Zero-Map Desk Corridor fallback activates seamlessly (T4B-20)
      final mapFallbackBtn = find.byKey(const Key('sos_toggle_map_fallback_btn'));
      await tester.scrollUntilVisible(
        mapFallbackBtn,
        -200,
        scrollable: sosScrollable,
      );
      await tester.ensureVisible(mapFallbackBtn);
      await tester.pumpAndSettle();
      await tester.tap(mapFallbackBtn);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.byKey(const Key('sos_corridor_map')),
        -250,
        scrollable: sosScrollable,
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Accessible Desk Corridor Mode'), findsOneWidget);
      expect(find.textContaining('CARDIOLOGIST · Tier 1'), findsOneWidget);
      await tester.scrollUntilVisible(
        find.textContaining('CARDIOLOGIST · Aarogya Apex'),
        250,
        scrollable: sosScrollable,
      );
      expect(find.textContaining('CARDIOLOGIST · Aarogya Apex'), findsOneWidget);

      // Verify 200% text scaling + Telugu locale + Senior Mode + High Contrast causes zero layout exceptions
      tester.platformDispatcher.textScaleFactorTestValue = 2.0;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
      await controller.setLocaleCode('te');
      await controller.setSeniorMode(true);
      await controller.setHighContrast(true);
      await tester.pumpWidget(AarogyaTwinApp(controller: controller));
      await tester.pumpAndSettle();
      expect(tester.takeException(), isNull);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('Offline Pillbox & Offline Commerce Lock + Member Switch Cache Clear (INV-08)',
      (WidgetTester tester) async {
    final semantics = tester.ensureSemantics();
    try {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final controller = AppController(
        apiClient: ApiClient(clientFactory: _createUiTestClient),
      );
      await controller.initialize();

      await tester.pumpWidget(AarogyaTwinApp(controller: controller));
      await tester.pumpAndSettle();

      // Verify member switch bumps memberCacheEpoch and clears active clinical state (INV-08)
      final epochBefore = controller.memberCacheEpoch;
      controller.switchMember(PilotIds.memberMother);
      await tester.pumpAndSettle();
      expect(controller.memberCacheEpoch, epochBefore + 1);

      // Go to Health -> Pillbox, save offline, enable Offline Preview -> verify checkout lock
      await tester.tap(find.text('Health').last);
      await tester.pumpAndSettle();

      await tester.tap(find.text('Pillbox'));
      await tester.pumpAndSettle();

      final healthScrollable = find
          .descendant(
            of: find.byKey(const Key('health_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;
      final saveOfflineBtn = find.byKey(const Key('pillbox_save_offline_btn'));
      await tester.scrollUntilVisible(
        saveOfflineBtn,
        200,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(saveOfflineBtn);
      await tester.pumpAndSettle();
      await tester.tap(saveOfflineBtn);
      await tester.pumpAndSettle();

      await controller.setOfflinePreview(true);
      await tester.pumpAndSettle();
      expect(find.textContaining('Offline — Last synced'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.text('Pharmacy & Labs'),
        -250,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(find.text('Pharmacy & Labs'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Pharmacy & Labs'));
      await tester.pumpAndSettle();
      expect(find.textContaining('OFFLINE COMMERCE BLOCKED'), findsOneWidget);

      // Navigate Care Ops & Field & Gov tabs cleanly
      await tester.tap(find.text('Care Ops').last);
      await tester.pumpAndSettle();
      final opsScrollable = find
          .descendant(
            of: find.byKey(const Key('ops_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;
      final loop4bHeading = find.byKey(const Key('clinician_loop4b_heading'));
      await tester.scrollUntilVisible(
        loop4bHeading,
        200,
        scrollable: opsScrollable,
      );
      expect(loop4bHeading, findsOneWidget);

      await tester.tap(find.text('Field & Gov').last);
      await tester.pumpAndSettle();
      expect(find.textContaining('Field Partner'), findsWidgets);
      expect(tester.takeException(), isNull);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets('Tablet viewport renders scrollable NavigationRail & contrast/target checks at 200% scale',
      (WidgetTester tester) async {
    final semantics = tester.ensureSemantics();
    try {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      tester.view.physicalSize = const Size(760, 1024);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);
      tester.platformDispatcher.textScaleFactorTestValue = 2.0;
      addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);

      final controller = AppController(
        apiClient: ApiClient(clientFactory: _createUiTestClient),
      );
      await controller.initialize();
      await controller.setHighContrast(true);

      await tester.pumpWidget(AarogyaTwinApp(controller: controller));
      await tester.pumpAndSettle();

      expect(find.byType(NavigationRail), findsOneWidget);
      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));
      await expectLater(tester, meetsGuideline(textContrastGuideline));
      expect(tester.takeException(), isNull);
    } finally {
      semantics.dispose();
    }
  });

  testWidgets(
      'MedGemma 2 Twin BBox Verification, Sparkline Radar, Multilingual Brief, Security Modal & Duplicate Salt Flag',
      (WidgetTester tester) async {
    final semantics = tester.ensureSemantics();
    try {
      SharedPreferences.setMockInitialValues(<String, Object>{});
      tester.view.physicalSize = const Size(412, 915);
      tester.view.devicePixelRatio = 1.0;
      addTearDown(tester.view.resetPhysicalSize);
      addTearDown(tester.view.resetDevicePixelRatio);

      final controller = AppController(
        apiClient: ApiClient(clientFactory: _createUiTestClient),
      );
      await controller.initialize();
      await controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000001');

      await tester.pumpWidget(AarogyaTwinApp(controller: controller));
      await tester.pumpAndSettle();

      // Open Security & FHIR Profile modal cleanly from top header
      await tester.tap(find.byKey(const Key('shell_security_btn')));
      await tester.pumpAndSettle();
      expect(find.textContaining('ML-KEM-768'), findsOneWidget);
      expect(find.textContaining('SLH-DSA-SHA2-128f'), findsOneWidget);
      await tester.tap(find.text('Close'));
      await tester.pumpAndSettle();

      // Go to Health -> Twin tab and verify MedGemma 2 AMBER_REVIEW, Brief, and HbA1c Sparkline
      await tester.tap(find.text('Health').last);
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('twin_add_record_btn')), findsOneWidget);
      expect(find.textContaining('AMBER REVIEW'), findsOneWidget);
      expect(find.textContaining('Telma-H'), findsWidgets);

      final healthScrollable = find
          .descendant(
            of: find.byKey(const Key('health_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;

      await tester.scrollUntilVisible(
        find.textContaining('MedGemma 2 Daily Care Brief'),
        200,
        scrollable: healthScrollable,
      );
      expect(find.textContaining('1/3 doses taken today'), findsOneWidget);

      await tester.scrollUntilVisible(
        find.textContaining('HbA1c (Glycated Hemoglobin)'),
        200,
        scrollable: healthScrollable,
      );
      expect(find.textContaining('5.9% -> 6.6%'), findsOneWidget);

      // Confirm Amber Rx and materialize Pillbox doses
      final confirmBtn = find.byKey(const Key('confirm_amber_fact_fact-amber-1'));
      await tester.scrollUntilVisible(
        confirmBtn,
        -250,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(confirmBtn);
      await tester.pumpAndSettle();
      await tester.tap(confirmBtn);
      await tester.pumpAndSettle();
      expect(find.textContaining('Verified! Added 2 Pillbox dose slots'), findsWidgets);

      // Navigate to Family & Consent -> verify Duplicate Generic Salt Collision Guard & Refill Runway
      await tester.scrollUntilVisible(
        find.text('Family & Consent'),
        -250,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(find.text('Family & Consent'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Family & Consent'));
      await tester.pumpAndSettle();
      expect(find.textContaining('DUPLICATE GENERIC SALT'), findsOneWidget);
      expect(find.textContaining('Pantoprazole 40mg'), findsWidgets);
      expect(find.textContaining('Apixaban (5mg)'), findsOneWidget);

      // Tap Flag for Doctor Brief Review
      final flagBtn = find.byKey(const Key('flag_dup_salt_NFI-PANT-40'));
      await tester.scrollUntilVisible(
        flagBtn,
        250,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(flagBtn);
      await tester.pumpAndSettle();
      await tester.tap(flagBtn);
      await tester.pumpAndSettle();
      await tester.scrollUntilVisible(
        find.textContaining('Flagged duplicate Pantoprazole'),
        -250,
        scrollable: healthScrollable,
      );
      expect(find.textContaining('Flagged duplicate Pantoprazole'), findsOneWidget);

      expect(tester.takeException(), isNull);
    } finally {
      semantics.dispose();
    }
  });
}
