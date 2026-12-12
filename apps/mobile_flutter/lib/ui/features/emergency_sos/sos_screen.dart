import 'dart:async';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/ws_service.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/emergency_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../../l10n/app_localizations.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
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
  final TextEditingController _landmarkCtrl =
      TextEditingController(text: 'Panjagutta Circle, Hyderabad');
  final TextEditingController _callbackCtrl = TextEditingController(text: '+919848000099');
  final TextEditingController _symptomCtrl =
      TextEditingController(text: 'Sudden severe chest pain');
  final TextEditingController _qrTokenCtrl = TextEditingController();

  int _subTab = 0; // 0: Intake, 1: Specialists, 2: Case Tracker, 3: Public Emergency QR
  bool _gpsReady = true;
  bool _mapFailed = false;
  String? _selectedProblem = 'chest_pain';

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
        if (_gpsReady)
          'pickup': <String, dynamic>{'lat': 17.4156, 'lon': 78.4483, 'accuracy_m': 12.0},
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
    widget.controller.announce('Emergency SOS case opened ($caseId)');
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
          _statusMsg = 'REVOKE_CLEAR received: Twin share ended; ambulance & 112/108 stay active.';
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
        if (_gpsReady)
          'origin': <String, dynamic>{'lat': 17.4156, 'lon': 78.4483, 'accuracy_m': 15.0},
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
      setState(() {
        _searchResult = SpecialistSearchResult.fromJson(res);
        _subTab = 1;
        _statusMsg = 'Found ${_searchResult!.cards.length} verified clinicians (${_searchResult!.mode} mode)';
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
          if (_gpsReady)
            'pickup': <String, dynamic>{'lat': 17.4156, 'lon': 78.4483, 'accuracy_m': 12.0},
          if (_landmarkCtrl.text.trim().isNotEmpty) 'landmark': _landmarkCtrl.text.trim(),
          'preferred_hospital_id': PilotIds.facHospital1,
        },
      );
      widget.controller.activeDispatchId = res['dispatch_id']?.toString();
      await _refreshCaseSnapshot();
      setState(() {
        _subTab = 2;
        _statusMsg = 'Ambulance dispatch requested (ID: ${widget.controller.activeDispatchId}) — independent of login/doctor accept!';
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
        _subTab = 2;
        _statusMsg = 'Doctor alert committed (15s ring -> 20s cascade -> 60s supervisor SLA).';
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
          _statusMsg = 'Named emergency share ACTIVE (grant: $_consentGrantId).';
        } else {
          _consentGrantId = null;
          widget.controller.clearOnConsentRevoke();
          _statusMsg = 'Consent REVOKED immediately — ambulance remains live.';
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
              : 'Loaded AES-256-GCM offline emergency card (verified ${cached.lastVerifiedAt})';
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

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final l10n = AppLocalizations.of(context);
        final colors = AarogyaSemanticColors.of(context);
        return ListView(
      key: const Key('sos_scroll'),
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        WorkspaceHeroCard(
          badge: 'INTERFACE 1 · PUBLIC_EMERGENCY · ZERO LOGIN REQUIRED',
          title: l10n.sosTitle,
          subtitle: l10n.sosSubtitle,
          gradientColors: <Color>[colors.dangerDark, colors.dangerDark],
          actions: <Widget>[
            FilledButton.icon(
              key: const Key('sos_hero_ambulance_btn'),
              onPressed: _loading ? null : _requestAmbulanceImmediate,
              style: FilledButton.styleFrom(
                backgroundColor: Colors.white,
                foregroundColor: colors.dangerDark,
              ),
              icon: const ExcludeSemantics(child: Icon(Icons.local_shipping)),
              label: Text(l10n.sosRequestAmbulance),
            ),
            OutlinedButton.icon(
              key: const Key('sos_hero_specialists_btn'),
              onPressed: _loading ? null : () => _searchSpecialists(),
              style: OutlinedButton.styleFrom(
                foregroundColor: Colors.white,
                side: const BorderSide(color: Colors.white, width: 1.4),
              ),
              icon: const ExcludeSemantics(child: Icon(Icons.medical_services)),
              label: Text(l10n.sosFindSpecialists),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: const <({int id, String label, String semanticLabel, IconData icon})>[
            (id: 0, label: 'P-SOS-01 Intake', semanticLabel: 'Step P-SOS-01 Emergency Intake', icon: Icons.edit_note),
            (id: 1, label: 'Specialists', semanticLabel: 'Specialist & ER Roster', icon: Icons.person_search),
            (id: 2, label: 'Live Case', semanticLabel: 'Live SOS Case Tracker', icon: Icons.track_changes),
            (id: 3, label: 'QR Card', semanticLabel: 'Public Rotating Emergency QR Card', icon: Icons.qr_code),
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
    );
      },
    );
  }

  Widget _buildIntake(AppLocalizations l10n, AarogyaSemanticColors colors) {
    return SectionCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Wrap(
            spacing: 8,
            runSpacing: 8,
            alignment: WrapAlignment.spaceBetween,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: <Widget>[
              StatusPill(
                label: _gpsReady ? l10n.sosGpsReady : l10n.sosGpsDenied,
                icon: _gpsReady ? Icons.gps_fixed : Icons.gps_off,
                background: _gpsReady ? colors.successSoft : colors.amberSoft,
                foreground: _gpsReady ? colors.success : colors.amber,
              ),
              TextButton(
                key: const Key('sos_toggle_gps_btn'),
                onPressed: () => setState(() => _gpsReady = !_gpsReady),
                child: Text(_gpsReady ? 'Simulate Denied GPS' : 'Restore GPS'),
              ),
            ],
          ),
          const SizedBox(height: 12),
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
                label: Text(chip.value),
                onSelected: (_) => setState(() => _selectedProblem = selected ? null : chip.key),
              );
            }).toList(),
          ),
          const SizedBox(height: 14),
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
                key: const Key('sos_find_specialists_btn'),
                onPressed: _loading ? null : () => _searchSpecialists(),
                icon: const ExcludeSemantics(child: Icon(Icons.search)),
                label: Text(l10n.sosFindSpecialists),
              ),
              FilledButton.icon(
                key: const Key('sos_request_ambulance_btn'),
                onPressed: _loading ? null : _requestAmbulanceImmediate,
                style: FilledButton.styleFrom(backgroundColor: colors.dangerDark),
                icon: const ExcludeSemantics(child: Icon(Icons.local_hospital)),
                label: Text(l10n.sosRequestAmbulance),
              ),
              OutlinedButton.icon(
                key: const Key('sos_test_inv01_btn'),
                onPressed: _loading ? null : () => _searchSpecialists(testRejectCommercial: true),
                icon: const ExcludeSemantics(child: Icon(Icons.gpp_bad_outlined)),
                label: const Text('Verify INV-01 Reject (400)'),
              ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _buildSpecialists(AppLocalizations l10n, AarogyaSemanticColors colors) {
    final result = _searchResult;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        SectionCard(
          tintColor: colors.brandSoft,
          borderColor: colors.brandDark,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(l10n.sosZeroCommercialBanner, style: const TextStyle(fontWeight: FontWeight.w700)),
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
                    child: Text(_mapFailed ? 'Show Map Site Preview' : 'Simulate Map Outage'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (_mapFailed)
          Semantics(
            liveRegion: true,
            container: true,
            child: SectionCard(
              tintColor: colors.amberSoft,
              borderColor: colors.amberBorder,
              child: Row(
                children: <Widget>[
                  ExcludeSemantics(child: Icon(Icons.warning_amber_rounded, color: colors.amber)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      l10n.sosMapUnavailableFallback,
                      style: TextStyle(color: colors.amber, fontWeight: FontWeight.w700),
                    ),
                  ),
                ],
              ),
            ),
          )
        else
          SectionCard(
            child: ListTile(
              leading: ExcludeSemantics(
                child: CircleAvatar(
                  backgroundColor: colors.brandSoft,
                  child: Icon(Icons.location_city, color: colors.brandDark),
                ),
              ),
              title: const Text(
                'Hospital-Site Corridor Pins Active (Zero Private Clinician GPS)',
                style: TextStyle(fontWeight: FontWeight.w700),
              ),
              subtitle: const Text('Hyderabad Corridor · Ranked strictly by Match Tier -> ETA -> Distance'),
            ),
          ),
        const SizedBox(height: 12),
        const SectionHeading('Verified Specialist & ER Roster'),
        const SizedBox(height: 8),
        StateBoundary(
          isLoading: _loading,
          isEmpty: result == null || result.cards.isEmpty,
          emptyTitle: result == null ? 'Run Specialist Search first' : 'Desk Fallback Mode Active',
          emptySubtitle: result == null
              ? 'Tap Find Specialists above to rank verified ER & specialist clinicians.'
              : 'No GPS coordinates or slots matched; request ambulance immediately or dial 112 / 108.',
          onRetry: () => _searchSpecialists(),
          child: Column(
            children: (result?.cards ?? <SpecialistCard>[]).map((card) {
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SectionCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          Text(
                            '${card.specialtyCode} · ${card.facilityName}',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                          ),
                          StatusPill(
                            label: card.availableSlots > 0 ? 'ON DUTY' : 'BUSY',
                            icon: card.availableSlots > 0 ? Icons.check_circle : Icons.pause_circle,
                            background: card.availableSlots > 0 ? colors.successSoft : colors.amberSoft,
                            foreground: card.availableSlots > 0 ? colors.success : colors.amber,
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        'Tier ${card.matchTier} · ETA: ${card.routeEtaS != null ? "${(card.routeEtaS! / 60).ceil()}m (${card.etaStatus})" : "ETA Unavailable (${card.distanceM}m straight-line)"} · Verified until ${_formatReadableIso(card.verifiedUntil)}',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Semantics(
                        hint: 'Alert ${card.specialtyCode} at ${card.facilityName}',
                        child: FilledButton.icon(
                          onPressed: _loading || card.availableSlots <= 0 ? null : () => _alertDoctor(card),
                          icon: const ExcludeSemantics(child: Icon(Icons.notifications_active)),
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
      emptySubtitle: 'Open an emergency intake or ambulance dispatch from P-SOS-01.',
      onRetry: _refreshCaseSnapshot,
      child: snap == null
          ? const SizedBox.shrink()
          : Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                const SectionHeading('Live Emergency Triage & Dispatch'),
                const SizedBox(height: 8),
                SectionCard(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Semantics(
                        liveRegion: true,
                        container: true,
                        child: Wrap(
                          spacing: 8,
                          runSpacing: 6,
                          children: <Widget>[
                            StatusPill(
                              label: 'Triage: ${snap.state}',
                              icon: Icons.monitor_heart,
                              background: colors.brandSoft,
                              foreground: colors.brandDark,
                            ),
                            StatusPill(
                              label: 'Media: ${snap.contactMode}',
                              icon: Icons.videocam_outlined,
                              background: colors.blueSoft,
                              foreground: colors.blue,
                            ),
                            StatusPill(
                              label: 'Ambulance: ${snap.ambulanceState ?? "NOT_REQUESTED"}',
                              icon: Icons.local_shipping,
                              background: colors.dangerSoft,
                              foreground: colors.dangerDark,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(height: 10),
                      Text('Case ID: ${snap.caseId}', style: Theme.of(context).textTheme.bodySmall),
                      if (snap.dispatchId != null)
                        Text(
                          'Dispatch ID: ${snap.dispatchId} · Annotation Rev: ${snap.latestAnnotationRev ?? 0}',
                          style: Theme.of(context).textTheme.bodySmall,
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
                            icon: const ExcludeSemantics(child: Icon(Icons.share)),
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
                ),
              ],
            ),
    );
  }

  Widget _buildPublicCard(AarogyaSemanticColors colors) {
    return SectionCard(
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          SectionHeading('Public Rotating Emergency QR Card', style: Theme.of(context).textTheme.titleLarge),
          const SizedBox(height: 6),
          Text(
            'Exposes ONLY patient-selected blood group, severe allergies, high-alert meds, implants & ICE masked contacts — never clinical documents.',
            style: Theme.of(context).textTheme.bodySmall,
          ),
          const SizedBox(height: 10),
          TextField(
            controller: _qrTokenCtrl,
            autofillHints: const <String>[AutofillHints.oneTimeCode],
            textInputAction: TextInputAction.done,
            decoration: const InputDecoration(
              labelText: 'Rotating QR Token',
              hintText: 'Generate or paste rotating token',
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
              child: SectionCard(
                tintColor: colors.dangerSoft,
                borderColor: colors.dangerDark,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    StatusPill(
                      label: 'Verified Emergency Card',
                      icon: Icons.verified_user_outlined,
                      background: Colors.white,
                      foreground: colors.dangerDark,
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'Blood Group: ${_publicCard!.bloodGroup ?? "Unspecified"}',
                      style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 16),
                    ),
                    const SizedBox(height: 6),
                    Text('Severe Allergies: ${_publicCard!.severeAllergies.join(", ")}'),
                    Text('High-Alert Meds: ${_publicCard!.highAlertMeds.join(", ")}'),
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
      ),
    );
  }
}
