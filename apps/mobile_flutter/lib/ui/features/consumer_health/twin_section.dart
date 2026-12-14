import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class TwinSection extends StatefulWidget {
  const TwinSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<TwinSection> createState() => _TwinSectionState();
}

class _TwinSectionState extends State<TwinSection> {
  bool _loading = false;
  String? _errorText;
  String? _statusNote;
  List<ClinicalFact> _facts = <ClinicalFact>[];
  String _samplePreset = 'UNMAPPED_SALT_099';

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null && widget.controller.isOnline) {
      _loadFacts();
    }
  }

  Future<void> _loadFacts() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/facts?member_id=${widget.controller.activeMemberId}',
        token: token,
        memberScoped: true,
      );
      if (mounted) {
        setState(() => _facts = asJsonMapList(res['facts']).map(ClinicalFact.fromJson).toList());
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _uploadSampleDocument() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
      _statusNote = null;
    });
    final payloadText = switch (_samplePreset) {
      'LOW_CONF_068' => 'MOCK_LOW_CONFIDENCE_AMBIGUOUS_1.0mg',
      'VALID_METFORMIN' => 'MOCK_VALID_METFORMIN_500mg',
      _ => 'MOCK_UNMAPPED_SALT_XYZ999_CONF_0.99',
    };
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/documents',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'source_kind': 'UPLOAD_PHOTO',
          'mime_type': 'image/jpeg',
          'page_count': 1,
          'content_base64': encodeBase64Utf8('$payloadText-${DateTime.now().millisecondsSinceEpoch}'),
        },
      );
      final factsCount = asJsonMapList(res['facts']).length;
      setState(() => _statusNote = 'Document AES-256-GCM stored & MinIO indexed ($factsCount extracted fact(s)).');
      await _loadFacts();
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _reviewFact(ClinicalFact fact, String action, {bool activate = false}) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/facts/${fact.id}',
        method: 'PATCH',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'action': action,
          if (action == 'CORRECT') ...<String, dynamic>{
            'normalized_code': 'NFI-MET-500',
            'normalized_value': '500',
            'ucum_unit': 'mg',
            'strength': '500mg',
            'dose_value': 1,
            'dose_unit': 'tablet',
            'brand_name': 'Glycomet Verified',
            'form': 'TABLET',
            'route': 'ORAL',
            'frequency_code': 'BD',
            'meal_timing': 'AFTER_MEAL',
            'schedule_times': <String>['08:00', '20:00'],
            'schedule_timezone': widget.controller.activeMember.careTimezone,
            'correction_reason': 'Confirmed NFI-2026 salt & strength via clinician provenance review',
          },
          'activate_pillbox': activate,
        },
      );
      setState(() => _statusNote = 'Fact ${fact.id.substring(0, 8)} updated ($action).');
      await _loadFacts();
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openProvenanceSheet(ClinicalFact fact) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _ProvenanceBottomSheet(
        controller: widget.controller,
        factId: fact.id,
        token: token,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final amberFacts = _facts.where((f) => f.reviewStatus == 'AMBER_REVIEW').toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        QuickRoleAuthCard(
          controller: widget.controller,
          roleLabel: 'Patient (Self)',
          phone: '+919848000001',
          onSignedIn: _loadFacts,
        ),
        const SizedBox(height: 12),
        if (amberFacts.isNotEmpty)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Semantics(
              liveRegion: true,
              container: true,
              child: SectionCard(
                tintColor: colors.amberSoft,
                borderColor: colors.amberBorder,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: <Widget>[
                        StatusPill(
                          label: 'AMBER_REVIEW Safety Gate (${amberFacts.length})',
                          icon: Icons.warning_amber_rounded,
                          background: Colors.white,
                          foreground: colors.amberDark,
                        ),
                        Text(
                          'Human verification required',
                          style: TextStyle(
                            color: colors.amberDark,
                            fontWeight: FontWeight.w800,
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    Text(
                      'Confidence < 0.85, ambiguous decimals, or unmapped NFI-2026 salts are blocked from activating pillbox schedules or orders until reviewed.',
                      style: TextStyle(color: colors.amberDark, fontWeight: FontWeight.w700),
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
                'Upload & Edge AI Extraction (AES-256-GCM)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _samplePreset,
                decoration: const InputDecoration(labelText: 'Scan Extraction Scenario'),
                items: const <DropdownMenuItem<String>>[
                  DropdownMenuItem(
                    value: 'UNMAPPED_SALT_099',
                    child: Text(
                      'Unmapped NFI-2026 Salt (0.99 -> AMBER_REVIEW)',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  DropdownMenuItem(
                    value: 'LOW_CONF_068',
                    child: Text(
                      'Ambiguous Decimal (<0.85 -> AMBER_REVIEW)',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                  DropdownMenuItem(
                    value: 'VALID_METFORMIN',
                    child: Text(
                      'Mapped Metformin 500mg (AUTO_VERIFIED)',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _samplePreset = v);
                },
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    key: const Key('twin_upload_btn'),
                    onPressed: _loading || widget.controller.session == null ? null : _uploadSampleDocument,
                    icon: const ExcludeSemantics(child: Icon(Icons.cloud_upload_outlined)),
                    label: const Text('Encrypt & Extract Document'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _loadFacts,
                    icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                    label: const Text('Refresh Timeline'),
                  ),
                ],
              ),
              if (_statusNote != null) ...<Widget>[
                const SizedBox(height: 8),
                Semantics(
                  liveRegion: true,
                  container: true,
                  child: Row(
                    children: <Widget>[
                      ExcludeSemantics(child: Icon(Icons.info_outline, size: 18, color: colors.brandDark)),
                      const SizedBox(width: 6),
                      Expanded(
                        child: Text(
                          'Info: $_statusNote',
                          style: TextStyle(color: colors.brandDark, fontWeight: FontWeight.w600),
                        ),
                      ),
                    ],
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        const SectionHeading('Verified Longitudinal Timeline'),
        const SizedBox(height: 8),
        StateBoundary(
          isLoading: _loading,
          isEmpty: _facts.isEmpty,
          errorText: _errorText,
          emptyTitle: 'No Health Twin facts loaded',
          emptySubtitle: 'Sign in and tap Encrypt & Extract Document or Refresh Timeline.',
          onRetry: _loadFacts,
          child: Column(
            children: _facts.map((f) {
              final isAmber = f.reviewStatus == 'AMBER_REVIEW';
              final (evFg, evBg) = switch (f.evidenceKind) {
                'DOCUMENT_BOX' => (colors.brandDark, colors.brandSoft),
                'SIGNED_RESOURCE' => (colors.successDark, colors.successSoft),
                _ => (colors.purple, colors.purpleSoft),
              };
              final parsedConf = f.confidence != null
                  ? double.tryParse(f.confidence.toString())
                  : null;
              final confPct = parsedConf != null
                  ? '${(parsedConf * 100).round()}% conf'
                  : (f.confidence != null ? '${f.confidence} conf' : 'Verified');
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SectionCard(
                  tintColor: isAmber ? colors.amberSoft : Colors.white,
                  borderColor: isAmber ? colors.amberBorder : null,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: <Widget>[
                          StatusPill(
                            label: f.reviewStatus,
                            icon: isAmber ? Icons.warning_amber : Icons.verified,
                            background: isAmber ? Colors.white : colors.successSoft,
                            foreground: isAmber ? colors.amberDark : colors.successDark,
                          ),
                          ActionChip(
                            avatar: ExcludeSemantics(child: Icon(Icons.fingerprint, size: 16, color: evFg)),
                            backgroundColor: evBg,
                            side: BorderSide(color: evFg.withValues(alpha: 0.3)),
                            label: Text(
                              f.evidenceKind,
                              style: TextStyle(color: evFg, fontWeight: FontWeight.w800, fontSize: 12),
                            ),
                            onPressed: () => _openProvenanceSheet(f),
                          ),
                          StatusPill(
                            label: confPct,
                            icon: Icons.analytics_outlined,
                            background: colors.bgSubtle,
                            foreground: colors.brandDark,
                          ),
                          StatusPill(
                            label: f.normalizedCode ?? 'UNMAPPED SALT',
                            icon: Icons.medication_liquid,
                            background: f.normalizedCode == null ? colors.dangerSoft : colors.blueSoft,
                            foreground: f.normalizedCode == null ? colors.dangerDark : colors.blue,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Text(f.verbatimText, style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5)),
                      const SizedBox(height: 4),
                      Text(
                        'Normalized: ${f.normalizedCode ?? "UNMAPPED"} · Value: ${f.normalizedValue ?? "-"} ${f.ucumUnit ?? ""}',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: <Widget>[
                          Semantics(
                            hint: 'Inspect provenance evidence for ${f.verbatimText}',
                            child: OutlinedButton.icon(
                              onPressed: () => _openProvenanceSheet(f),
                              icon: const ExcludeSemantics(child: Icon(Icons.fact_check_outlined)),
                              label: const Text('Inspect Provenance'),
                            ),
                          ),
                          if (isAmber)
                            Semantics(
                              hint: 'Correct and verify ${f.verbatimText} into active Pillbox',
                              child: FilledButton.icon(
                                onPressed: _loading
                                    ? null
                                    : () => _reviewFact(f, 'CORRECT', activate: true),
                                icon: const ExcludeSemantics(child: Icon(Icons.auto_fix_high)),
                                label: const Text('Correct NFI & Activate Pillbox'),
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
    );
  }
}

class _ProvenanceBottomSheet extends StatefulWidget {
  const _ProvenanceBottomSheet({
    required this.controller,
    required this.factId,
    required this.token,
  });

  final AppController controller;
  final String factId;
  final String token;

  @override
  State<_ProvenanceBottomSheet> createState() => _ProvenanceBottomSheetState();
}

class _ProvenanceBottomSheetState extends State<_ProvenanceBottomSheet> {
  late final Future<EvidenceDetail> _future;

  @override
  void initState() {
    super.initState();
    _future = widget.controller.apiClient
        .requestJson(
          ApiTarget.core,
          '/v2/twin/evidence/${widget.factId}',
          token: widget.token,
          memberScoped: true,
        )
        .then(EvidenceDetail.fromJson);
  }

  String _formatReadableBBox(Object? raw) {
    if (raw == null) return 'N/A';
    final m = asJsonMap(raw);
    if (m.isEmpty) return raw.toString();
    return 'X=${m["x"] ?? "-"}, Y=${m["y"] ?? "-"}, W=${m["w"] ?? "-"}, H=${m["h"] ?? "-"}'
        '${m["rotation"] != null ? " (${m["rotation"]}°)" : ""}';
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.fromLTRB(18, 6, 18, 24),
        child: FutureBuilder<EvidenceDetail>(
          future: _future,
          builder: (context, snapshot) {
            if (snapshot.connectionState == ConnectionState.waiting) {
              return const SizedBox(height: 160, child: Center(child: CircularProgressIndicator()));
            }
            if (snapshot.hasError) {
              return Semantics(
                liveRegion: true,
                child: Text('Error: Provenance denied or unavailable (${snapshot.error})'),
              );
            }
            final detail = snapshot.data!;
            return SingleChildScrollView(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                mainAxisSize: MainAxisSize.min,
                children: <Widget>[
                  StatusPill(
                    label: 'Provenance Mode: ${detail.evidenceKind}',
                    icon: Icons.verified_user,
                    background: colors.brandSoft,
                    foreground: colors.brandDark,
                  ),
                  const SizedBox(height: 10),
                  SectionHeading(detail.verbatimText, style: Theme.of(context).textTheme.titleLarge),
                  const SizedBox(height: 8),
                  if (detail.bboxNormalized != null)
                    SectionCard(
                      tintColor: colors.bgSubtle,
                      child: Text(
                        'DOCUMENT_BOX · Document ${detail.documentId ?? "-"} · Page ${detail.pageNum ?? "-"}\n'
                        'Region Box: ${_formatReadableBBox(detail.bboxNormalized)}',
                      ),
                    ),
                  if (detail.signature != null) ...<Widget>[
                    const SizedBox(height: 8),
                    SectionCard(
                      tintColor: colors.brandSoft,
                      child: Text(
                        'SIGNED_RESOURCE · Algo: ${detail.signature!["algorithm_id"]} · Key: ${detail.signature!["key_version"]}',
                      ),
                    ),
                  ],
                  if (detail.accessionFieldPath != null) ...<Widget>[
                    const SizedBox(height: 8),
                    SectionCard(
                      tintColor: colors.blueSoft,
                      child: Text('STRUCTURED_FIELD · Accession Path: ${detail.accessionFieldPath}'),
                    ),
                  ],
                  if (detail.priorVersions.isNotEmpty) ...<Widget>[
                    const SizedBox(height: 12),
                    const SectionHeading('Prior Amended Versions'),
                    ...detail.priorVersions.map(
                      (pv) => ListTile(
                        leading: const ExcludeSemantics(child: Icon(Icons.history)),
                        title: Text(pv['verbatim_text']?.toString() ?? ''),
                        subtitle: Text('${pv['normalized_value'] ?? ""} ${pv['ucum_unit'] ?? ""}'),
                      ),
                    ),
                  ],
                ],
              ),
            );
          },
        ),
      ),
    );
  }
}
