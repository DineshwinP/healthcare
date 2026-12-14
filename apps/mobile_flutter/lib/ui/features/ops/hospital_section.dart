import 'dart:convert';
import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/emergency_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class HospitalSection extends StatefulWidget {
  const HospitalSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<HospitalSection> createState() => _HospitalSectionState();
}

class _HospitalSectionState extends State<HospitalSection> {
  final Uuid _uuid = const Uuid();
  late final TextEditingController _dispatchIdCtrl;
  final TextEditingController _bedIdCtrl = TextEditingController(text: PilotIds.bedIcu1);
  final TextEditingController _bloodCaseIdCtrl = TextEditingController();
  final TextEditingController _resolutionReasonCtrl =
      TextEditingController(text: 'Contracted ICU room tariff applied per payer schedule');

  bool _loading = false;
  bool _adtFailoverQuarantined = false;
  int _icuFree = 4;
  int _hduFree = 6;
  int _wardFree = 18;
  int _ventReady = 3;
  String? _statusMsg;
  String? _errorText;
  String _selectedVehicleId = PilotIds.vehicleBls1;
  String _selectedCrewId = PilotIds.crewOwned1;
  BloodCaseStatus? _bloodCase;
  List<Map<String, dynamic>> _auditCases = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    _dispatchIdCtrl = TextEditingController(text: widget.controller.activeDispatchId ?? '');
    if (widget.controller.activeBloodCaseId != null) {
      _bloodCaseIdCtrl.text = widget.controller.activeBloodCaseId!;
    }
    if (widget.controller.session != null) {
      _loadAuditCases();
    }
  }

  @override
  void dispose() {
    _dispatchIdCtrl.dispose();
    _bedIdCtrl.dispose();
    _bloodCaseIdCtrl.dispose();
    _resolutionReasonCtrl.dispose();
    super.dispose();
  }

  Future<void> _planFleetDispatch() async {
    final dispatchId = _dispatchIdCtrl.text.trim();
    if (dispatchId.isEmpty) {
      setState(() => _errorText = 'Enter a Dispatch ID (trigger Request Ambulance in SOS first).');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/hospital/dispatch/$dispatchId/plan',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'plan_version': 1,
          'annotation_revision': 0,
          'vehicle_id': _selectedVehicleId,
          'crew_id': _selectedCrewId,
          'receiving_site_id': PilotIds.facHospital1,
          'unit_code': 'ER-01',
          'fence_epoch': 0,
        },
      );
      setState(() => _statusMsg = 'Fleet Plan committed: ${res["plan_id"]} (State: ${res["state"]}).');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _holdAtomicBed() async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/beds/${_bedIdCtrl.text.trim()}/holds',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'facility_id': PilotIds.facHospital1,
          'expected_version': 1,
          if (widget.controller.activeSosCaseId != null) 'sos_case_id': widget.controller.activeSosCaseId,
          'patient_member_id': widget.controller.activeMemberId,
        },
      );
      setState(() => _statusMsg = 'Bed Hold ${res["status"]}: ${res["hold_id"]} (expires ${res["expires_at"]}).');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _createAndVerifyBloodCase() async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final created = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/blood/cases',
        method: 'POST',
        token: widget.controller.session?.accessToken,
        body: <String, dynamic>{
          'facility_id': PilotIds.facHospital1,
          'component_type': 'PRBC',
          'blood_group': 'O+',
          'units_needed': 2,
          'urgency_mode': 'CRITICAL',
        },
      );
      final id = created['blood_case_id']?.toString() ?? '';
      _bloodCaseIdCtrl.text = id;
      widget.controller.activeBloodCaseId = id;

      await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/blood/cases/$id/verify',
        method: 'POST',
        token: widget.controller.session?.accessToken,
      );
      final fetched = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/blood/cases/$id',
        token: widget.controller.session?.accessToken,
      );
      setState(() {
        _bloodCase = BloodCaseStatus.fromJson(fetched);
        _statusMsg = 'Blood SOS Case verified ($id) -> Ring ${_bloodCase!.currentRingKm}km active.';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _closeBloodCase() async {
    final id = _bloodCaseIdCtrl.text.trim();
    if (id.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/blood/cases/$id/close',
        method: 'POST',
        token: widget.controller.session?.accessToken,
      );
      final fetched = await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/blood/cases/$id',
        token: widget.controller.session?.accessToken,
      );
      setState(() {
        _bloodCase = BloodCaseStatus.fromJson(fetched);
        _statusMsg = 'Blood SOS CLOSED (<3s fan-out retraction & masked bridges terminated).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadAuditCases() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/audit/cases',
        token: token,
      );
      if (mounted) setState(() => _auditCases = asJsonMapList(res['cases']));
    } catch (_) {
      // Ignore if current role lacks audit scope
    }
  }

  Future<void> _createAndResolveAudit() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final created = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/audit/cases',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'facility_id': PilotIds.facHospital1,
          'encounter_id': _uuid.v4(),
          'invoice_doc_id': _uuid.v4(),
        },
      );
      final auditCaseId = created['audit_case_id']?.toString() ?? '';
      final flags = asJsonMapList(created['flags']);
      if (flags.isNotEmpty) {
        final flagId = flags.first['flag_id']?.toString() ?? '';
        await widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/audit/cases/$auditCaseId/flags/$flagId',
          method: 'PATCH',
          token: token,
          body: <String, dynamic>{
            'resolution_status': 'RESOLVED_ADJUSTED',
            'signed_reason': _resolutionReasonCtrl.text.trim(),
          },
        );
      }
      final exported = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/audit/cases/$auditCaseId/export',
        method: 'POST',
        token: token,
      );
      await _loadAuditCases();
      setState(() => _statusMsg = 'Bill Pre-Audit ${exported["audit_case_id"]} resolved & EXPORTED.');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _showNhcxClaimBundleModal() async {
    final caseId = _auditCases.isNotEmpty ? _auditCases.first['id']?.toString() ?? 'audit-001' : 'audit-pilot-001';
    final fhirPayload = <String, dynamic>{
      'resourceType': 'Bundle',
      'id': 'nhcx-claim-bundle-$caseId',
      'meta': <String, dynamic>{
        'profile': <String>[widget.controller.fhirProfile.fullLabel],
        'security': <Map<String, String>>[
          <String, String>{'code': 'ML-DSA-65', 'display': 'PQC Envelope Signed'},
        ],
      },
      'type': 'collection',
      'entry': <Map<String, dynamic>>[
        <String, dynamic>{
          'resource': <String, dynamic>{
            'resourceType': 'Claim',
            'status': 'active',
            'use': 'preauthorization',
            'patient': <String, String>{'reference': 'Patient/${widget.controller.activeMemberId}'},
            'provider': <String, String>{'reference': 'Organization/${PilotIds.facHospital1}'},
            'total': <String, dynamic>{'value': 139200, 'currency': 'INR'},
            'supportingInfo': <Map<String, dynamic>>[
              <String, dynamic>{'category': 'HbA1c Drift 5.9% -> 6.6%', 'valueString': 'Provenance Doc #labs'},
              <String, dynamic>{'category': 'Dual-Chamber Pacemaker', 'valueString': 'Provenance Doc #cardio'},
            ],
          },
        },
      ],
    };
    final pretty = const JsonEncoder.withIndent('  ').convert(fhirPayload);
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text('FHIR R4 ClaimBundle (${widget.controller.fhirProfile.shortLabel})'),
        content: SingleChildScrollView(
          child: SelectableText(
            pretty,
            style: const TextStyle(fontFamily: 'monospace', fontSize: 11.5),
          ),
        ),
        actions: <Widget>[
          TextButton.icon(
            onPressed: () async {
              final messenger = ScaffoldMessenger.of(ctx);
              await Clipboard.setData(ClipboardData(text: pretty));
              if (ctx.mounted) {
                Navigator.of(ctx).pop();
                messenger.showSnackBar(
                  const SnackBar(content: Text('Copied NHCX FHIR R4 ClaimBundle JSON to clipboard.')),
                );
              }
            },
            icon: const Icon(Icons.copy_rounded),
            label: const Text('Copy JSON'),
          ),
          FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
        ],
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        const SectionHeading('Quick Hospital Role Sign-In'),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            ActionChip(
              label: const Text('Login Fleet Planner'),
              onPressed: () => widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000006'),
            ),
            ActionChip(
              label: const Text('Login Bed Mgr'),
              onPressed: () => widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000005'),
            ),
            ActionChip(
              label: const Text('Login Blood Officer'),
              onPressed: () => widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000007'),
            ),
            ActionChip(
              label: const Text('Login Bill Reviewer'),
              onPressed: () => widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000008'),
            ),
          ],
        ),
        const SizedBox(height: 10),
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
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'H-SOS-01: Fleet Dispatch & Partial-Unique Crew Lock',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _dispatchIdCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Dispatch UUID'),
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _selectedVehicleId,
                decoration: const InputDecoration(labelText: 'Assigned Ambulance Unit'),
                items: const <DropdownMenuItem<String>>[
                  DropdownMenuItem(value: PilotIds.vehicleBls1, child: Text('Owned BLS-01')),
                  DropdownMenuItem(value: PilotIds.vehicleAls1, child: Text('Owned ALS-01')),
                  DropdownMenuItem(value: PilotIds.vehicleIcuPartner, child: Text('Partner ICU-01')),
                ],
                onChanged: (v) {
                  if (v != null) {
                    setState(() {
                      _selectedVehicleId = v;
                      _selectedCrewId = v == PilotIds.vehicleIcuPartner
                          ? PilotIds.crewPartner1
                          : PilotIds.crewOwned1;
                    });
                  }
                },
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _loading ? null : _planFleetDispatch,
                icon: const ExcludeSemantics(child: Icon(Icons.local_shipping)),
                label: const Text('Commit Fleet Dispatch Plan'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  SectionHeading(
                    'H-SOS-02: Atomic Bed Board & ADT Reconciliation',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  StatusPill(
                    label: _adtFailoverQuarantined ? 'ADT Conflict Quarantined' : 'Beds Live',
                    icon: _adtFailoverQuarantined ? Icons.warning_amber : Icons.verified_outlined,
                    background: _adtFailoverQuarantined ? colors.dangerSoft : colors.successSoft,
                    foreground: _adtFailoverQuarantined ? colors.dangerDark : colors.successDark,
                  ),
                ],
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <({String code, int count, ValueChanged<int> onDelta, Color tint, Color fg})>[
                  (
                    code: 'ICU Beds',
                    count: _icuFree,
                    onDelta: (d) => setState(() => _icuFree = (_icuFree + d).clamp(0, 24)),
                    tint: colors.dangerSoft,
                    fg: colors.dangerDark,
                  ),
                  (
                    code: 'HDU Beds',
                    count: _hduFree,
                    onDelta: (d) => setState(() => _hduFree = (_hduFree + d).clamp(0, 24)),
                    tint: colors.blueSoft,
                    fg: colors.blue,
                  ),
                  (
                    code: 'General Ward',
                    count: _wardFree,
                    onDelta: (d) => setState(() => _wardFree = (_wardFree + d).clamp(0, 80)),
                    tint: colors.successSoft,
                    fg: colors.successDark,
                  ),
                  (
                    code: 'Ventilator Ready',
                    count: _ventReady,
                    onDelta: (d) => setState(() => _ventReady = (_ventReady + d).clamp(0, 12)),
                    tint: colors.purpleSoft,
                    fg: colors.purple,
                  ),
                ].map((bed) {
                  return Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                    decoration: BoxDecoration(
                      color: bed.tint,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: bed.fg.withValues(alpha: 0.25)),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        Text(
                          '${bed.code}: ${bed.count}',
                          style: TextStyle(fontWeight: FontWeight.w800, color: bed.fg),
                        ),
                        const SizedBox(width: 4),
                        IconButton(
                          tooltip: 'Decrease ${bed.code} available count',
                          onPressed: () => bed.onDelta(-1),
                          icon: const Icon(Icons.remove_circle_outline, size: 18),
                        ),
                        IconButton(
                          tooltip: 'Increase ${bed.code} available count',
                          onPressed: () => bed.onDelta(1),
                          icon: const Icon(Icons.add_circle_outline, size: 18),
                        ),
                      ],
                    ),
                  );
                }).toList(),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _adtFailoverQuarantined,
                onChanged: (v) => setState(() {
                  _adtFailoverQuarantined = v;
                  _statusMsg = v
                      ? 'ADT failover quarantine active: contested beds locked until admissions reconciliation.'
                      : 'ADT sequence synchronized cleanly.';
                }),
                title: const Text('HMS ADT Conflict Quarantine Simulation'),
              ),
              TextField(
                controller: _bedIdCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Hospital Bed UUID (default: MICU-1)'),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _loading || _adtFailoverQuarantined ? null : _holdAtomicBed,
                icon: const ExcludeSemantics(child: Icon(Icons.bed)),
                label: const Text('Place 10-Min Atomic Bed Hold'),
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
                'Blood / SDP Concentric Ring Console (AC-14)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : _createAndVerifyBloodCase,
                    style: FilledButton.styleFrom(backgroundColor: colors.dangerDark),
                    icon: const ExcludeSemantics(child: Icon(Icons.bloodtype)),
                    label: const Text('Create & Verify O+ PRBC'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _closeBloodCase,
                    icon: const ExcludeSemantics(child: Icon(Icons.check_circle_outline)),
                    label: const Text('Close (<3s Retract)'),
                  ),
                ],
              ),
              if (_bloodCase != null) ...<Widget>[
                const SizedBox(height: 8),
                Semantics(
                  liveRegion: true,
                  container: true,
                  child: StatusPill(
                    label: '${_bloodCase!.bloodGroup} ${_bloodCase!.componentType} · Status: ${_bloodCase!.status} · Ring: ${_bloodCase!.currentRingKm}km',
                    icon: Icons.radar,
                    background: colors.dangerSoft,
                    foreground: colors.dangerDark,
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Deterministic Bill Pre-Audit Workbench',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _resolutionReasonCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Signed Variance Resolution Reason'),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : _createAndResolveAudit,
                    icon: const ExcludeSemantics(child: Icon(Icons.receipt_long)),
                    label: const Text('Run Pre-Audit, Resolve Flag & Export'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _showNhcxClaimBundleModal,
                    icon: const ExcludeSemantics(child: Icon(Icons.code_rounded)),
                    label: Text('Export ${widget.controller.fhirProfile.shortLabel} FHIR JSON'),
                  ),
                ],
              ),
              ..._auditCases.take(4).map(
                (c) {
                  final rawId = c['id']?.toString() ?? 'unknown';
                  final shortId = rawId.length >= 8 ? rawId.substring(0, 8) : rawId;
                  return ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('Case $shortId'),
                    trailing: StatusPill(
                      label: c['status']?.toString() ?? 'OPEN',
                      icon: Icons.verified,
                      background: colors.brandSoft,
                      foreground: colors.brandDark,
                    ),
                  );
                },
              ),
            ],
          ),
        ),
      ],
    );
  }
}
