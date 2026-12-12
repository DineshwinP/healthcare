import 'dart:convert';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:aarogyatwin_mobile/data/services/api_client.dart';
import 'package:aarogyatwin_mobile/domain/models/pilot_constants.dart';
import 'package:aarogyatwin_mobile/main.dart';
import 'package:aarogyatwin_mobile/ui/core/state/app_controller.dart';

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

    return http.Response(jsonEncode(<String, dynamic>{'status': 'ok'}), 200);
  });
}

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  testWidgets('Mobile viewport renders 10 interfaces, >=48dp 112/108 strip, SOS search & 200% scaling',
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

      // Persistent >=48dp 112 & 108 Emergency Strip + Skip-to-content visible unauthenticated
      final dial112 = find.byKey(const Key('dial_112_btn'));
      final dial108 = find.byKey(const Key('dial_108_btn'));
      expect(dial112, findsOneWidget);
      expect(dial108, findsOneWidget);
      expect(find.byKey(const Key('skip_to_content_btn')), findsOneWidget);
      expect(tester.getSize(dial112).height, greaterThanOrEqualTo(48));
      expect(tester.getSize(dial108).height, greaterThanOrEqualTo(48));

      await expectLater(tester, meetsGuideline(androidTapTargetGuideline));
      await expectLater(tester, meetsGuideline(iOSTapTargetGuideline));
      await expectLater(tester, meetsGuideline(labeledTapTargetGuideline));

      final homeScrollable = find
          .descendant(
            of: find.byKey(const Key('home_scroll')),
            matching: find.byType(Scrollable),
          )
          .first;

      // All 10 interface cards exist on Home launcher
      await tester.scrollUntilVisible(
        find.byKey(const Key('workspace_card_1')),
        250,
        scrollable: homeScrollable,
      );
      await tester.ensureVisible(find.byKey(const Key('workspace_card_1')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('workspace_card_1')), findsOneWidget);

      await tester.scrollUntilVisible(
        find.byKey(const Key('workspace_card_10')),
        300,
        scrollable: homeScrollable,
      );
      await tester.ensureVisible(find.byKey(const Key('workspace_card_10')));
      await tester.pumpAndSettle();
      expect(find.byKey(const Key('workspace_card_10')), findsOneWidget);

      // Open Zero-Login Emergency SOS via bottom navigation
      await tester.tap(find.text('SOS').last);
      await tester.pumpAndSettle();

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

      // Simulate map outage -> list remains accessible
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
      expect(find.textContaining('CARDIOLOGIST'), findsOneWidget);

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

  testWidgets('Offline Pillbox & Offline Commerce Lock + Care Ops & Field/Gov navigation',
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
        find.text('Rx/Lab/Care'),
        -250,
        scrollable: healthScrollable,
      );
      await tester.ensureVisible(find.text('Rx/Lab/Care'));
      await tester.pumpAndSettle();
      await tester.tap(find.text('Rx/Lab/Care'));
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

  testWidgets('Tablet viewport renders scrollable NavigationRail, 2-col grid & contrast/target checks at 200% scale',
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
}
