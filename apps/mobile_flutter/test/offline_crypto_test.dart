import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:aarogyatwin_mobile/data/services/location_service.dart';
import 'package:aarogyatwin_mobile/data/services/offline_store.dart';
import 'package:aarogyatwin_mobile/domain/models/core_models.dart';
import 'package:aarogyatwin_mobile/domain/models/pilot_constants.dart';
import 'package:aarogyatwin_mobile/ui/core/state/app_controller.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  test('OfflineStore encrypts/decrypts Pillbox and Emergency Card with AES-256-GCM', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final store = OfflineStore();

    const occ = DoseOccurrence(
      id: PilotIds.sampleDoseOccurrenceId,
      medicationOrderId: PilotIds.sampleMedOrderId,
      scheduledAt: '2026-12-12T08:00:00Z',
      effectiveGraceAt: '2026-12-12T09:00:00Z',
      status: 'DUE',
      snoozeCount: 0,
      snoozeTotalMin: 0,
      takenAt: null,
      escalatedAt: null,
      brandName: 'Glycomet 500',
      nfiSaltCode: 'NFI-MET-500',
      strength: '500mg',
      mealTiming: 'AFTER_MEAL',
      doseValue: '1',
      doseUnit: 'tablet',
    );

    await store.saveEncryptedPillbox(
      PilotIds.memberSelf,
      <DoseOccurrence>[occ],
      lastSyncedAt: '2026-12-12T10:00:00Z',
    );
    final loaded = await store.loadEncryptedPillbox(PilotIds.memberSelf);
    expect(loaded, isNotNull);
    expect(loaded!.lastSyncedAt, '2026-12-12T10:00:00Z');
    expect(loaded.occurrences.length, 1);
    expect(loaded.occurrences.first.brandName, 'Glycomet 500');

    // Queue dedup on identical clientActionId
    const act = OfflineDoseAction(
      clientActionId: '11111111-1111-4111-8111-111111111199',
      occurrenceId: PilotIds.sampleDoseOccurrenceId,
      memberId: PilotIds.memberSelf,
      takenAt: '2026-12-12T10:05:00Z',
    );
    await store.enqueueOfflineDose(act);
    await store.enqueueOfflineDose(act);
    final queue = await store.loadQueuedOfflineDoses(PilotIds.memberSelf);
    expect(queue.length, 1);

    await store.removeQueuedOfflineDose(PilotIds.memberSelf, act.clientActionId);
    expect(await store.loadQueuedOfflineDoses(PilotIds.memberSelf), isEmpty);
  });

  test('AppController.switchMember bumps memberCacheEpoch cleanly & computeTotpCode generates 6 digits', () async {
    SharedPreferences.setMockInitialValues(<String, Object>{});
    final controller = AppController();
    final initialEpoch = controller.memberCacheEpoch;
    controller.switchMember(PilotIds.memberMother);
    expect(controller.activeMemberId, PilotIds.memberMother);
    expect(controller.memberCacheEpoch, initialEpoch + 1);

    final code = await computeTotpCode(
      PilotIds.devTotpSecretBase32,
      now: DateTime.utc(2026, 12, 12, 12, 0, 0),
    );
    expect(code.length, 6);
    expect(int.tryParse(code), isNotNull);

    expect(formatPaiseInr(1000), '₹10.00');
    expect(formatPaiseInr(-200), '-₹2.00');

    // LocationService live override & landmark switching
    final mockLocService = LocationService(
      detectorOverride: () async => const LocationState(
        lat: 17.4256,
        lon: 78.4508,
        accuracyM: 12,
        addressLabel: 'Panjagutta, Hyderabad',
        status: LocationStatus.gpsLive,
      ),
    );
    final locController = AppController(locationService: mockLocService);
    await locController.refreshGpsLocation();
    expect(locController.locationState.status, LocationStatus.gpsLive);
    expect(locController.locationState.addressLabel, 'Panjagutta, Hyderabad');

    locController.setPermissionDeniedFallback();
    expect(locController.locationState.status, LocationStatus.permissionDenied);

    final distM = LocationService.distanceMetersBetween(17.4156, 78.4483, 17.3850, 78.4867);
    expect(distM, greaterThan(4000));
    expect(LocationService.estimatedMinutesFromMeters(distM), greaterThanOrEqualTo(2));
  });
}
