import 'dart:async';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/ws_service.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class ClinicianSection extends StatefulWidget {
  const ClinicianSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<ClinicianSection> createState() => _ClinicianSectionState();
}

class _ClinicianSectionState extends State<ClinicianSection> {
  final Uuid _uuid = const Uuid();
  late final TextEditingController _caseIdCtrl;
  late final TextEditingController _attemptIdCtrl;
  final TextEditingController _saltCtrl = TextEditingController(text: 'NFI-MET-500');
  final TextEditingController _brandCtrl = TextEditingController(text: 'Glycomet 500 SR');

  int _attemptVersion = 1;
  int _priorRevision = 0;
  String _upgradeFleet = 'ICU';
  String _specialty = 'all';
  bool _isLoop4BMode = true;
  bool _twinRevoked = false;
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  String? _twinBrief;
  DoctorBriefData? _doctorBrief;
  String? _signedErxId;
  ReconnectingWsSubscription? _consentWs;

  @override
  void initState() {
    super.initState();
    _caseIdCtrl = TextEditingController(text: widget.controller.activeSosCaseId ?? '');
    _attemptIdCtrl = TextEditingController(text: widget.controller.activeAttemptId ?? '');
    _attemptVersion = widget.controller.activeAttemptVersion;
    _subscribeConsentWs();
  }

  void _subscribeConsentWs() {
    _consentWs?.dispose();
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    _consentWs = ReconnectingWsSubscription(
      target: ApiTarget.core,
      channel: 'twin:${widget.controller.activeMemberId}',
      subjectMemberId: widget.controller.activeMemberId,
      token: token,
      apiClient: widget.controller.apiClient,
      onFrame: (_) {},
      onSnapshotRequired: (_) {},
      onRevokeClear: () {
        if (!mounted) return;
        setState(() {
          _twinRevoked = true;
          _twinBrief = null;
          _doctorBrief = null;
          _statusMsg = 'REVOKE_CLEAR: Patient revoked Twin consent. Brief cleared immediately.';
        });
      },
    )..connect();
  }

  @override
  void dispose() {
    _consentWs?.dispose();
    _caseIdCtrl.dispose();
    _attemptIdCtrl.dispose();
    _saltCtrl.dispose();
    _brandCtrl.dispose();
    super.dispose();
  }

