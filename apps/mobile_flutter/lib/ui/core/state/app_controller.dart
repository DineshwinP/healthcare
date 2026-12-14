import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/location_service.dart';
import '../../../data/services/offline_store.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';

class AppController extends ChangeNotifier {
  AppController({
    ApiClient? apiClient,
    OfflineStore? offlineStore,
    LocationService? locationService,
  })  : apiClient = apiClient ?? ApiClient(),
        offlineStore = offlineStore ?? OfflineStore(),
        locationService = locationService ?? LocationService();

  final ApiClient apiClient;
  final OfflineStore offlineStore;
  final LocationService locationService;

  LocationState _locationState = LocationState.defaultFallback;
  LocationState get locationState => _locationState;

  AuthSession? _session;
  AuthSession? get session => _session;

  List<FamilyMember> _members = <FamilyMember>[
    const FamilyMember(
      id: PilotIds.memberSelf,
      familyId: PilotIds.family1,
      fullName: 'Ravi Kumar',
      dob: '1988-05-14',
      relationship: 'SELF',
      careTimezone: 'Asia/Kolkata',
      isMinor: false,
      trackingDisabled: false,
    ),
    const FamilyMember(
      id: PilotIds.memberMother,
      familyId: PilotIds.family1,
      fullName: 'Lakshmi Devi',
      dob: '1956-09-20',
      relationship: 'MOTHER',
      careTimezone: 'Asia/Kolkata',
      isMinor: false,
      trackingDisabled: false,
    ),
  ];
  List<FamilyMember> get members => List<FamilyMember>.unmodifiable(_members);

  String _activeMemberId = PilotIds.memberSelf;
  String get activeMemberId => _activeMemberId;

  FamilyMember get activeMember =>
      _members.firstWhere((m) => m.id == _activeMemberId, orElse: () => _members.first);

  String _localeCode = 'en';
  String get localeCode => _localeCode;
  Locale get locale => Locale(_localeCode);

  bool _seniorMode = false;
  bool get seniorMode => _seniorMode;

  bool _highContrast = false;
  bool get highContrast => _highContrast;

  bool _offlinePreview = false;
  bool get offlinePreview => _offlinePreview;
  bool get isOnline => !_offlinePreview;

  String? _lastSyncedAt;
  String? get lastSyncedAt => _lastSyncedAt;

  String _liveAnnouncement = '';
  String get liveAnnouncement => _liveAnnouncement;

  // Shared pilot SOS workflow IDs so user can follow Loop 4B smoothly across role workspaces
  String? activeSosCaseId;
  String? activeCaseReceipt;
  String? activeDispatchId;
  String? activeBloodCaseId;
  String? activeAttemptId;
  int activeAttemptVersion = 1;

  // Member-scoped UI cache counter incremented on every member switch or REVOKE_CLEAR
  int _memberCacheEpoch = 0;
  int get memberCacheEpoch => _memberCacheEpoch;

  bool _initialized = false;
  bool get initialized => _initialized;

  Future<void> initialize() async {
    if (_initialized) return;
    final prefs = await offlineStore.loadPreferences();
    if (prefs['localeCode'] is String && (prefs['localeCode'] as String).isNotEmpty) {
      _localeCode = prefs['localeCode'] as String;
    }
    _seniorMode = prefs['seniorMode'] == true;
    _highContrast = prefs['highContrast'] == true;
    _offlinePreview = prefs['offlinePreview'] == true;

    final savedCore = prefs['coreUrl']?.toString();
    final savedEmg = prefs['emergencyUrl']?.toString();
    if (savedCore != null && savedCore.isNotEmpty && savedEmg != null && savedEmg.isNotEmpty) {
      apiClient.configureUrls(coreUrl: savedCore, emergencyUrl: savedEmg);
    }

    _session = await offlineStore.loadSession();
    _initialized = true;
    notifyListeners();

    if (_session != null && _session!.accessToken.isNotEmpty && isOnline) {
      unawaited(refreshFamilyMembers());
    }
  }

  Future<void> refreshGpsLocation() async {
    final next = await locationService.detectCurrentLocation();
    _locationState = next;
    announce(
      next.status == LocationStatus.gpsLive
          ? 'Location updated to ${next.addressLabel}'
          : 'Using corridor landmark: ${next.addressLabel}',
    );
  }

  void selectManualLandmark({
    required String label,
    required double lat,
    required double lon,
  }) {
    _locationState = LocationState(
      lat: lat,
      lon: lon,
      accuracyM: 25,
      addressLabel: label,
      status: LocationStatus.manualLandmark,
    );
    announce('Selected pickup area $label');
  }

  void setPermissionDeniedFallback() {
    _locationState = _locationState.copyWith(
      addressLabel: 'Hyderabad Corridor (Desk Landmark)',
      status: LocationStatus.permissionDenied,
    );
    announce('GPS denied; Desk Landmark mode active');
  }

  void announce(String message) {
    _liveAnnouncement = message;
    notifyListeners();
  }

  Future<void> setLocaleCode(String nextCode) async {
    _localeCode = nextCode;
    await _persistPrefs();
    announce('Language switched to $nextCode');
  }

  Future<void> setSeniorMode(bool enabled) async {
    _seniorMode = enabled;
    await _persistPrefs();
    announce(enabled ? 'Senior 18pt+ mode enabled' : 'Standard text scale restored');
  }

  Future<void> setHighContrast(bool enabled) async {
    _highContrast = enabled;
    await _persistPrefs();
    announce(enabled ? 'High contrast mode enabled' : 'Standard contrast restored');
  }

