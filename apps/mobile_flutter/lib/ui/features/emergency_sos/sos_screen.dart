import 'dart:async';
import 'package:intl/intl.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/location_service.dart';
import '../../../data/services/ws_service.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/emergency_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../../l10n/app_localizations.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/aarogya_map_view.dart';
import '../../core/widgets/shared_widgets.dart';

class SosScreen extends StatefulWidget {
  const SosScreen({
    super.key,
    required this.controller,
    this.initialPublicCardToken,
  });

  final AppController controller;
  final String? initialPublicCardToken;

  @override
  State<SosScreen> createState() => _SosScreenState();
}

class _SosScreenState extends State<SosScreen> {
  final Uuid _uuid = const Uuid();
  late final TextEditingController _landmarkCtrl;
  final TextEditingController _callbackCtrl = TextEditingController(text: '+919848000099');
  final TextEditingController _symptomCtrl = TextEditingController(text: 'Sudden severe chest pain');
  final TextEditingController _qrTokenCtrl = TextEditingController();

  int _subTab = 0; // 0: Intake, 1: Specialists, 2: Live Tracker, 3: Emergency QR
  bool _gpsReady = true;
  bool _mapFailed = false;
  String? _selectedProblem = 'chest_pain';
  String? _selectedFacilityId;

  bool _loading = false;
  String? _errorText;
  String? _statusMsg;

  SpecialistSearchResult? _searchResult;
  SosCaseSnapshot? _caseSnapshot;
  String? _consentGrantId;
  EmergencyCardData? _publicCard;
  ReconnectingWsSubscription? _wsSub;

  static const List<MapEntry<String, String>> _problemChips = <MapEntry<String, String>>[
    MapEntry<String, String>('chest_pain', 'Chest Pain'),
    MapEntry<String, String>('head_trauma', 'Head Trauma'),
    MapEntry<String, String>('possible_stroke', 'Possible Stroke'),
    MapEntry<String, String>('burn', 'Severe Burn'),
    MapEntry<String, String>('pediatric_seizure', 'Child Seizure'),
    MapEntry<String, String>('obstetric_emergency', 'Obstetric Emergency'),
  ];

  @override
  void initState() {
    super.initState();
    _landmarkCtrl = TextEditingController(text: widget.controller.locationState.addressLabel);
    _gpsReady = widget.controller.locationState.status != LocationStatus.permissionDenied;
    if (widget.initialPublicCardToken != null && widget.initialPublicCardToken!.isNotEmpty) {
      _subTab = 3;
      if (widget.initialPublicCardToken != 'preview') {
        _qrTokenCtrl.text = widget.initialPublicCardToken!;
      }
    }
    if (widget.controller.activeSosCaseId != null) {
      unawaited(_refreshCaseSnapshot());
    }
  }

  @override
  void dispose() {
    _wsSub?.dispose();
    _landmarkCtrl.dispose();
    _callbackCtrl.dispose();
    _symptomCtrl.dispose();
    _qrTokenCtrl.dispose();
    super.dispose();
  }

  bool get _sendGpsOrigin =>
      _gpsReady && widget.controller.locationState.status != LocationStatus.permissionDenied;

  Map<String, dynamic> get _pickupPayload {
    final loc = widget.controller.locationState;
    return <String, dynamic>{
      'lat': loc.lat,
      'lon': loc.lon,
      'accuracy_m': loc.accuracyM,
    };
  }

  Future<String> _ensureSosCaseOpened() async {
    if (widget.controller.activeSosCaseId != null) {
      return widget.controller.activeSosCaseId!;
    }
    final res = await widget.controller.apiClient.requestJson(
      ApiTarget.emergency,
      '/v2/sos',
      method: 'POST',
      body: <String, dynamic>{
        'client_incident_nonce': _uuid.v4(),
        if (_sendGpsOrigin) 'pickup': _pickupPayload,
        if (_landmarkCtrl.text.trim().isNotEmpty) 'landmark': _landmarkCtrl.text.trim(),
        if (_callbackCtrl.text.trim().isNotEmpty) 'callback_phone': _callbackCtrl.text.trim(),
        if (_selectedProblem != null) 'confirmed_problem_code': _selectedProblem,
        if (widget.controller.session != null) 'patient_member_id': widget.controller.activeMemberId,
      },
    );
    final caseId = res['case_id']?.toString() ?? '';
    final receipt = res['case_receipt']?.toString() ?? '';
    widget.controller.activeSosCaseId = caseId;
    widget.controller.activeCaseReceipt = receipt;
    widget.controller.announce('Emergency SOS case opened');
    _connectCaseWs(caseId);
    return caseId;
  }

