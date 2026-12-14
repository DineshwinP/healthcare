import 'dart:async';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class GovernanceSection extends StatefulWidget {
  const GovernanceSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<GovernanceSection> createState() => _GovernanceSectionState();
}

class _GovernanceSectionState extends State<GovernanceSection> {
  final TextEditingController _nomineeGrantCtrl = TextEditingController();
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  Timer? _clockTimer;
  List<Map<String, dynamic>> _incidents = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _facilities = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _ictLogs = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    _clockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && _incidents.isNotEmpty) {
        setState(() {});
      }
    });
    if (widget.controller.session != null) {
      _refresh();
    }
  }

  @override
  void dispose() {
    _clockTimer?.cancel();
    _nomineeGrantCtrl.dispose();
    super.dispose();
  }

  String _formatBreachCountdown(Object? dueIso) {
    final parsed = dueIso != null ? DateTime.tryParse(dueIso.toString())?.toUtc() : null;
    if (parsed == null) return '-';
    final diff = parsed.difference(DateTime.now().toUtc());
    if (diff.isNegative) return 'OVERDUE';
    final hours = diff.inHours;
    final mins = (diff.inMinutes % 60).toString().padLeft(2, '0');
    final secs = (diff.inSeconds % 60).toString().padLeft(2, '0');
    return '${hours}h ${mins}m ${secs}s left';
  }

  Future<void> _refresh() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final inc = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/incidents',
        token: token,
      );
      final fac = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/facilities',
        token: token,
      );
      final logs = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/ict-logs',
        token: token,
      );
      if (mounted) {
        setState(() {
          _incidents = asJsonMapList(inc['incidents']);
          _facilities = asJsonMapList(fac['facilities']);
          _ictLogs = asJsonMapList(logs['logs']);
        });
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openSecurityIncident() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/incidents',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'severity': 'CRITICAL',
          'summary_code': 'SUSPECTED_UNAUTHORIZED_EXPORT',
        },
      );
      setState(() => _statusMsg =
          'Breach incident opened: CERT-In due ${res["cert_in_due_at"]} (6h) · DPBI due ${res["dpbi_due_at"]} (72h) · WORM retain ${res["worm_retain_until"]}.');
      await _refresh();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _submitRegulatorReceipt(String incId, String regulator) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _loading = true);
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/incidents/$incId/receipt',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'regulator': regulator,
          'receipt_ref': '$regulator-2026-${const Uuid().v4().substring(0, 6).toUpperCase()}',
        },
      );
      setState(() => _statusMsg = 'Recorded $regulator statutory acknowledgement receipt.');
      await _refresh();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _approveNominee() async {
    final token = widget.controller.session?.accessToken;
    final gid = _nomineeGrantCtrl.text.trim();
    if (token == null || token.isEmpty || gid.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/nominees/$gid/approve',
        method: 'POST',
        token: token,
      );
      setState(() => _statusMsg = 'DPDP §14 Nominee approval recorded -> ${res["nominee_status"]}.');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _decideKyc(String facId, String decision) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/governance/kyc/$facId/decision',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'decision': decision,
          'evidence_ref': 'HFR-DOC-AUDIT-2026',
          'reason': 'Governance KYC compliance decision from mobile console',
        },
      );
      setState(() => _statusMsg = 'Facility ${facId.substring(0, 8)} KYC updated to $decision.');
      await _refresh();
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
    final colors = AarogyaSemanticColors.of(context);
    final actor = widget.controller.session?.userId;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        const SectionHeading('Governance Operator Switcher'),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            ChoiceChip(
              selected: actor == PilotIds.userGovOp1,
              label: const Text('Gov Operator #1'),
              onSelected: (_) async {
                await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000018');
                await _refresh();
              },
            ),
            ChoiceChip(
              selected: actor == PilotIds.userGovOp2,
              label: const Text('Gov Operator #2 (2nd Signoff)'),
              onSelected: (_) async {
                await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000019');
                await _refresh();
              },
            ),
          ],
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
              onRetry: _refresh,
              child: const SizedBox.shrink(),
            ),
          ),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Dual-Clock Breach Console (6h CERT-In + 72h DPBI · INV-10)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : _openSecurityIncident,
                    style: FilledButton.styleFrom(backgroundColor: colors.dangerDark),
                    icon: const ExcludeSemantics(child: Icon(Icons.security)),
                    label: const Text('Open Security Incident'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _refresh,
                    icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                    label: const Text('Refresh Console'),
                  ),
                ],
              ),
              ..._incidents.take(4).map((inc) {
                final id = inc['id']?.toString() ?? '';
                final summaryCode = inc['summary_code']?.toString() ?? 'INCIDENT';
                final certInDue = inc['cert_in_due_at'] != null
                    ? _formatReadableIso(inc['cert_in_due_at'].toString())
                    : '-';
                final dpbiDue = inc['dpbi_due_at'] != null
                    ? _formatReadableIso(inc['dpbi_due_at'].toString())
                    : '-';
                return Semantics(
                  liveRegion: true,
                  container: true,
                  child: Card(
                    margin: const EdgeInsets.only(top: 8),
                    color: colors.dangerSoft,
                    child: Padding(
                      padding: const EdgeInsets.all(10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: <Widget>[
                              StatusPill(
                                label: '${inc["severity"]} · $summaryCode',
                                icon: Icons.security_rounded,
                                background: Colors.white,
                                foreground: colors.dangerDark,
                              ),
                              StatusPill(
                                label: inc['status']?.toString() ?? 'OPEN',
                                icon: Icons.timelapse_rounded,
                                background: Colors.white,
                                foreground: colors.amberDark,
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: <Widget>[
                              StatusPill(
                                label: inc['cert_in_receipt_ref'] != null
                                    ? 'CERT-In 6h: ${inc["cert_in_receipt_ref"]}'
                                    : '6h CERT-In: ${_formatBreachCountdown(inc["cert_in_due_at"])}',
                                icon: Icons.timer_outlined,
                                background: inc['cert_in_receipt_ref'] != null ? colors.successSoft : Colors.white,
                                foreground: inc['cert_in_receipt_ref'] != null ? colors.successDark : colors.dangerDark,
                              ),
                              StatusPill(
                                label: inc['dpbi_receipt_ref'] != null
                                    ? 'DPBI 72h: ${inc["dpbi_receipt_ref"]}'
                                    : '72h DPBI: ${_formatBreachCountdown(inc["dpbi_due_at"])}',
                                icon: Icons.timer_outlined,
                                background: inc['dpbi_receipt_ref'] != null ? colors.successSoft : Colors.white,
                                foreground: inc['dpbi_receipt_ref'] != null ? colors.successDark : colors.amberDark,
                              ),
                            ],
                          ),
                          const SizedBox(height: 4),
                          Text(
                            'Deadlines · CERT-In: $certInDue · DPBI: $dpbiDue',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: <Widget>[
                              Semantics(
                                hint: 'File CERT-In receipt for incident $summaryCode',
                                child: OutlinedButton(
                                  onPressed: _loading ? null : () => _submitRegulatorReceipt(id, 'CERT_IN'),
                                  child: const Text('File CERT-In'),
                                ),
                              ),
                              Semantics(
                                hint: 'File DPBI receipt for incident $summaryCode',
                                child: OutlinedButton(
                                  onPressed: _loading ? null : () => _submitRegulatorReceipt(id, 'DPBI'),
                                  child: const Text('File DPBI'),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              }),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                '2-Person DPDP §14 Nominee Activation',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              LayoutBuilder(
                builder: (context, constraints) {
                  final nomineeField = TextField(
                    controller: _nomineeGrantCtrl,
                    textInputAction: TextInputAction.done,
                    decoration: const InputDecoration(labelText: 'Dormant Nominee Grant UUID'),
                  );
                  final signoffBtn = FilledButton(
                    onPressed: _loading ? null : _approveNominee,
                    child: const Text('Signoff'),
                  );
                  if (constraints.maxWidth < 420) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[nomineeField, const SizedBox(height: 8), signoffBtn],
                    );
                  }
                  return Row(
                    children: <Widget>[
                      Expanded(child: nomineeField),
                      const SizedBox(width: 8),
                      signoffBtn,
                    ],
                  );
                },
              ),
              const Divider(height: 22),
              SectionHeading(
                'Provider KYC Control & 180-Day IN WORM ICT Logs (${_ictLogs.length})',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              ..._facilities.take(4).map((f) {
                final fid = f['id']?.toString() ?? '';
                final facName = f['name']?.toString() ?? fid;
                return ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('$facName (${f["kyc_status"]})'),
                  trailing: Semantics(
                    hint: 'Verify KYC for $facName',
                    child: TextButton(
                      onPressed: () => _decideKyc(fid, 'VERIFIED'),
                      child: const Text('Verify'),
                    ),
                  ),
                );
              }),
              ..._ictLogs.take(4).map(
                (l) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  leading: ExcludeSemantics(child: Icon(Icons.lock_clock, size: 18, color: colors.purple)),
                  title: Text('${l["action"]} (${l["region_code"]})'),
                  subtitle: Text(
                    'Retain until ${l["retain_until"] != null ? _formatReadableIso(l["retain_until"].toString()) : "180d+"}',
                  ),
                ),
              ),
            ],
          ),
        ),
      ],
    );
  }
}
