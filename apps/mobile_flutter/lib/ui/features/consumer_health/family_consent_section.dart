import 'dart:async';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class FamilyConsentSection extends StatefulWidget {
  const FamilyConsentSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<FamilyConsentSection> createState() => _FamilyConsentSectionState();
}

class _FamilyConsentSectionState extends State<FamilyConsentSection> {
  final TextEditingController _nameCtrl = TextEditingController(text: 'Aarav Child');
  final TextEditingController _dobCtrl = TextEditingController(text: '2016-04-10');
  final TextEditingController _companionNameCtrl = TextEditingController(text: 'Suresh (Uncle / Companion)');
  bool _withGuardianProof = true;
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  List<Map<String, dynamic>> _grants = <Map<String, dynamic>>[];

  List<DuplicateSaltAlertModel> _duplicateSalts = const <DuplicateSaltAlertModel>[];
  List<CaregiverReviewFlag> _flags = const <CaregiverReviewFlag>[];
  List<Map<String, dynamic>> _refillMeds = const <Map<String, dynamic>>[];
  int _pillTaken = 0;
  int _pillTotal = 0;
  bool _caregiverViewBlocked = false;

  bool _companionAllowBrief = true;
  bool _companionAllowUpload = true;
  DateTime? _companionExpiresAt;
  String? _companionTokenCode;
  Timer? _companionTimer;

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null && widget.controller.isOnline) {
      Future<void>.microtask(_loadGrants);
    }
  }

  @override
  void didUpdateWidget(covariant FamilyConsentSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller.memberCacheEpoch != widget.controller.memberCacheEpoch ||
        oldWidget.controller.session?.userId != widget.controller.session?.userId) {
      _duplicateSalts = const <DuplicateSaltAlertModel>[];
      _flags = const <CaregiverReviewFlag>[];
      _refillMeds = const <Map<String, dynamic>>[];
      _caregiverViewBlocked = false;
      _companionExpiresAt = null;
      _companionTokenCode = null;
      if (widget.controller.session != null && widget.controller.isOnline) {
        _loadGrants();
      }
    }
  }

  @override
  void dispose() {
    _companionTimer?.cancel();
    _nameCtrl.dispose();
    _dobCtrl.dispose();
    _companionNameCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadGrants() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
      _caregiverViewBlocked = false;
    });
    try {
      final memberId = widget.controller.activeMemberId;
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/consent/grants?subject_member_id=$memberId',
        token: token,
        memberScoped: true,
      );
      final loadedGrants = asJsonMapList(res['grants']);
      final activeCompanion = loadedGrants.where((g) => g['purpose'] == 'VISIT_COMPANION' && g['revoked_at'] == null).toList();
      if (activeCompanion.isNotEmpty) {
        final exp = DateTime.tryParse(activeCompanion.first['expires_at']?.toString() ?? '');
        if (exp != null && exp.isAfter(DateTime.now().toUtc())) {
          _startCompanionCountdown(exp, activeCompanion.first['id']?.toString() ?? '');
        }
      }

      // Fetch duplicate salt collisions, remote pillbox/refills & caregiver flags (403 cleanly handled under INV-08)
      try {
        final summaryRes = await Future.wait<Map<String, dynamic>>(<Future<Map<String, dynamic>>>[
          widget.controller.apiClient.requestJson(
            ApiTarget.core,
            '/v2/twin/patient-brief?member_id=$memberId&locale=${widget.controller.localeCode}',
            token: token,
            memberScoped: true,
          ),
          widget.controller.apiClient.requestJson(
            ApiTarget.core,
            '/v2/refills/member-summary?member_id=$memberId',
            token: token,
            memberScoped: true,
          ),
          widget.controller.apiClient.requestJson(
            ApiTarget.core,
            '/v2/twin/flags?member_id=$memberId',
            token: token,
            memberScoped: true,
          ),
        ]);
        final brief = PatientBriefData.fromJson(summaryRes[0]);
        if (mounted) {
          _duplicateSalts = brief.duplicateSaltAlerts;
          _pillTaken = brief.pillTaken;
          _pillTotal = brief.pillTotal;
          _refillMeds = asJsonMapList(summaryRes[1]['medications']);
          _flags = asJsonMapList(summaryRes[2]['flags']).map(CaregiverReviewFlag.fromJson).toList();
        }
      } on ApiException catch (e) {
        if (e.status == 403 && mounted) {
          _caregiverViewBlocked = true;
        }
      }

      if (mounted) setState(() => _grants = loadedGrants);
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  void _startCompanionCountdown(DateTime expiresAt, String grantId) {
    _companionExpiresAt = expiresAt;
    _companionTokenCode = '#CMP-${grantId.substring(0, 6).toUpperCase()}';
    _companionTimer?.cancel();
    _companionTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted) return;
      if (_companionExpiresAt != null && DateTime.now().toUtc().isAfter(_companionExpiresAt!)) {
        _companionTimer?.cancel();
      }
      setState(() {});
    });
  }

  Future<void> _flagDuplicateSalt(DuplicateSaltAlertModel dup) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _loading = true);
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/flags',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'flag_kind': 'DUPLICATE_SALT',
          'nfi_salt_code': dup.nfiSaltCode,
          'summary':
              'Caregiver Flag (${dup.nfiSaltCode}): ${dup.genericName} prescribed twice (${dup.items.map((i) => i['brand'] ?? i['verbatimText']).take(2).join(' & ')}).',
        },
      );
      if (mounted) {
        setState(() => _statusMsg = 'Flagged duplicate ${dup.genericName} for Doctor 60s Brief review.');
        await _loadGrants();
      }
    } on ApiException catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _addMember() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
      _statusMsg = null;
    });
    try {
      String? proofRef;
      if (_withGuardianProof) {
        final proof = await widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v1/consent/guardian-verify',
          method: 'POST',
          token: token,
          body: <String, dynamic>{
            'family_id': widget.controller.activeMember.familyId,
            'provider': 'DIGILOCKER',
            'verification_token': 'DIGI_guardian_proof_token_v1',
          },
        );
        proofRef = proof['proof_ref']?.toString();
      }

      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/family/members',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'family_id': widget.controller.activeMember.familyId,
          'full_name': _nameCtrl.text.trim(),
          'aliases': <String>[],
          'dob': _dobCtrl.text.trim(),
          'dob_precision': 'EXACT',
          'relationship': 'CHILD',
          'care_timezone': 'Asia/Kolkata',
          'guardian_proof_ref': ?proofRef,
        },
      );
      await widget.controller.refreshFamilyMembers();
      setState(() => _statusMsg = 'Family member added & tracking_disabled=true enforced for minors.');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _createGrant({required bool isNominee, required bool isCompanion}) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/consent/grants',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'subject_member_id': widget.controller.activeMemberId,
          'grantee_actor_id': PilotIds.userCaregiver,
          'purpose': isNominee
              ? 'DPDP_NOMINEE'
              : (isCompanion ? 'VISIT_COMPANION' : 'FAMILY_CARE'),
          'scopes': isCompanion
              ? <String>['VISIT_COMPANION', if (_companionAllowBrief) 'VIEW']
              : <String>['VIEW', 'REMINDERS'],
          'expires_at': DateTime.now()
              .toUtc()
              .add(Duration(hours: isCompanion ? 1 : 720))
              .toIso8601String(),
          'notice_version': 'dpdp-2026-v1',
          'is_dormant_nominee': isNominee,
        },
      );
      setState(() => _statusMsg = isNominee
          ? 'Dormant DPDP §14 Nominee signed with SLH-DSA (requires 2 Governance approvers).'
          : (isCompanion
              ? '1-Hour Visit Companion QR Pass issued for ${_companionNameCtrl.text.trim()}.'
              : 'Caregiver grant issued.'));
      await _loadGrants();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _revokeGrant(String grantId) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/consent/grants/$grantId',
        method: 'DELETE',
        token: token,
      );
      widget.controller.clearOnConsentRevoke();
      await _loadGrants();
      setState(() => _statusMsg = 'Grant revoked & live WebSocket/read tokens invalidated (403).');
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
          roleLabel: 'Patient / Caregiver',
          phone: '+919848000001',
          onSignedIn: _loadGrants,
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
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Family Roster (Max 6 Dependents · Minor DigiLocker Gate)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              ...widget.controller.members.map(
                (m) {
                  final selected = m.id == widget.controller.activeMemberId;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: SectionCard(
                      padding: const EdgeInsets.all(12),
                      tintColor: selected ? colors.brandSoft : colors.bgSubtle,
                      borderColor: selected ? colors.brandDark : null,
                      onTap: () => widget.controller.switchMember(m.id),
                      child: Row(
                        children: <Widget>[
                          ExcludeSemantics(
                            child: CircleAvatar(
                              radius: 20,
                              backgroundColor: selected ? colors.brandDark : colors.blueSoft,
                              child: Icon(
                                m.isMinor ? Icons.child_care_rounded : Icons.person_outline_rounded,
                                color: selected ? Colors.white : colors.blue,
                              ),
                            ),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Wrap(
                                  spacing: 6,
                                  runSpacing: 4,
                                  crossAxisAlignment: WrapCrossAlignment.center,
                                  children: <Widget>[
                                    Text(
                                      '${m.fullName} (${m.relationship})',
                                      style: const TextStyle(fontWeight: FontWeight.w800),
                                    ),
                                    if (selected)
                                      StatusPill(
                                        label: 'ACTIVE',
                                        icon: Icons.check_circle,
                                        background: Colors.white,
                                        foreground: colors.brandDark,
                                      ),
                                    if (m.isMinor)
                                      StatusPill(
                                        label: 'Minor · Tracking Off',
                                        icon: Icons.verified_user_rounded,
                                        background: colors.successSoft,
                                        foreground: colors.successDark,
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 2),
                                Text(
                                  'DOB: ${m.dob} · TZ: ${m.careTimezone}',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                },
              ),
              const Divider(),
              TextField(
                controller: _nameCtrl,
                autofillHints: const <String>[AutofillHints.name],
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(labelText: 'Dependent Name'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _dobCtrl,
                keyboardType: TextInputType.datetime,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'DOB (YYYY-MM-DD)'),
              ),
              SwitchListTile(
                value: _withGuardianProof,
                onChanged: (v) => setState(() => _withGuardianProof = v),
                title: const Text('Attach Verified DigiLocker Guardian Proof'),
                subtitle: const Text('Turn OFF to test minor <18 rejection (403)'),
              ),
              FilledButton.icon(
                onPressed: _loading || widget.controller.session == null ? null : _addMember,
                icon: const ExcludeSemantics(child: Icon(Icons.person_add)),
                label: const Text('Add Dependent Member'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (_caregiverViewBlocked)
          SectionCard(
            tintColor: colors.amberSoft,
            borderColor: colors.amberBorder,
            child: Row(
              children: <Widget>[
                Icon(Icons.lock_outline_rounded, color: colors.amberDark),
                const SizedBox(width: 8),
                const Expanded(
                  child: Text(
                    'Active patient consent grant required before caregiver can view Duplicate Salts or Adherence Runway (INV-08). Grant "Caregiver View" below as Patient.',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ),
          ),

        // Duplicate Generic Salt Collision Guard
        if (_duplicateSalts.isNotEmpty) ...<Widget>[
          ..._duplicateSalts.map(
            (dup) => Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: SectionCard(
                tintColor: colors.dangerSoft,
                borderColor: colors.danger,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        StatusPill(
                          label: 'DUPLICATE GENERIC SALT',
                          icon: Icons.warning_rounded,
                          background: Colors.white,
                          foreground: colors.dangerDark,
                        ),
                        const SizedBox(width: 8),
                        Expanded(
                          child: Text(
                            '${dup.genericName} (${dup.nfiSaltCode})',
                            style: const TextStyle(fontWeight: FontWeight.w800),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    ...dup.items.map(
                      (item) => Text(
                        '• ${item['brand'] ?? item['verbatimText']} — ${item['prescriber'] ?? 'Active Rx'}',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                    ),
                    const SizedBox(height: 10),
                    FilledButton.icon(
                      key: Key('flag_dup_salt_${dup.nfiSaltCode}'),
                      style: FilledButton.styleFrom(backgroundColor: colors.dangerDark),
                      onPressed: _loading ? null : () => _flagDuplicateSalt(dup),
                      icon: const ExcludeSemantics(child: Icon(Icons.flag_outlined)),
                      label: const Text('Flag for Doctor Brief Review'),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],

        // Remote Adherence & Refill Runway Command Card
        if (_refillMeds.isNotEmpty) ...<Widget>[
          SectionCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: SectionHeading(
                        'Remote Adherence & Refill Runway',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                    ),
                    StatusPill(
                      label: '$_pillTaken / $_pillTotal Today',
                      icon: Icons.medication_liquid_outlined,
                      background: colors.successSoft,
                      foreground: colors.successDark,
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                ..._refillMeds.map((m) {
                  final fc = m['forecast'] is Map ? asJsonMap(m['forecast']) : <String, dynamic>{};
                  final optDays = fc['optimisticDaysRemaining'];
                  final optUnits = fc['optimisticUnits'];
                  final lowStock = optDays is num && optDays <= 7;
                  return Container(
                    margin: const EdgeInsets.only(bottom: 8),
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: lowStock ? colors.amberSoft : colors.bgSubtle,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: lowStock ? colors.amberBorder : colors.border),
                    ),
                    child: Row(
                      children: <Widget>[
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: <Widget>[
                              Text(
                                '${m['brand_name']} (${m['strength']})',
                                style: const TextStyle(fontWeight: FontWeight.w800),
                              ),
                              Text(
                                'Remaining: ${optUnits ?? '-'} units · ${fc['status'] ?? 'OK'}',
                                style: Theme.of(context).textTheme.bodySmall,
                              ),
                            ],
                          ),
                        ),
                        StatusPill(
                          label: optDays != null ? '${optDays}d left' : 'COUNT NEEDED',
                          icon: lowStock ? Icons.schedule_rounded : Icons.inventory_2_outlined,
                          background: Colors.white,
                          foreground: lowStock ? colors.amberDark : colors.brandDark,
                        ),
                      ],
                    ),
                  );
                }),
                if (_flags.isNotEmpty) ...<Widget>[
                  const Divider(height: 14),
                  Text('Active Caregiver Review Flags (${_flags.length}):',
                      style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5)),
                  const SizedBox(height: 4),
                  ..._flags.take(3).map((fl) => Text('• ${fl.summary}', style: Theme.of(context).textTheme.bodySmall)),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        // 1-Hour Companion Visit QR Pass Builder
        SectionCard(
          tintColor: colors.blueSoft,
          borderColor: colors.blue,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading('1-Hour Visit Companion QR Pass', style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 6),
              TextField(
                controller: _companionNameCtrl,
                decoration: const InputDecoration(labelText: 'Escort / Companion Name', isDense: true),
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _companionAllowBrief,
                onChanged: (v) => setState(() => _companionAllowBrief = v ?? true),
                title: const Text('Allow 60s Doctor Brief view'),
              ),
              CheckboxListTile(
                contentPadding: EdgeInsets.zero,
                value: _companionAllowUpload,
                onChanged: (v) => setState(() => _companionAllowUpload = v ?? true),
                title: const Text('Allow uploading OPD Rx photo'),
              ),
              if (_companionExpiresAt != null && _companionExpiresAt!.isAfter(DateTime.now().toUtc())) ...<Widget>[
                Builder(
                  builder: (ctx) {
                    final rem = _companionExpiresAt!.difference(DateTime.now().toUtc());
                    final mm = rem.inMinutes.toString().padLeft(2, '0');
                    final ss = (rem.inSeconds % 60).toString().padLeft(2, '0');
                    return Container(
                      margin: const EdgeInsets.only(bottom: 10),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(14),
                        border: Border.all(color: colors.blue),
                      ),
                      child: Row(
                        children: <Widget>[
                          Container(
                            width: 56,
                            height: 56,
                            decoration: BoxDecoration(
                              color: AarogyaTokens.textPrimary,
                              borderRadius: BorderRadius.circular(8),
                            ),
                            child: const Icon(Icons.qr_code_2_rounded, color: Colors.white, size: 42),
                          ),
                          const SizedBox(width: 12),
                          Expanded(
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: <Widget>[
                                Text(
                                  'ACTIVE · $_companionTokenCode',
                                  style: TextStyle(fontWeight: FontWeight.w800, color: colors.blue),
                                ),
                                Text(
                                  'Auto-expires in $mm:$ss · Zero Billing/Vault access',
                                  style: Theme.of(context).textTheme.bodySmall,
                                ),
                              ],
                            ),
                          ),
                        ],
                      ),
                    );
                  },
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
                'Consent Grants, 1-Hour Companion & DPDP §14 Nominee',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading || widget.controller.session == null
                        ? null
                        : () => _createGrant(isNominee: false, isCompanion: false),
                    icon: const ExcludeSemantics(child: Icon(Icons.verified_user)),
                    label: const Text('Grant Caregiver View'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading || widget.controller.session == null
                        ? null
                        : () => _createGrant(isNominee: false, isCompanion: true),
                    icon: const ExcludeSemantics(child: Icon(Icons.qr_code)),
                    label: const Text('1-Hr Companion Pass'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading || widget.controller.session == null
                        ? null
                        : () => _createGrant(isNominee: true, isCompanion: false),
                    icon: const ExcludeSemantics(child: Icon(Icons.shield_outlined)),
                    label: const Text('Register DPDP §14 Nominee'),
                  ),
                ],
              ),
              const SizedBox(height: 12),
              StateBoundary(
                isLoading: _loading,
                isEmpty: _grants.isEmpty,
                errorText: _errorText,
                emptyTitle: 'No grants loaded',
                onRetry: _loadGrants,
                child: Column(
                  children: _grants.map((g) {
                    final revoked = g['revoked_at'] != null;
                    final purpose = g['purpose']?.toString() ?? 'GRANT';
                    return Padding(
                      padding: const EdgeInsets.only(bottom: 8),
                      child: SectionCard(
                        padding: const EdgeInsets.all(12),
                        tintColor: colors.bgSubtle,
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Wrap(
                              spacing: 8,
                              runSpacing: 6,
                              crossAxisAlignment: WrapCrossAlignment.center,
                              children: <Widget>[
                                Text(
                                  '$purpose · ${g['nominee_status'] ?? "NONE"}',
                                  style: const TextStyle(fontWeight: FontWeight.w800),
                                ),
                                if (revoked)
                                  StatusPill(
                                    label: 'REVOKED',
                                    icon: Icons.block,
                                    background: colors.dangerSoft,
                                    foreground: colors.dangerDark,
                                  ),
                              ],
                            ),
                            const SizedBox(height: 4),
                            Text(
                              'Scopes: ${asStringList(g['scopes']).join(", ")} · ${g['sig_algorithm']}',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                            if (!revoked) ...<Widget>[
                              const SizedBox(height: 6),
                              Semantics(
                                hint: 'Revoke $purpose consent grant immediately',
                                child: TextButton.icon(
                                  onPressed: () => _revokeGrant(g['id']?.toString() ?? ''),
                                  icon: ExcludeSemantics(child: Icon(Icons.block, size: 18, color: colors.dangerDark)),
                                  label: Text('Revoke', style: TextStyle(color: colors.dangerDark)),
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