  Future<void> _respondAttempt(String action) async {
    final caseId = _caseIdCtrl.text.trim();
    final attemptId = _attemptIdCtrl.text.trim();
    if (caseId.isEmpty || attemptId.isEmpty) {
      setState(() => _errorText = 'Enter Case ID and Attempt ID (or trigger Alert Specialist in SOS first).');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/doctor-response',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'attempt_id': attemptId,
          'attempt_version': _attemptVersion,
          'action': action,
        },
      );
      setState(() => _statusMsg = 'Doctor $action completed -> ${res["status"]} (case version ${res["case_version"] ?? "-"})');
      widget.controller.announce('Clinician $action processed');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _requestConsentShare() async {
    final caseId = _caseIdCtrl.text.trim();
    if (caseId.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/consent-share',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'mode': 'REQUEST',
          'categories': <String>['MEDICATIONS', 'ALLERGIES', 'LABS'],
        },
      );
      setState(() => _statusMsg = 'Consent share REQUESTED from patient/proxy (clinician cannot self-grant).');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _readTwinBrief({String? specialtyOverride}) async {
    final targetSpec = specialtyOverride ?? _specialty;
    setState(() {
      _specialty = targetSpec;
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/doctor-brief?member_id=${widget.controller.activeMemberId}&specialty=$targetSpec',
        token: widget.controller.session?.accessToken,
        memberScoped: true,
      );
      final parsed = DoctorBriefData.fromJson(res);
      if (!mounted) return;
      setState(() {
        _twinRevoked = false;
        _doctorBrief = parsed;
        _twinBrief = 'Member: ${parsed.memberName} · Grant: ${parsed.grantId ?? "SELF"} · ${parsed.modelVersion}';
      });
    } on Object catch (e) {
      if (!mounted) return;
      setState(() {
        _twinRevoked = true;
        _twinBrief = null;
        _doctorBrief = null;
        _errorText = e.toString();
      });
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _inspectCitationProof(String docId) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _loading = true);
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/documents/$docId/download',
        token: token,
        memberScoped: true,
      );
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (ctx) => AlertDialog(
          title: Text('Source Citation Proof · ${res["title"] ?? "Record"}'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('MIME: ${res["mime_type"]} · Date: ${res["document_date"] ?? "-"}',
                    style: Theme.of(context).textTheme.bodySmall),
                const SizedBox(height: 6),
                SelectableText(
                  'SHA-256 Digest: ${res["verified_sha256"] ?? res["content_sha256"] ?? "-"}',
                  style: const TextStyle(fontFamily: 'monospace', fontSize: 11),
                ),
                const Divider(height: 16),
                if (res['text_preview'] != null)
                  Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: AarogyaTokens.bgSubtle,
                      borderRadius: BorderRadius.circular(10),
                    ),
                    child: SelectableText(res['text_preview'].toString()),
                  )
                else
                  const Text('Decrypted verified source via per-record AES-256-GCM DEK (INV-08 Grant Audited).'),
              ],
            ),
          ),
          actions: <Widget>[
            FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
          ],
        ),
      );
    } on ApiException catch (err) {
      if (mounted) setState(() => _errorText = err.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _signAmbulanceUpgrade() async {
    final caseId = _caseIdCtrl.text.trim();
    if (caseId.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    final nextRev = _priorRevision + 1;
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/sos/cases/$caseId/ambulance',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'actor_kind': 'CLINICIAN',
          'revision': nextRev,
          'prior_revision': _priorRevision,
          'fleet_class': _upgradeFleet,
          'equipment': <String>['OXYGEN', 'DEFIB', 'VENTILATOR'],
          'acuity': 'CRITICAL_STEMI',
          'notes': 'Signed upgrade from clinician dashboard',
          'destination_hospital_id': PilotIds.facHospital1,
          'unit_code': 'CCU-01',
          'signature_ref': _signedErxId ?? 'ML-DSA-65:${_uuid.v4()}',
          'signed_at': DateTime.now().toUtc().toIso8601String(),
        },
      );
      setState(() {
        _priorRevision = nextRev;
        _statusMsg = 'Signed transport upgrade revision #$nextRev ($_upgradeFleet).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _publishSignedErx() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/encounters/${_uuid.v4()}/erx',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'practitioner_role_id': PilotIds.practRole1,
          'nfi_salt_code': _saltCtrl.text.trim(),
          'brand_name': _brandCtrl.text.trim(),
          'strength': '500mg',
          'form': 'TABLET',
          'dose_value': 1,
          'dose_unit': 'tablet',
          'route': 'ORAL',
          'frequency_code': 'BD',
          'meal_timing': 'AFTER_MEAL',
          'schedule_times': <String>['08:00', '20:00'],
          'schedule_timezone': 'Asia/Kolkata',
          'active_start': DateTime.now().toIso8601String().substring(0, 10),
          'is_prn': false,
          'is_emergency_loop_4b': _isLoop4BMode,
        },
      );
      setState(() {
        _signedErxId = res['signature_id']?.toString();
        _statusMsg = 'Signed ML-DSA-65 e-Rx Order: ${res["medication_order_id"]} (Rx v${res["rx_version"]}).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        QuickRoleAuthCard(
          controller: widget.controller,
          roleLabel: 'Clinician Lead #1 (MFA)',
          phone: '+919848000003',
          onSignedIn: _subscribeConsentWs,
        ),
        const SizedBox(height: 12),
        if (_statusMsg != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Semantics(
              liveRegion: true,
              container: true,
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
        SectionCard(
          tintColor: _caseIdCtrl.text.trim().isNotEmpty ? colors.dangerSoft : Colors.white,
          borderColor: _caseIdCtrl.text.trim().isNotEmpty ? colors.dangerDark : null,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  LivePulseDot(
                    color: _caseIdCtrl.text.trim().isNotEmpty ? colors.danger : colors.brandDark,
                    size: 9,
                  ),
                  SectionHeading(
                    'D-SOS-01 / 02: Loop 4B Interrupt, CAS Accept & Upgrade',
                    key: const Key('clinician_loop4b_heading'),
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _caseIdCtrl,
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(labelText: 'SOS Case UUID'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _attemptIdCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Attempt UUID'),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : () => _respondAttempt('ACCEPT'),
                    icon: const ExcludeSemantics(child: Icon(Icons.check_circle)),
                    label: const Text('CAS Accept Lead'),
                  ),
                  FilledButton.icon(
                    onPressed: _loading ? null : () => _respondAttempt('JOIN'),
                    style: FilledButton.styleFrom(backgroundColor: colors.blue),
                    icon: const ExcludeSemantics(child: Icon(Icons.video_call)),
                    label: const Text('Join LiveKit'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : () => _respondAttempt('DECLINE'),
                    icon: ExcludeSemantics(child: Icon(Icons.close, color: colors.dangerDark)),
                    label: const Text('Decline (+Cascade)'),
                  ),
                ],
              ),
              const Divider(height: 24),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _requestConsentShare,
                    icon: const ExcludeSemantics(child: Icon(Icons.lock_open)),
                    label: const Text('Request Twin Share'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _readTwinBrief,
                    icon: const ExcludeSemantics(child: Icon(Icons.summarize)),
                    label: const Text('Read 60s Brief'),
                  ),
                ],
              ),
              if (_twinRevoked)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Semantics(
                    liveRegion: true,
                    container: true,
                    child: StatusPill(
                      label: 'Consent Revoked / Missing -> Brief Hidden',
                      icon: Icons.visibility_off,
                      background: colors.dangerSoft,
                      foreground: colors.dangerDark,
                    ),
                  ),
                ),
              if (_twinBrief != null)
                Padding(
                  padding: const EdgeInsets.only(top: 8),
                  child: Semantics(
                    liveRegion: true,
                    child: Text(_twinBrief!, style: const TextStyle(fontWeight: FontWeight.w700)),
                  ),
                ),
              if (_doctorBrief != null && !_twinRevoked) ...<Widget>[
                const SizedBox(height: 12),
                Text(
                  'MedGemma 2 Specialty Brief Filter:',
                  style: Theme.of(context).textTheme.labelMedium?.copyWith(fontWeight: FontWeight.w800),
                ),
                const SizedBox(height: 6),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: const <({String code, String label})>[
                      (code: 'all', label: 'All (60s)'),
                      (code: 'orthopedics', label: 'Orthopedics'),
                      (code: 'cardiology', label: 'Cardiology'),
                      (code: 'general', label: 'General Med'),
                      (code: 'emergency', label: 'Emergency'),
                    ]
                        .map(
                          (sp) => Padding(
                            padding: const EdgeInsets.only(right: 6),
                            child: ChoiceChip(
                              label: Text(sp.label),
                              selected: _specialty == sp.code,
                              onSelected: (_) => _readTwinBrief(specialtyOverride: sp.code),
                            ),
                          ),
                        )
                        .toList(),
                  ),
                ),
                const SizedBox(height: 10),
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: colors.bgSubtle,
                    borderRadius: BorderRadius.circular(14),
                    border: Border.all(color: colors.brand),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: Text(
                              '${_doctorBrief!.memberName} · Blood: ${_doctorBrief!.bloodGroup ?? "?"}',
                              style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                            ),
                          ),
                          StatusPill(
                            label: _doctorBrief!.inferenceBackend,
                            icon: Icons.auto_awesome_rounded,
                            background: colors.purpleSoft,
                            foreground: colors.purple,
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        _doctorBrief!.synthesisSummary,
                        style: const TextStyle(height: 1.4, fontWeight: FontWeight.w600),
                      ),
                      if (_doctorBrief!.criticalWarnings.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 8),
                        ..._doctorBrief!.criticalWarnings.map(
                          (w) => Container(
                            width: double.infinity,
                            margin: const EdgeInsets.only(bottom: 4),
                            padding: const EdgeInsets.all(8),
                            decoration: BoxDecoration(
                              color: colors.dangerSoft,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: colors.danger),
                            ),
                            child: Text(
                              w,
                              style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w800, color: colors.dangerDark),
                            ),
                          ),
                        ),
                      ],
                      if (_doctorBrief!.biomarkerDeltas.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 8),
                        const Text('12-Month Biomarker Deltas (Click to inspect source):',
                            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                        const SizedBox(height: 4),
                        ..._doctorBrief!.biomarkerDeltas.map(
                          (b) => Padding(
                            padding: const EdgeInsets.only(bottom: 4),
                            child: Wrap(
                              spacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: <Widget>[
                                Text('${b.label}: ${b.deltaLabel}', style: Theme.of(context).textTheme.bodySmall),
                                if (b.docId != null)
                                  ActionChip(
                                    label: Text('[Doc #${b.docId!.substring(0, 6)}]'),
                                    onPressed: () => _inspectCitationProof(b.docId!),
                                  ),
                              ],
                            ),
                          ),
                        ),
                      ],
                      if (_doctorBrief!.sharedDocuments.isNotEmpty) ...<Widget>[
                        const SizedBox(height: 8),
                        const Text('Patient-Shared Records:',
                            style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5)),
                        const SizedBox(height: 4),
                        Wrap(
                          spacing: 6,
                          runSpacing: 6,
                          children: _doctorBrief!.sharedDocuments
                              .map(
                                (d) => ActionChip(
                                  avatar: const Icon(Icons.description_outlined, size: 16),
                                  label: Text(d.title),
                                  onPressed: () => _inspectCitationProof(d.id),
                                ),
                              )
                              .toList(),
                        ),
                      ],
                    ],
                  ),
                ),
              ],
              const Divider(height: 24),
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _upgradeFleet,
                decoration: const InputDecoration(labelText: 'Upgrade Fleet Class (Append-Only Revision)'),
                items: const <DropdownMenuItem<String>>[
                  DropdownMenuItem(value: 'ALS', child: Text('ALS')),
                  DropdownMenuItem(value: 'ICU', child: Text('ICU')),
                  DropdownMenuItem(value: 'CARDIAC', child: Text('CARDIAC (Distinct Capability)')),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _upgradeFleet = v);
                },
              ),
              const SizedBox(height: 8),
              FilledButton.icon(
                onPressed: _loading ? null : _signAmbulanceUpgrade,
                icon: const ExcludeSemantics(child: Icon(Icons.upgrade)),
                label: Text('Sign Revision #${_priorRevision + 1} Transport Upgrade'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Non-Emergency ML-DSA-65 e-Rx Publisher',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _isLoop4BMode,
                onChanged: (v) => setState(() => _isLoop4BMode = v),
                title: const Text('Emergency Loop 4B Encounter Flag'),
                subtitle: const Text('Hard-blocked (403) when ON — toggle OFF for non-emergency OPD e-Rx'),
              ),
              TextField(
                controller: _saltCtrl,
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(labelText: 'NFI-2026 Salt'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _brandCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Brand Name'),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _loading ? null : _publishSignedErx,
                icon: const ExcludeSemantics(child: Icon(Icons.draw)),
                label: const Text('Sign & Publish ML-DSA-65 e-Rx'),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