  Future<void> setOfflinePreview(bool enabled) async {
    _offlinePreview = enabled;
    await _persistPrefs();
    announce(enabled ? 'Offline preview enabled' : 'Live sync restored');
  }

  void setLastSyncedAt(String? timestamp) {
    _lastSyncedAt = timestamp;
    notifyListeners();
  }

  Future<void> updateBackendUrls({required String coreUrl, required String emergencyUrl}) async {
    apiClient.configureUrls(coreUrl: coreUrl, emergencyUrl: emergencyUrl);
    await _persistPrefs();
    announce('Backend endpoints updated');
  }

  Future<void> setSession(AuthSession? next) async {
    _session = next;
    await offlineStore.saveSession(next);
    if (next == null) {
      apiClient.abortInFlightMemberRequests();
      _memberCacheEpoch += 1;
    } else if (isOnline) {
      unawaited(refreshFamilyMembers());
    }
    notifyListeners();
  }

  /// INV-08: Member switch aborts pending confirmations, invalidates caches & clears UI projections.
  void switchMember(String nextMemberId) {
    if (nextMemberId == _activeMemberId) return;
    apiClient.abortInFlightMemberRequests();
    _activeMemberId = nextMemberId;
    _memberCacheEpoch += 1;
    final found = activeMember;
    announce('Switched active member to ${found.fullName}. Cached clinical state cleared.');
  }

  void clearOnConsentRevoke() {
    apiClient.abortInFlightMemberRequests();
    _memberCacheEpoch += 1;
    announce('Consent revoked (REVOKE_CLEAR). Clinical projections cleared immediately.');
  }

  Future<void> refreshFamilyMembers() async {
    final token = _session?.accessToken;
    if (token == null || token.isEmpty || !isOnline) return;
    try {
      final res = await apiClient.requestJson(
        ApiTarget.core,
        '/v2/family/members',
        token: token,
      );
      final parsed = asJsonMapList(res['members']).map(FamilyMember.fromJson).toList();
      if (parsed.isNotEmpty) {
        _members = parsed;
        if (!parsed.any((m) => m.id == _activeMemberId)) {
          _activeMemberId = parsed.first.id;
        }
        notifyListeners();
      }
    } catch (_) {
      // Keep existing roster when offline or non-family B2B user lacks family scope
    }
  }

  Future<AuthSession> loginWithPhoneOtpAndOptionalMfa({
    required String phone,
    String otpCode = '123456',
    String? totpCode,
  }) async {
    await apiClient.requestJson(
      ApiTarget.core,
      '/v2/auth/otp/request',
      method: 'POST',
      body: <String, dynamic>{
        'phone_e164': phone.trim(),
        'purpose': 'LOGIN',
      },
    );

    final verifyRes = await apiClient.requestJson(
      ApiTarget.core,
      '/v2/auth/otp/verify',
      method: 'POST',
      body: <String, dynamic>{
        'phone_e164': phone.trim(),
        'otp_code': otpCode.trim(),
        'purpose': 'LOGIN',
      },
    );

    final user = asJsonMap(verifyRes['user']);
    var accessToken = verifyRes['access_token']?.toString() ?? '';
    var mfaVerified = false;

    if (verifyRes['mfa_required'] == true) {
      final challengeToken = verifyRes['challenge_token']?.toString() ?? '';
      final resolvedTotp =
          totpCode ?? await computeTotpCode(PilotIds.devTotpSecretBase32);
      final mfaRes = await apiClient.requestJson(
        ApiTarget.core,
        '/v2/auth/mfa/verify',
        method: 'POST',
        body: <String, dynamic>{
          'challenge_token': challengeToken,
          'totp_code': resolvedTotp,
        },
      );
      accessToken = mfaRes['access_token']?.toString() ?? '';
      mfaVerified = true;
    }

    final createdSession = AuthSession(
      accessToken: accessToken,
      userId: user['id']?.toString() ?? '',
      role: user['role']?.toString() ?? 'PATIENT',
      subRole: user['sub_role']?.toString() ?? 'NONE',
      orgId: user['org_id']?.toString(),
      mfaVerified: mfaVerified,
    );
    await setSession(createdSession);
    announce('Signed in as ${createdSession.role} ${createdSession.subRole}');
    return createdSession;
  }

  static const List<({String id, String shortLabel, String fullLabel})> fhirProfiles = <({
    String id,
    String shortLabel,
    String fullLabel,
  })>[
    (id: 'ABDM', shortLabel: 'ABDM/NHCX', fullLabel: 'India · ABDM v6.5.0 / NHCX FHIR R4'),
    (id: 'US_CORE', shortLabel: 'US Core', fullLabel: 'US Core v6.1 / SMART on FHIR R4'),
    (id: 'EU_EHDS', shortLabel: 'EU EHDS', fullLabel: 'EU EHDS / International Patient Summary'),
  ];

  int _fhirProfileIndex = 0;

  ({String id, String shortLabel, String fullLabel}) get fhirProfile => fhirProfiles[_fhirProfileIndex];

  void cycleFhirProfile() {
    _fhirProfileIndex = (_fhirProfileIndex + 1) % fhirProfiles.length;
    announce('Switched clinical data standard to ${fhirProfile.fullLabel}');
    notifyListeners();
  }

  Future<void> _persistPrefs() async {
    await offlineStore.savePreferences(
      localeCode: _localeCode,
      seniorMode: _seniorMode,
      highContrast: _highContrast,
      offlinePreview: _offlinePreview,
      coreUrl: apiClient.coreBaseUrl,
      emergencyUrl: apiClient.emergencyBaseUrl,
    );
  }
}