  void _connectCaseWs(String caseId) {
    _wsSub?.dispose();
    _wsSub = ReconnectingWsSubscription(
      target: ApiTarget.emergency,
      channel: 'sos_case',
      caseId: caseId,
      token: widget.controller.session?.accessToken,
      apiClient: widget.controller.apiClient,
      onFrame: (frame) {
        unawaited(_refreshCaseSnapshot());
      },
      onSnapshotRequired: (_) {
        unawaited(_refreshCaseSnapshot());
      },
      onRevokeClear: () {
        widget.controller.clearOnConsentRevoke();
        setState(() {
          _consentGrantId = null;
          _statusMsg = 'Consent revoked: Twin brief cleared immediately; ambulance & 112/108 stay active.';
        });
      },
    )..connect();
  }

  Future<void> _searchSpecialists({bool testRejectCommercial = false}) async {
    setState(() {
      _loading = true;
      _errorText = null;
      _statusMsg = null;
    });
    try {
      final body = <String, dynamic>{
        'locale': widget.controller.localeCode,
        'radius_m': 25000,
        if (_sendGpsOrigin) 'origin': _pickupPayload,
        if (_landmarkCtrl.text.trim().isNotEmpty) 'landmark': _landmarkCtrl.text.trim(),
        if (_selectedProblem != null) 'problem_code': _selectedProblem,
        if (_symptomCtrl.text.trim().isNotEmpty) 'confirmed_text': _symptomCtrl.text.trim(),
        if (testRejectCommercial) 'ad_boost': true,
      };
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/doctors/search',
        method: 'POST',
        body: body,
      );
      final parsed = SpecialistSearchResult.fromJson(res);
      setState(() {
        _searchResult = parsed;
        if (parsed.cards.isNotEmpty) {
          _selectedFacilityId ??= parsed.cards.first.facilityId;
        }
        _subTab = 1;
        _statusMsg = 'Found ${parsed.cards.length} verified specialist(s) (${parsed.mode} mode)';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _requestAmbulanceImmediate() async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final caseId = await _ensureSosCaseOpened();
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/ambulance',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        caseReceipt: widget.controller.activeCaseReceipt,
        body: <String, dynamic>{
          'actor_kind': 'CALLER',
          if (_sendGpsOrigin) 'pickup': _pickupPayload,
          if (_landmarkCtrl.text.trim().isNotEmpty) 'landmark': _landmarkCtrl.text.trim(),
          'preferred_hospital_id': _selectedFacilityId ?? PilotIds.facHospital1,
        },
      );
      widget.controller.activeDispatchId = res['dispatch_id']?.toString();
      await _refreshCaseSnapshot();
      setState(() {
        _selectedFacilityId ??= PilotIds.facHospital1;
        _subTab = 2;
        _statusMsg =
            'Ambulance dispatched (ID: ${widget.controller.activeDispatchId}) — zero-login & non-blocking.';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _alertDoctor(SpecialistCard card) async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final caseId = await _ensureSosCaseOpened();
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/doctor-alert',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        caseReceipt: widget.controller.activeCaseReceipt,
        body: <String, dynamic>{
          'roster_id': card.rosterId,
          'roster_version': card.rosterVersion,
          if (_selectedProblem != null) 'problem_code': _selectedProblem,
          'description': _symptomCtrl.text.trim(),
        },
      );
      widget.controller.activeAttemptId = res['attempt_id']?.toString();
      widget.controller.activeAttemptVersion = asInt(res['attempt_version'], fallback: 1);
      await _refreshCaseSnapshot();
      setState(() {
        _selectedFacilityId = card.facilityId;
        _subTab = 2;
        _statusMsg = 'Specialist alerted (15s ring -> 20s cascade -> 60s supervisor SLA).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _refreshCaseSnapshot() async {
    final caseId = widget.controller.activeSosCaseId;
    if (caseId == null) return;
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId',
        token: widget.controller.session?.accessToken,
        caseReceipt: widget.controller.activeCaseReceipt,
      );
      if (mounted) {
        setState(() => _caseSnapshot = SosCaseSnapshot.fromJson(res));
      }
    } catch (_) {
      // Keep snapshot banner cleanly if case receipt unavailable
    }
  }

  Future<void> _grantOrRevokeEmergencyConsent({required bool grant}) async {
    final caseId = widget.controller.activeSosCaseId;
    if (caseId == null) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/consent-share',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        caseReceipt: widget.controller.activeCaseReceipt,
        body: grant
            ? <String, dynamic>{
                'mode': 'GRANT',
                'practitioner_role_id': PilotIds.practRole1,
                'encounter_id': const Uuid().v4(),
                'scopes': <String>['EMERGENCY_SHARE'],
                'expires_at': DateTime.now().toUtc().add(const Duration(hours: 1)).toIso8601String(),
              }
            : <String, dynamic>{
                'mode': 'REVOKE',
                'grant_id': _consentGrantId ?? const Uuid().v4(),
              },
      );
      setState(() {
        if (grant) {
          _consentGrantId = res['grant_id']?.toString();
          _statusMsg = 'Emergency Health Twin shared cleanly with lead clinician.';
        } else {
          _consentGrantId = null;
          widget.controller.clearOnConsentRevoke();
          _statusMsg = 'Consent REVOKED immediately — ambulance dispatch stays active.';
        }
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _generatePublicCard() async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      if (widget.controller.session == null) {
        await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000001');
      }
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/public/card',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'blood_group': 'O+',
          'severe_allergies': <String>['Penicillin (Anaphylaxis)'],
          'high_alert_meds': <String>['Insulin Glargine', 'Aspirin'],
          'implants': <String>['None'],
          'ice_contacts': <Map<String, dynamic>>[
            <String, dynamic>{
              'name': 'Anita (Spouse)',
              'relation': 'SPOUSE',
              'masked_ref': 'ice-masked-001',
            },
          ],
        },
      );
      final token = res['rotating_token']?.toString() ?? '';
      _qrTokenCtrl.text = token;
      await _lookupPublicCard(token);
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _lookupPublicCard(String token) async {
    if (token.trim().isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      if (!widget.controller.isOnline) {
        final cached = await widget.controller.offlineStore
            .loadEncryptedEmergencyCard(widget.controller.activeMemberId);
        setState(() {
          _publicCard = cached;
          _statusMsg = cached == null
              ? 'No cached emergency card stored locally'
              : 'Loaded AES-256-GCM offline emergency card (verified ${_formatReadableIso(cached.lastVerifiedAt)})';
        });
        return;
      }
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/public/card/${token.trim()}',
      );
      final card = EmergencyCardData.fromJson(res);
      await widget.controller.offlineStore
          .saveEncryptedEmergencyCard(widget.controller.activeMemberId, card);
      setState(() {
        _publicCard = card;
        _statusMsg = 'Rotating QR Card loaded & sealed locally in AES-256-GCM';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _formatReadableIso(String raw) {
    final dt = DateTime.tryParse(raw);
    if (dt == null) return raw;
    return DateFormat('dd MMM yyyy, HH:mm').format(dt.toLocal());
  }

  List<MapFacilityPin> _buildEmergencyPins(LocationState loc) {
    final basePins = buildNearbyCorridorPins(loc)
        .where((p) => p.kind == MapFacilityKind.hospitalEr || p.kind == MapFacilityKind.bloodBank)
        .toList();

    final searchCards = _searchResult?.cards ?? <SpecialistCard>[];
    if (searchCards.isEmpty) return basePins;

    final out = <MapFacilityPin>[];
    final seenFacilities = <String>{};
    for (final c in searchCards) {
      if (!seenFacilities.add(c.facilityId)) continue;
      final matchedSite = kCorridorFacilitySites.where((s) => s.facilityId == c.facilityId).firstOrNull;
      final siteLat = matchedSite?.lat ?? 17.3850;
      final siteLon = matchedSite?.lon ?? 78.4867;
      out.add(
        MapFacilityPin(
          id: c.facilityId,
          facilityId: c.facilityId,
          title: c.facilityName,
          subtitle: '${c.specialtyCode} · Tier ${c.matchTier}',
          kind: MapFacilityKind.hospitalEr,
          lat: siteLat,
          lon: siteLon,
          etaText: c.routeEtaS != null ? '${(c.routeEtaS! / 60).ceil()}m' : '${c.distanceM}m',
          badge: c.availableSlots > 0 ? 'On Duty' : 'Busy',
        ),
      );
    }
    return out.isNotEmpty ? out : basePins;
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final l10n = AppLocalizations.of(context);
        final colors = AarogyaSemanticColors.of(context);
        final loc = widget.controller.locationState;
        final pins = _buildEmergencyPins(loc);

        // Find route destination & simulated ambulance position along corridor when dispatched
        MapFacilityPin? selectedPin;
        for (final p in pins) {
          if (p.id == _selectedFacilityId) {
            selectedPin = p;
            break;
          }
        }
        selectedPin ??= pins.isNotEmpty ? pins.first : null;

        final LatLng? destinationPt =
            selectedPin != null ? LatLng(selectedPin.lat, selectedPin.lon) : null;
        final LatLng? ambulancePt = _caseSnapshot?.ambulanceState != null && destinationPt != null
            ? LatLng(
                (loc.lat + destinationPt.latitude) / 2,
                (loc.lon + destinationPt.longitude) / 2,
              )
            : null;

        return ListView(
          key: const Key('sos_scroll'),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            // Top 45% Rapido/Uber Map Canvas (gracefully degrades to Desk List when _mapFailed or GPS denied)
            AarogyaMapView(
              key: const Key('sos_corridor_map'),
              height: 255,
              pickupLat: loc.lat,
              pickupLon: loc.lon,
              addressLabel: _landmarkCtrl.text.trim().isEmpty ? loc.addressLabel : _landmarkCtrl.text.trim(),
              pins: pins,
              selectedPinId: _selectedFacilityId ?? selectedPin?.id,
              routeDestination: destinationPt,
              ambulancePoint: ambulancePt,
              offlineMode: !widget.controller.isOnline,
              mapUnavailable: _mapFailed || !_sendGpsOrigin,
              isGpsLive: _sendGpsOrigin && loc.status == LocationStatus.gpsLive,
              onPinSelected: (pin) {
                setState(() {
                  _selectedFacilityId = pin.facilityId;
                  _statusMsg = 'Selected receiving site: ${pin.title} (${pin.etaText})';
                });
              },
              onRecenter: () => widget.controller.refreshGpsLocation(),
              onToggleDeskMode: () => setState(() => _mapFailed = !_mapFailed),
            ),
            const SizedBox(height: 10),

            // Selected Facility Quick Strip when map pin is chosen
            if (selectedPin != null)
              Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
                  decoration: BoxDecoration(
                    color: colors.blueSoft,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: colors.blue.withValues(alpha: 0.25)),
                  ),
                  child: Row(
                    children: <Widget>[
                      ExcludeSemantics(
                        child: Icon(Icons.local_hospital_rounded, color: colors.blue, size: 20),
                      ),
                      const SizedBox(width: 8),
                      Expanded(
                        child: Text(
                          'Nearest Receiving ER: ${selectedPin.title}',
                          style: TextStyle(
                            color: colors.blue,
                            fontWeight: FontWeight.w800,
                            fontSize: 13.5,
                          ),
                        ),
                      ),
                      StatusPill(
                        label: selectedPin.etaText,
                        icon: Icons.directions_car,
                        background: Colors.white,
                        foreground: colors.blue,
                      ),
                    ],
                  ),
                ),
              ),

            // Bottom Sheet Card Style Tabs + Content
            SectionCard(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  const ModernBottomSheetHandle(),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: const <({int id, String label, String semanticLabel, IconData icon})>[
                      (id: 0, label: 'SOS Intake', semanticLabel: 'Emergency SOS Intake Form', icon: Icons.emergency_rounded),
                      (id: 1, label: 'Specialists', semanticLabel: 'Ranked Specialist List', icon: Icons.medical_services_outlined),
                      (id: 2, label: 'Live Tracker', semanticLabel: 'Live Emergency Case Tracker', icon: Icons.track_changes),
                      (id: 3, label: 'Emergency QR', semanticLabel: 'Public Medical ID QR Card', icon: Icons.qr_code_2_rounded),
                    ]
                        .map(
                          (item) => Semantics(
                            label: item.semanticLabel,
                            selected: _subTab == item.id,
                            child: ChoiceChip(
                              avatar: ExcludeSemantics(child: Icon(item.icon, size: 18)),
                              label: Text(item.label),
                              selected: _subTab == item.id,
                              onSelected: (_) => setState(() => _subTab = item.id),
                            ),
                          ),
                        )
                        .toList(),
                  ),
                  const SizedBox(height: 12),
                  if (_statusMsg != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Semantics(
                        container: true,
                        liveRegion: true,
                        child: SectionCard(
                          padding: const EdgeInsets.all(12),
                          tintColor: colors.brandSoft,
                          borderColor: colors.brandDark,
                          child: Row(
                            children: <Widget>[
                              ExcludeSemantics(child: Icon(Icons.info_outline, color: colors.brandDark)),
                              const SizedBox(width: 8),
                              Expanded(
                                child: Text(
                                  _statusMsg!,
                                  style: TextStyle(fontWeight: FontWeight.w700, color: colors.brandDark),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    ),
                  if (_errorText != null)
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: StateBoundary(
                        isLoading: false,
                        isEmpty: false,
                        errorText: _errorText,
                        onRetry: () => setState(() => _errorText = null),
                        child: const SizedBox.shrink(),
                      ),
                    ),
                  if (_subTab == 0) _buildIntake(l10n, colors),
                  if (_subTab == 1) _buildSpecialists(l10n, colors),
                  if (_subTab == 2) _buildCaseTracker(colors),
                  if (_subTab == 3) _buildPublicCard(colors),
                ],
              ),
            ),
          ],
        );
      },
    );
  }

  Widget _buildIntake(AppLocalizations l10n, AarogyaSemanticColors colors) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        Wrap(
          spacing: 8,
          runSpacing: 8,
          alignment: WrapAlignment.spaceBetween,
          crossAxisAlignment: WrapCrossAlignment.center,
          children: <Widget>[
            StatusPill(
              label: _sendGpsOrigin ? l10n.sosGpsReady : l10n.sosGpsDenied,
              icon: _sendGpsOrigin ? Icons.gps_fixed : Icons.gps_off,
              background: _sendGpsOrigin ? colors.successSoft : colors.amberSoft,
              foreground: _sendGpsOrigin ? colors.successDark : colors.amberDark,
            ),
            TextButton(
              key: const Key('sos_toggle_gps_btn'),
              onPressed: () {
                setState(() => _gpsReady = !_gpsReady);
                if (!_gpsReady) {
                  widget.controller.setPermissionDeniedFallback();
                } else {
                  widget.controller.refreshGpsLocation();
                }
              },
              child: Text(_sendGpsOrigin ? 'Use Desk Landmark Mode' : 'Restore Live GPS'),
            ),
          ],
        ),
        const SizedBox(height: 10),
        SectionHeading(l10n.sosChipsLabel),
        const SizedBox(height: 8),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: _problemChips.map((chip) {
            final selected = _selectedProblem == chip.key;
            return ChoiceChip(
              key: Key('sos_chip_${chip.key}'),
              selected: selected,
              selectedColor: colors.dangerSoft,
              side: BorderSide(
                color: selected ? colors.dangerDark : colors.borderStrong,
                width: selected ? 1.6 : 1,
              ),
              label: Text(
                chip.value,
                style: TextStyle(
                  color: selected ? colors.dangerDark : AarogyaTokens.textPrimary,
                  fontWeight: FontWeight.w700,
                ),
              ),
              onSelected: (_) => setState(() => _selectedProblem = selected ? null : chip.key),
            );
          }).toList(),
        ),
        const SizedBox(height: 12),
        TextField(
          controller: _symptomCtrl,
          maxLines: 2,
          textInputAction: TextInputAction.next,
          decoration: InputDecoration(labelText: l10n.sosTranscriptLabel),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _landmarkCtrl,
          autofillHints: const <String>[AutofillHints.fullStreetAddress],
          textInputAction: TextInputAction.next,
          decoration: InputDecoration(labelText: l10n.sosLandmarkLabel),
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _callbackCtrl,
          keyboardType: TextInputType.phone,
          autofillHints: const <String>[AutofillHints.telephoneNumber],
          textInputAction: TextInputAction.done,
          decoration: InputDecoration(labelText: l10n.sosCallbackLabel),
        ),
        const SizedBox(height: 14),
        Wrap(
          spacing: 10,
          runSpacing: 10,
          children: <Widget>[
            FilledButton.icon(
              key: const Key('sos_request_ambulance_btn'),
              onPressed: _loading ? null : _requestAmbulanceImmediate,
              style: FilledButton.styleFrom(backgroundColor: colors.dangerDark),
              icon: const ExcludeSemantics(child: Icon(Icons.local_shipping_rounded)),
              label: Text(l10n.sosRequestAmbulance),
            ),
            FilledButton.icon(
              key: const Key('sos_find_specialists_btn'),
              onPressed: _loading ? null : () => _searchSpecialists(),
              style: FilledButton.styleFrom(backgroundColor: colors.blue),
              icon: const ExcludeSemantics(child: Icon(Icons.search_rounded)),
              label: Text(l10n.sosFindSpecialists),
            ),
          ],
        ),
        const SizedBox(height: 8),
        ExpansionTile(
          tilePadding: EdgeInsets.zero,
          title: Text(
            'Safety & Compliance Checks',
            style: Theme.of(context).textTheme.bodySmall?.copyWith(fontWeight: FontWeight.w700),
          ),
          children: <Widget>[
            Align(
              alignment: Alignment.centerLeft,
              child: OutlinedButton.icon(
                key: const Key('sos_test_inv01_btn'),
                onPressed: _loading ? null : () => _searchSpecialists(testRejectCommercial: true),
                icon: const ExcludeSemantics(child: Icon(Icons.gpp_bad_outlined)),
                label: const Text('Verify Commercial Ranking Reject (400)'),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _buildSpecialists(AppLocalizations l10n, AarogyaSemanticColors colors) {
    final result = _searchResult;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        SectionCard(
          padding: const EdgeInsets.all(12),
          tintColor: colors.brandSoft,
          borderColor: colors.brandDark,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                'Zero Commercial Ranking Guarantee: Ordered strictly by clinical match tier, route ETA, and distance.',
                style: TextStyle(fontWeight: FontWeight.w700, color: colors.brandDark),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  StatusPill(
                    label: 'Mode: ${result?.mode ?? "NOT SEARCHED"}',
                    icon: Icons.medical_information,
                    background: Colors.white,
                    foreground: colors.brandDark,
                  ),
                  TextButton(
                    key: const Key('sos_toggle_map_fallback_btn'),
                    onPressed: () => setState(() => _mapFailed = !_mapFailed),
                    child: Text(_mapFailed ? 'Restore Map View' : 'Simulate Map Outage (Desk List)'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        const SectionHeading('Verified Specialist & ER Roster'),
        const SizedBox(height: 8),
        StateBoundary(
          isLoading: _loading,
          isEmpty: result == null || result.cards.isEmpty,
          emptyTitle: result == null ? 'Search nearby specialists' : 'Desk Fallback Active',
          emptySubtitle: result == null
              ? 'Tap below to rank verified ER & specialist clinicians by fastest ETA.'
              : 'Request immediate ambulance dispatch or dial 112 / 108.',
          onRetry: () => _searchSpecialists(),
          child: Column(
            children: (result?.cards ?? <SpecialistCard>[]).map((card) {
              final etaLabel = card.routeEtaS != null
                  ? '${(card.routeEtaS! / 60).ceil()} min · ${card.etaStatus}'
                  : '${card.distanceM}m away';
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SectionCard(
                  padding: const EdgeInsets.all(14),
                  tintColor: colors.bgSubtle,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          StatusPill(
                            label: 'Tier ${card.matchTier}',
                            icon: Icons.star_rounded,
                            background: colors.blueSoft,
                            foreground: colors.blue,
                          ),
                          StatusPill(
                            label: etaLabel,
                            icon: Icons.schedule,
                            background: Colors.white,
                            foreground: colors.brandDark,
                          ),
                          StatusPill(
                            label: card.availableSlots > 0 ? 'ON DUTY' : 'BUSY',
                            icon: card.availableSlots > 0 ? Icons.check_circle : Icons.pause_circle,
                            background: card.availableSlots > 0 ? colors.successSoft : colors.amberSoft,
                            foreground: card.availableSlots > 0 ? colors.successDark : colors.amberDark,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Text(
                        '${card.specialtyCode} · ${card.facilityName}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Verified until ${_formatReadableIso(card.verifiedUntil)} · Hospital-site pin only',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Semantics(
                        hint: 'Alert ${card.specialtyCode} at ${card.facilityName}',
                        child: FilledButton.icon(
                          onPressed: _loading || card.availableSlots <= 0 ? null : () => _alertDoctor(card),
                          icon: const ExcludeSemantics(child: Icon(Icons.notifications_active_rounded)),
                          label: const Text('Alert Specialist'),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
        ),
      ],
    );
  }

  Widget _buildCaseTracker(AarogyaSemanticColors colors) {
    final snap = _caseSnapshot;
    return StateBoundary(
      isLoading: _loading,
      isEmpty: snap == null,
      emptyTitle: 'No active SOS case yet',
      emptySubtitle: 'Request an ambulance or alert a specialist from SOS Intake.',
      onRetry: _refreshCaseSnapshot,
      child: snap == null
          ? const SizedBox.shrink()
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const SectionHeading('Live Dispatch & Triage Progress'),
                const SizedBox(height: 10),
                // 3-Step Uber-style Live Timeline
                _TimelineStepRow(
                  stepNumber: '1',
                  title: 'SOS Opened (No-Login Guarantee)',
                  subtitle: 'Case ID: ${snap.caseId}',
                  completed: true,
                  active: snap.state == 'OPEN',
                  color: colors.successDark,
                ),
                _TimelineStepRow(
                  stepNumber: '2',
                  title: 'Clinician Escalation (15s -> 20s -> 60s SLA)',
                  subtitle: 'State: ${snap.state} · Media: ${snap.contactMode}',
                  completed: snap.hasLead || snap.state == 'ACCEPTED' || snap.state == 'CLOSED',
                  active: snap.state == 'ALERTING' || snap.state == 'RINGING' || snap.state == 'CASCADED',
                  color: colors.blue,
                ),
                _TimelineStepRow(
                  stepNumber: '3',
                  title: 'Ambulance Transport Dispatch',
                  subtitle: 'Status: ${snap.ambulanceState ?? "NOT_REQUESTED"}${snap.latestAnnotationRev != null ? " · ICU Rev #${snap.latestAnnotationRev}" : ""}',
                  completed: snap.ambulanceState == 'ARRIVED' || snap.ambulanceState == 'HANDED_OVER' || snap.ambulanceState == 'CLOSED',
                  active: snap.ambulanceState != null && snap.ambulanceState != 'CLOSED',
                  color: colors.dangerDark,
                  isLast: true,
                ),
                const SizedBox(height: 12),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    FilledButton.icon(
                      onPressed: _loading ? null : _refreshCaseSnapshot,
                      icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                      label: const Text('Refresh Status'),
                    ),
                    FilledButton.icon(
                      onPressed: _loading ? null : () => _grantOrRevokeEmergencyConsent(grant: true),
                      style: FilledButton.styleFrom(backgroundColor: colors.blue),
                      icon: const ExcludeSemantics(child: Icon(Icons.share_rounded)),
                      label: const Text('Share Twin with Lead'),
                    ),
                    if (_consentGrantId != null)
                      OutlinedButton.icon(
                        onPressed: _loading ? null : () => _grantOrRevokeEmergencyConsent(grant: false),
                        icon: ExcludeSemantics(child: Icon(Icons.block, color: colors.dangerDark)),
                        label: const Text('Revoke Immediately'),
                      ),
                  ],
                ),
              ],
            ),
    );
  }

  Widget _buildPublicCard(AarogyaSemanticColors colors) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        SectionHeading('Public Rotating Emergency Medical ID', style: Theme.of(context).textTheme.titleLarge),
        const SizedBox(height: 4),
        Text(
          'Exposes ONLY patient-selected blood group, severe allergies, high-alert meds & ICE contacts — never clinical documents.',
          style: Theme.of(context).textTheme.bodySmall,
        ),
        const SizedBox(height: 10),
        TextField(
          controller: _qrTokenCtrl,
          autofillHints: const <String>[AutofillHints.oneTimeCode],
          textInputAction: TextInputAction.done,
          decoration: const InputDecoration(
            labelText: 'Rotating QR Token',
            hintText: 'Mint new token or paste existing token',
          ),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            FilledButton.icon(
              key: const Key('qr_generate_btn'),
              onPressed: _loading ? null : _generatePublicCard,
              icon: const ExcludeSemantics(child: Icon(Icons.qr_code_2)),
              label: const Text('Mint & Seal Card'),
            ),
            OutlinedButton.icon(
              onPressed: _loading ? null : () => _lookupPublicCard(_qrTokenCtrl.text),
              icon: const ExcludeSemantics(child: Icon(Icons.search)),
              label: const Text('Read Card'),
            ),
          ],
        ),
        if (_publicCard != null) ...<Widget>[
          const SizedBox(height: 14),
          Semantics(
            liveRegion: true,
            container: true,
            child: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(22),
                gradient: LinearGradient(
                  colors: <Color>[colors.dangerSoft, Colors.white],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                border: Border.all(color: colors.dangerDark, width: 1.5),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    alignment: WrapAlignment.spaceBetween,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: <Widget>[
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                        decoration: BoxDecoration(
                          color: colors.dangerDark,
                          borderRadius: BorderRadius.circular(12),
                        ),
                        child: Text(
                          'BLOOD GROUP: ${_publicCard!.bloodGroup ?? "?"}',
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 15,
                          ),
                        ),
                      ),
                      StatusPill(
                        label: 'AES-256-GCM Sealed',
                        icon: Icons.verified_user_rounded,
                        background: Colors.white,
                        foreground: colors.successDark,
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  const Text('Severe Allergies (DO NOT ADMINISTER)', style: TextStyle(fontWeight: FontWeight.w800)),
                  Text(_publicCard!.severeAllergies.isEmpty ? 'None recorded' : _publicCard!.severeAllergies.join(', ')),
                  const SizedBox(height: 8),
                  const Text('High-Alert Active Medications', style: TextStyle(fontWeight: FontWeight.w800)),
                  Text(_publicCard!.highAlertMeds.isEmpty ? 'None recorded' : _publicCard!.highAlertMeds.join(', ')),
                  if (_publicCard!.implants.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 8),
                    const Text('Implants & Critical Conditions', style: TextStyle(fontWeight: FontWeight.w800)),
                    Text(_publicCard!.implants.join(' · ')),
                  ],
                  if (_publicCard!.iceContacts.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 10),
                    const Text('Emergency ICE Contacts (1-Tap Call)', style: TextStyle(fontWeight: FontWeight.w800)),
                    const SizedBox(height: 4),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: _publicCard!.iceContacts.map((ice) {
                        final name = ice['name']?.toString() ?? 'ICE Contact';
                        final rel = ice['relation']?.toString() ?? 'Family';
                        final masked = ice['phone_masked']?.toString() ?? ice['masked_ref']?.toString() ?? 'Masked Bridge';
                        return ActionChip(
                          avatar: const ExcludeSemantics(child: Icon(Icons.call_rounded, size: 16)),
                          label: Text('$name ($rel) · $masked'),
                          onPressed: () {
                            widget.controller.announce('Opening masked ICE bridge to $name ($rel)');
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text('Initiating masked ICE call to $name ($masked)')),
                            );
                          },
                        );
                      }).toList(),
                    ),
                  ],
                  const SizedBox(height: 8),
                  Text(
                    'Last Verified: ${_formatReadableIso(_publicCard!.lastVerifiedAt)}',
                    style: Theme.of(context).textTheme.bodySmall,
                  ),
                ],
              ),
            ),
          ),
        ],
      ],
    );
  }
}

