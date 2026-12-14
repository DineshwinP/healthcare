import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class DiagnosticsOpsSection extends StatefulWidget {
  const DiagnosticsOpsSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<DiagnosticsOpsSection> createState() => _DiagnosticsOpsSectionState();
}

class _DiagnosticsOpsSectionState extends State<DiagnosticsOpsSection> {
  final Uuid _uuid = const Uuid();
  final TextEditingController _loincCtrl = TextEditingController(text: '4548-4');
  final TextEditingController _valCtrl = TextEditingController(text: '6.8');
  bool _loading = false;
  bool _scannerOnline = true;
  String? _statusMsg;
  String? _errorText;
  List<Map<String, dynamic>> _offers = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null) {
      _loadOffers();
    }
  }

  @override
  void dispose() {
    _loincCtrl.dispose();
    _valCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadOffers() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/diagnostics/offers',
        token: token,
      );
      if (mounted) setState(() => _offers = asJsonMapList(res['offers']));
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _publishStructuredResult() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/diagnostics/results',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'order_id': _uuid.v4(),
          'patient_member_id': widget.controller.activeMemberId,
          'facility_id': PilotIds.facLab1,
          'accession_id': 'ACC-${_uuid.v4().substring(0, 6).toUpperCase()}',
          'observations': <Map<String, dynamic>>[
            <String, dynamic>{
              'loinc_code': _loincCtrl.text.trim(),
              'field_path': 'report.hba1c.value',
              'verbatim_text': 'HbA1c ${_valCtrl.text.trim()} %',
              'value': _valCtrl.text.trim(),
              'ucum_unit': '%',
            },
          ],
        },
      );
      setState(() => _statusMsg = 'Signed LOINC/UCUM result published (Accession: ${res["accession_id"]}).');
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
        const SectionHeading('Quick Diagnostics Role Sign-In'),
        const SizedBox(height: 6),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: <Widget>[
            ActionChip(
              label: const Text('Login Lab Manager'),
              onPressed: () async {
                await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000010');
                await _loadOffers();
              },
            ),
            ActionChip(
              label: const Text('Login Signing Pathologist'),
              onPressed: () async {
                await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: '+919848000011');
                await _loadOffers();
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
              onRetry: _loadOffers,
              child: const SizedBox.shrink(),
            ),
          ),
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  SectionHeading(
                    'Diagnostics Asset Health & LOINC / UCUM Publisher',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  StatusPill(
                    label: _scannerOnline ? 'PET_CT / MRI_3T ONLINE' : 'SCANNER OFFLINE (EXCLUDED)',
                    icon: _scannerOnline ? Icons.sensors : Icons.sensors_off,
                    background: _scannerOnline ? colors.successSoft : colors.dangerSoft,
                    foreground: _scannerOnline ? colors.successDark : colors.dangerDark,
                  ),
                ],
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _scannerOnline,
                onChanged: (v) => setState(() {
                  _scannerOnline = v;
                  _statusMsg = v
                      ? 'Scanner assets online: eligible for Diagnostics Matcher ranking.'
                      : 'Asset offline: matcher excludes this site until serviceable.';
                }),
                title: const Text('NABL Scoped Scanner Serviceability (INV-04 / AC-11)'),
              ),
              const SizedBox(height: 8),
              LayoutBuilder(
                builder: (context, constraints) {
                  final loincField = TextField(
                    controller: _loincCtrl,
                    textInputAction: TextInputAction.next,
                    decoration: const InputDecoration(labelText: 'LOINC Code'),
                  );
                  final valField = TextField(
                    controller: _valCtrl,
                    keyboardType: const TextInputType.numberWithOptions(decimal: true),
                    textInputAction: TextInputAction.done,
                    decoration: const InputDecoration(labelText: 'Result (%)'),
                  );
                  if (constraints.maxWidth < 420) {
                    return Column(
                      children: <Widget>[loincField, const SizedBox(height: 8), valField],
                    );
                  }
                  return Row(
                    children: <Widget>[
                      Expanded(child: loincField),
                      const SizedBox(width: 8),
                      Expanded(child: valField),
                    ],
                  );
                },
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : _publishStructuredResult,
                    icon: const ExcludeSemantics(child: Icon(Icons.publish)),
                    label: const Text('Sign & Publish Result'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _loadOffers,
                    icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                    label: const Text('Reload Offers'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              ..._offers.map(
                (o) => ListTile(
                  contentPadding: EdgeInsets.zero,
                  title: Text('${o["test_name"]} (${o["loinc_code"]})'),
                  subtitle: Text(
                    'NABL Valid Until: ${o["accreditation_valid_until"] ?? "Expired"} · Price: ${formatPaiseInr(o["price_minor"])}',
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

class PayerSection extends StatefulWidget {
  const PayerSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<PayerSection> createState() => _PayerSectionState();
}

class _PayerSectionState extends State<PayerSection> {
  final TextEditingController _notesCtrl =
      TextEditingController(text: 'Verified against negotiated pre-audit rate card');
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  List<Map<String, dynamic>> _cases = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null) {
      _loadCases();
    }
  }

  @override
  void dispose() {
    _notesCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadCases() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/payer/cases',
        token: token,
      );
      if (mounted) setState(() => _cases = asJsonMapList(res['cases']));
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _decide(String caseId, String decision) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/payer/cases/$caseId/decision',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'decision': decision,
          'notes': _notesCtrl.text.trim(),
        },
      );
      setState(() => _statusMsg = 'Claim ${caseId.substring(0, 8)} -> ${res["status"]}.');
      await _loadCases();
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
          roleLabel: 'Payer / TPA Reviewer (MFA)',
          phone: '+919848000012',
          onSignedIn: _loadCases,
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
                'Scoped Claim Review (INV-08: Requires Live CLAIM_REVIEW Grant)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _notesCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Adjudication Notes'),
              ),
              const SizedBox(height: 10),
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: colors.blueSoft,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: colors.blue.withValues(alpha: 0.35)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Text(
                      'Medical Necessity Source-Cited Chronology (${widget.controller.fhirProfile.shortLabel})',
                      style: TextStyle(fontWeight: FontWeight.w800, color: colors.blue, fontSize: 12.5),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '• Longitudinal HbA1c drift 5.9% -> 6.6% [Verified Lab Panel]\n'
                      '• Dual-Chamber Cardiac Pacemaker + AFib Protocol [Signed Apollo Record]\n'
                      '• Synchronized Cashless Audit checks live CLAIM_REVIEW grant (INV-08)',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              OutlinedButton.icon(
                onPressed: _loading ? null : _loadCases,
                icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                label: const Text('Reload Claim Cases'),
              ),
              const SizedBox(height: 10),
              StateBoundary(
                isLoading: _loading,
                isEmpty: _cases.isEmpty,
                errorText: _errorText,
                emptyTitle: 'No payer claim cases yet',
                emptySubtitle: 'Create & resolve a Hospital Bill Pre-Audit or seed claim cases.',
                onRetry: _loadCases,
                child: Column(
                  children: _cases.map((c) {
                    final cid = c['id']?.toString() ?? '';
                    final shortId = cid.length >= 8 ? cid.substring(0, 8) : cid;
                    return Card(
                      margin: const EdgeInsets.only(bottom: 8),
                      color: colors.bgSubtle,
                      child: Padding(
                        padding: const EdgeInsets.all(10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text('Claim $shortId · Status: ${c["status"]}',
                                style: const TextStyle(fontWeight: FontWeight.w700)),
                            const SizedBox(height: 6),
                            Wrap(
                              spacing: 6,
                              runSpacing: 6,
                              children: <Widget>[
                                Semantics(
                                  hint: 'Approve claim $shortId',
                                  child: FilledButton(
                                    onPressed: _loading ? null : () => _decide(cid, 'APPROVE'),
                                    child: const Text('Approve'),
                                  ),
                                ),
                                Semantics(
                                  hint: 'Query claim $shortId',
                                  child: OutlinedButton(
                                    onPressed: _loading ? null : () => _decide(cid, 'QUERY'),
                                    child: const Text('Query'),
                                  ),
                                ),
                                Semantics(
                                  hint: 'Reject claim $shortId',
                                  child: OutlinedButton(
                                    onPressed: _loading ? null : () => _decide(cid, 'REJECT'),
                                    child: const Text('Reject'),
                                  ),
                                ),
                              ],
                            ),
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
