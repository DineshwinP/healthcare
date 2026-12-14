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
  bool _withGuardianProof = true;
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  List<Map<String, dynamic>> _grants = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null && widget.controller.isOnline) {
      _loadGrants();
    }
  }

  @override
  void dispose() {
    _nameCtrl.dispose();
    _dobCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadGrants() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/consent/grants?subject_member_id=${widget.controller.activeMemberId}',
        token: token,
        memberScoped: true,
      );
      if (mounted) setState(() => _grants = asJsonMapList(res['grants']));
    } on Object catch (e) {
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
            'verification_token': 'digilocker-guardian-proof-token-v1',
          },
        );
        proofRef = proof['guardian_proof_ref']?.toString();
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
          'scopes': isCompanion ? <String>['VISIT_COMPANION'] : <String>['VIEW', 'REMINDERS'],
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
          : (isCompanion ? '1-Hour Visit Companion QR grant issued.' : 'Caregiver grant issued.'));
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