class _TimelineStepRow extends StatelessWidget {
  const _TimelineStepRow({
    required this.stepNumber,
    required this.title,
    required this.subtitle,
    required this.completed,
    required this.active,
    required this.color,
    this.isLast = false,
  });

  final String stepNumber;
  final String title;
  final String subtitle;
  final bool completed;
  final bool active;
  final Color color;
  final bool isLast;

  @override
  Widget build(BuildContext context) {
    return IntrinsicHeight(
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: <Widget>[
          SizedBox(
            width: 32,
            child: Column(
              children: <Widget>[
                Container(
                  width: 26,
                  height: 26,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: (completed || active) ? color : const Color(0xFFE2E8F0),
                  ),
                  child: Center(
                    child: completed
                        ? const Icon(Icons.check, size: 15, color: Colors.white)
                        : active
                            ? const LivePulseDot(color: Colors.white, size: 6)
                            : Text(
                                stepNumber,
                                style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 12),
                              ),
                  ),
                ),
                if (!isLast)
                  Expanded(
                    child: Container(
                      width: 2,
                      color: completed ? color : const Color(0xFFE2E8F0),
                    ),
                  ),
              ],
            ),
          ),
          const SizedBox(width: 10),
          Expanded(
            child: Padding(
              padding: EdgeInsets.only(bottom: isLast ? 0 : 14),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Text(title, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5)),
                  const SizedBox(height: 2),
                  Text(subtitle, style: Theme.of(context).textTheme.bodySmall),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}
