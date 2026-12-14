import 'dart:convert';
import 'package:file_picker/file_picker.dart';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';
import 'biomarker_sparkline_card.dart';

class TwinSection extends StatefulWidget {
  const TwinSection({
    super.key,
    required this.controller,
    this.onOpenPillbox,
  });

  final AppController controller;
  final VoidCallback? onOpenPillbox;

  @override
  State<TwinSection> createState() => _TwinSectionState();
}

class _TwinSectionState extends State<TwinSection> {
  bool _loading = false;
  bool _busy = false;
  String? _error;
  String? _statusMsg;

  List<ClinicalFact> _facts = const <ClinicalFact>[];
  List<ClinicalDocumentRecord> _documents = const <ClinicalDocumentRecord>[];
  List<NfiSaltEntry> _salts = const <NfiSaltEntry>[];
  PatientBriefData? _patientBrief;
  EvidenceDetail? _selectedEvidence;
  String _briefLocale = 'en';

  final Map<String, _VerifyDraft> _verifyDrafts = <String, _VerifyDraft>{};

  @override
  void initState() {
    super.initState();
    _briefLocale = widget.controller.localeCode;
    Future<void>.microtask(_load);
  }

  @override
  void dispose() {
    for (final d in _verifyDrafts.values) {
      d.brandCtrl.dispose();
      d.strengthCtrl.dispose();
      d.durationCtrl.dispose();
    }
    super.dispose();
  }

  @override
  void didUpdateWidget(covariant TwinSection oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.controller.memberCacheEpoch != widget.controller.memberCacheEpoch ||
        oldWidget.controller.session?.userId != widget.controller.session?.userId) {
      _verifyDrafts.clear();
      _selectedEvidence = null;
      _load();
    }
  }

  Future<void> _load() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty || !mounted) return;
    final epoch = widget.controller.memberCacheEpoch;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final memberId = widget.controller.activeMemberId;
      final results = await Future.wait<Map<String, dynamic>>(<Future<Map<String, dynamic>>>[
        widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/twin/facts?member_id=$memberId',
          token: token,
          memberScoped: true,
        ),
        widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/twin/documents?member_id=$memberId',
          token: token,
          memberScoped: true,
        ),
        widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/twin/salts',
          token: token,
        ),
        widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/twin/patient-brief?member_id=$memberId&locale=$_briefLocale',
          token: token,
          memberScoped: true,
        ),
      ]);
      if (!mounted || epoch != widget.controller.memberCacheEpoch) return;

      final facts = asJsonMapList(results[0]['facts']).map(ClinicalFact.fromJson).toList();
      final docs = asJsonMapList(results[1]['documents']).map(ClinicalDocumentRecord.fromJson).toList();
      final salts = asJsonMapList(results[2]['salts']).map(NfiSaltEntry.fromJson).toList();
      final brief = PatientBriefData.fromJson(results[3]);

      for (final f in facts) {
        if (f.reviewStatus == 'AMBER_REVIEW' && !_verifyDrafts.containsKey(f.id)) {
          _verifyDrafts[f.id] = _VerifyDraft.fromFact(f, salts);
        }
      }

      setState(() {
        _facts = facts;
        _documents = docs;
        _salts = salts;
        _patientBrief = brief;
      });
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() => _error = err.toString());
    } catch (err) {
      if (!mounted) return;
      setState(() => _error = 'Could not load Health Twin records (${err.toString()})');
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _reloadPatientBriefOnly(String localeCode) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _briefLocale = localeCode;
      _busy = true;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/patient-brief?member_id=${widget.controller.activeMemberId}&locale=$localeCode',
        token: token,
        memberScoped: true,
      );
      if (!mounted) return;
      setState(() => _patientBrief = PatientBriefData.fromJson(res));
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _openAddRecordDialog() async {
    final uploaded = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _AddRecordSheet(controller: widget.controller),
    );
    if (uploaded == true && mounted) {
      setState(() => _statusMsg = 'Record encrypted (AES-256-GCM) & analyzed via MedGemma 2.');
      await _load();
    }
  }

  Future<void> _uploadPresetScenario(String label, String marker) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
      _statusMsg = null;
    });
    try {
      final unique = '$marker::${DateTime.now().microsecondsSinceEpoch}';
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/documents',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'source_kind': 'UPLOAD_PHOTO',
          'mime_type': 'text/plain',
          'page_count': 1,
          'raw_text': unique.contains('NORMAL')
              ? 'Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30d\nRef:$unique'
              : unique,
          'title': label,
          'document_date': DateTime.now().toIso8601String().substring(0, 10),
          'share_with_brief': true,
        },
      );
      final facts = asJsonMapList(res['facts']);
      final statuses = facts.map((f) => f['review_status']?.toString() ?? 'AMBER_REVIEW').join(', ');
      if (!mounted) return;
      setState(() {
        _statusMsg = '$label -> ${res['model_version'] ?? 'medgemma-2'} ($statuses)';
      });
      await _load();
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirmAmberAndActivate(ClinicalFact fact) async {
    final token = widget.controller.session?.accessToken;
    final draft = _verifyDrafts[fact.id];
    if (token == null || token.isEmpty || draft == null) return;
    setState(() {
      _busy = true;
      _error = null;
      _statusMsg = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/facts/${fact.id}',
        method: 'PATCH',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'action': 'CORRECT',
          'normalized_code': draft.saltCode,
          'brand_name': draft.brandCtrl.text.trim().isEmpty ? 'Verified Medication' : draft.brandCtrl.text.trim(),
          'strength': draft.strengthCtrl.text.trim().isEmpty ? '40mg' : draft.strengthCtrl.text.trim(),
          'dose_value': 1,
          'dose_unit': 'tablet',
          'frequency_code': draft.schedulePreset.freqCode,
          'meal_timing': draft.schedulePreset.mealTiming,
          'schedule_times': draft.schedulePreset.times,
          'schedule_timezone': widget.controller.activeMember.careTimezone,
          'duration_days': int.tryParse(draft.durationCtrl.text.trim()) ?? 30,
          'activate_pillbox': fact.factType == 'MEDICATION',
          'correction_reason': 'Patient verified MedGemma 2 extraction via Twin BBox card',
        },
      );
      if (!mounted) return;
      final occCount = asInt(res['occurrences_created']);
      final units = res['opening_units_recorded'];
      setState(() {
        _statusMsg = fact.factType == 'MEDICATION'
            ? 'Verified! Added $occCount Pillbox dose slots (${units ?? '-'} opening units).'
            : 'Clinical observation verified (${res['review_status']}).';
      });
      if (mounted && fact.factType == 'MEDICATION' && widget.onOpenPillbox != null) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(_statusMsg!),
            action: SnackBarAction(label: 'Open Pillbox', onPressed: widget.onOpenPillbox!),
          ),
        );
      }
      await _load();
    } on ApiException catch (err) {
      if (!mounted) return;
      setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _rejectFact(ClinicalFact fact) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _busy = true);
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/facts/${fact.id}',
        method: 'PATCH',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{'action': 'REJECT'},
      );
      if (mounted) {
        setState(() => _statusMsg = 'Fact dismissed and excluded from briefs & pillbox.');
        await _load();
      }
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _toggleDocSharing(ClinicalDocumentRecord doc) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _busy = true);
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/documents/${doc.id}',
        method: 'PATCH',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{'share_with_brief': !doc.shareWithBrief},
      );
      if (mounted) {
        setState(() {
          _statusMsg = !doc.shareWithBrief
              ? 'Included "${doc.title}" in Doctor 60s Brief.'
              : 'Removed "${doc.title}" from Doctor 60s Brief.';
        });
        await _load();
      }
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _previewDocument(String docId) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _busy = true);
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
          title: Text(res['title']?.toString() ?? 'Decrypted Clinical Record'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Text('MIME: ${res['mime_type']} · Date: ${res['document_date'] ?? '-'}',
                    style: Theme.of(context).textTheme.bodySmall),
                const SizedBox(height: 6),
                SelectableText(
                  'SHA-256: ${res['verified_sha256'] ?? res['content_sha256'] ?? '-'}',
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
                    child: SelectableText(
                      res['text_preview'].toString(),
                      style: const TextStyle(fontFamily: 'monospace', fontSize: 12.5),
                    ),
                  )
                else
                  const Text('Encrypted binary PDF/image decrypted and integrity-verified via AES-256-GCM DEK.'),
              ],
            ),
          ),
          actions: <Widget>[
            FilledButton(onPressed: () => Navigator.of(ctx).pop(), child: const Text('Close')),
          ],
        ),
      );
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _inspectEvidence(String factId) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _busy = true);
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/evidence/$factId',
        token: token,
        memberScoped: true,
      );
      if (!mounted) return;
      final src = res['source_detail'] is Map<String, dynamic>
          ? res['source_detail'] as Map<String, dynamic>
          : asJsonMap(res['source_detail']);
      setState(() {
        _selectedEvidence = EvidenceDetail.fromJson(<String, dynamic>{
          ...res,
          'document_id': src['document_id'],
          'page_num': src['page_num'],
          'bbox_normalized': src['bbox_normalized'],
          'signed_resource_id': src['signed_resource_id'],
          'signed_resource_version': src['signed_resource_version'],
          'accession_field_path': src['accession_field_path'],
          'signature': src['signature'],
        });
      });
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    if (widget.controller.session == null) {
      return QuickRoleAuthCard(
        controller: widget.controller,
        roleLabel: 'Patient (Self)',
        phone: '+919848000001',
        onSignedIn: _load,
      );
    }

    final amberFacts = _facts.where((f) => f.reviewStatus == 'AMBER_REVIEW').toList();
    final verifiedFacts = _facts.where((f) => f.reviewStatus != 'AMBER_REVIEW' && f.reviewStatus != 'REJECTED').toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        // Primary Action Bar: Add Record + Refresh
        Row(
          children: <Widget>[
            Expanded(
              child: FilledButton.icon(
                key: const Key('twin_add_record_btn'),
                onPressed: _busy ? null : _openAddRecordDialog,
                icon: const ExcludeSemantics(child: Icon(Icons.document_scanner_rounded)),
                label: const Text('Add Prescription / Lab (MedGemma 2)'),
              ),
            ),
            const SizedBox(width: 8),
            IconButton.filledTonal(
              tooltip: 'Refresh Health Twin & Patient Brief',
              onPressed: _busy ? null : _load,
              icon: const Icon(Icons.refresh_rounded),
            ),
          ],
        ),
        const SizedBox(height: 12),
        if (_statusMsg != null) ...<Widget>[
          SectionCard(
            tintColor: colors.successSoft,
            borderColor: colors.successDark,
            child: Row(
              children: <Widget>[
                Icon(Icons.check_circle_outline_rounded, color: colors.successDark),
                const SizedBox(width: 8),
                Expanded(child: Text(_statusMsg!, style: const TextStyle(fontWeight: FontWeight.w700))),
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],

        // 1. MedGemma 2 AMBER_REVIEW Safety Gate Verification Cards
        if (amberFacts.isNotEmpty) ...<Widget>[
          SectionHeaderRow(
            title: 'Verify & Activate Extracted Prescriptions (${amberFacts.length})',
          ),
          const SizedBox(height: 6),
          ...amberFacts.map((fact) {
            final draft = _verifyDrafts[fact.id] ?? _VerifyDraft.fromFact(fact, _salts);
            _verifyDrafts[fact.id] = draft;
            final confPct = ((double.tryParse(fact.confidence ?? '0.81') ?? 0.81) * 100).round();
            final bbox = fact.bboxNormalized;
            return Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: SectionCard(
                tintColor: colors.amberSoft,
                borderColor: colors.amberBorder,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        StatusPill(
                          label: 'AMBER REVIEW · $confPct% OCR',
                          icon: Icons.warning_amber_rounded,
                          background: Colors.white,
                          foreground: colors.amberDark,
                        ),
                        const SizedBox(width: 8),
                        if (fact.nullReason != null)
                          Expanded(
                            child: Text(
                              fact.nullReason!,
                              style: TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: colors.amberDark),
                              overflow: TextOverflow.ellipsis,
                            ),
                          ),
                      ],
                    ),
                    const SizedBox(height: 10),
                    // Cropped Bounding-Box OCR Preview
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.all(10),
                      decoration: BoxDecoration(
                        color: Colors.white,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: colors.amberBorder),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text(
                            bbox == null
                                ? 'DOCUMENT_BOX · Page ${fact.pageNum ?? 1}'
                                : 'BBox p.${fact.pageNum ?? 1} [x:${bbox['x']}, y:${bbox['y']}, w:${bbox['w']}, h:${bbox['h']}]',
                            style: const TextStyle(fontFamily: 'monospace', fontSize: 11, color: AarogyaTokens.textMuted),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            fact.verbatimText,
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                          ),
                        ],
                      ),
                    ),
                    const SizedBox(height: 10),
                    Row(
                      children: <Widget>[
                        Expanded(
                          child: TextField(
                            controller: draft.brandCtrl,
                            decoration: const InputDecoration(labelText: 'Brand Name', isDense: true),
                          ),
                        ),
                        const SizedBox(width: 8),
                        SizedBox(
                          width: 110,
                          child: TextField(
                            controller: draft.strengthCtrl,
                            decoration: const InputDecoration(labelText: 'Strength', isDense: true),
                          ),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if (_salts.isNotEmpty && fact.factType == 'MEDICATION')
                      DropdownButtonFormField<String>(
                        key: ValueKey<String>('salt_dd_${fact.id}_${draft.saltCode}'),
                        initialValue: _salts.any((s) => s.saltCode == draft.saltCode)
                            ? draft.saltCode
                            : _salts.first.saltCode,
                        isExpanded: true,
                        decoration: const InputDecoration(labelText: 'Verified NFI-2026 Salt (INV-07)', isDense: true),
                        items: _salts
                            .map((s) => DropdownMenuItem<String>(
                                  value: s.saltCode,
                                  child: Text('${s.genericName} (${s.saltCode})', overflow: TextOverflow.ellipsis),
                                ))
                            .toList(),
                        onChanged: (v) {
                          if (v != null) setState(() => draft.saltCode = v);
                        },
                      ),
                    if (fact.factType == 'MEDICATION') ...<Widget>[
                      const SizedBox(height: 8),
                      Row(
                        children: <Widget>[
                          Expanded(
                            child: DropdownButtonFormField<_SchedulePreset>(
                              initialValue: draft.schedulePreset,
                              isExpanded: true,
                              decoration: const InputDecoration(labelText: 'Schedule & Meal Rule', isDense: true),
                              items: _kSchedulePresets
                                  .map((p) => DropdownMenuItem<_SchedulePreset>(
                                        value: p,
                                        child: Text(p.label, overflow: TextOverflow.ellipsis),
                                      ))
                                  .toList(),
                              onChanged: (v) {
                                if (v != null) setState(() => draft.schedulePreset = v);
                              },
                            ),
                          ),
                          const SizedBox(width: 8),
                          SizedBox(
                            width: 96,
                            child: TextField(
                              controller: draft.durationCtrl,
                              keyboardType: TextInputType.number,
                              decoration: const InputDecoration(labelText: 'Days', isDense: true),
                            ),
                          ),
                        ],
                      ),
                    ],
                    const SizedBox(height: 12),
                    Wrap(
                      spacing: 8,
                      runSpacing: 8,
                      children: <Widget>[
                        FilledButton.icon(
                          key: Key('confirm_amber_fact_${fact.id}'),
                          onPressed: _busy ? null : () => _confirmAmberAndActivate(fact),
                          icon: const ExcludeSemantics(child: Icon(Icons.verified_outlined)),
                          label: Text(
                            fact.factType == 'MEDICATION' ? 'Confirm & Add to Pillbox' : 'Confirm Verified',
                          ),
                        ),
                        OutlinedButton(
                          onPressed: _busy ? null : () => _rejectFact(fact),
                          child: const Text('Dismiss'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            );
          }),
        ],

        // 2. MedGemma 2 Multilingual Patient Brief
        if (_patientBrief != null) ...<Widget>[
          SectionCard(
            tintColor: colors.bgSubtle,
            borderColor: colors.brand,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                Row(
                  children: <Widget>[
                    Expanded(
                      child: SectionHeading(
                        'MedGemma 2 Daily Care Brief',
                        style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w800),
                      ),
                    ),
                    StatusPill(
                      label: '${_patientBrief!.pillTaken}/${_patientBrief!.pillTotal} Taken',
                      icon: Icons.medication_rounded,
                      background: colors.successSoft,
                      foreground: colors.successDark,
                    ),
                  ],
                ),
                const SizedBox(height: 6),
                SingleChildScrollView(
                  scrollDirection: Axis.horizontal,
                  child: Row(
                    children: kSupportedLocales.map((loc) {
                      final active = _briefLocale == loc.code;
                      return Padding(
                        padding: const EdgeInsets.only(right: 6),
                        child: ChoiceChip(
                          label: Text(loc.nativeName),
                          selected: active,
                          onSelected: (_) => _reloadPatientBriefOnly(loc.code),
                        ),
                      );
                    }).toList(),
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  _patientBrief!.plainSummary,
                  style: Theme.of(context).textTheme.bodyMedium?.copyWith(fontWeight: FontWeight.w600, height: 1.45),
                ),
                if (_patientBrief!.caregiverNotice != null) ...<Widget>[
                  const SizedBox(height: 8),
                  Container(
                    padding: const EdgeInsets.all(10),
                    decoration: BoxDecoration(
                      color: colors.amberSoft,
                      borderRadius: BorderRadius.circular(10),
                      border: Border.all(color: colors.amberBorder),
                    ),
                    child: Text(
                      _patientBrief!.caregiverNotice!,
                      style: TextStyle(fontSize: 12.5, fontWeight: FontWeight.w700, color: colors.amberDark),
                    ),
                  ),
                ],
                if (_patientBrief!.driftPrompts.isNotEmpty) ...<Widget>[
                  const SizedBox(height: 10),
                  Text('Questions for your next doctor visit:',
                      style: TextStyle(fontWeight: FontWeight.w800, fontSize: 12.5, color: colors.brandDark)),
                  const SizedBox(height: 4),
                  ..._patientBrief!.driftPrompts.map(
                    (q) => Padding(
                      padding: const EdgeInsets.only(bottom: 4),
                      child: Text('• $q', style: Theme.of(context).textTheme.bodySmall),
                    ),
                  ),
                ],
                const SizedBox(height: 6),
                Text(
                  'Grounded Engine: ${_patientBrief!.modelVersion} (${_patientBrief!.inferenceBackend})',
                  style: const TextStyle(fontSize: 11, color: AarogyaTokens.textMuted),
                ),
              ],
            ),
          ),
          const SizedBox(height: 14),
        ],

        // 3. Silent-Drift 12-Month Biomarker Sparklines
        if (_patientBrief != null && _patientBrief!.biomarkerDeltas.isNotEmpty) ...<Widget>[
          const SectionHeaderRow(title: 'Silent-Drift 12-Month Baseline Radar'),
          const SizedBox(height: 6),
          ..._patientBrief!.biomarkerDeltas.map(
            (delta) => Padding(
              padding: const EdgeInsets.only(bottom: 10),
              child: BiomarkerSparklineCard(
                delta: delta,
                onInspectSource: _previewDocument,
              ),
            ),
          ),
        ],

        // 4. Reviewed Records Vault (Download + Share with Doctor Brief Toggle)
        if (_documents.isNotEmpty) ...<Widget>[
          SectionHeaderRow(title: 'Reviewed Records Vault (${_documents.length})'),
          const SizedBox(height: 6),
          ..._documents.map(
            (doc) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: SectionCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(
                          child: Text(
                            doc.title,
                            style: const TextStyle(fontWeight: FontWeight.w800),
                          ),
                        ),
                        StatusPill(
                          label: doc.shareWithBrief ? 'In Doctor Brief' : 'Private Vault',
                          icon: doc.shareWithBrief ? Icons.visibility_outlined : Icons.lock_outline,
                          background: doc.shareWithBrief ? colors.successSoft : colors.bgSubtle,
                          foreground: doc.shareWithBrief ? colors.successDark : AarogyaTokens.textMuted,
                        ),
                      ],
                    ),
                    const SizedBox(height: 4),
                    Text(
                      '${doc.documentDate ?? doc.createdAt.substring(0, 10)} · ${doc.sourceKind} · ${doc.modelVersion ?? "medgemma-2"}',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 8),
                    Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      children: <Widget>[
                        OutlinedButton.icon(
                          onPressed: _busy ? null : () => _previewDocument(doc.id),
                          icon: const Icon(Icons.download_outlined, size: 18),
                          label: const Text('View / Download'),
                        ),
                        TextButton.icon(
                          onPressed: _busy ? null : () => _toggleDocSharing(doc),
                          icon: Icon(doc.shareWithBrief ? Icons.visibility_off_outlined : Icons.share_outlined, size: 18),
                          label: Text(doc.shareWithBrief ? 'Remove from Brief' : 'Share with Brief'),
                        ),
                      ],
                    ),
                  ],
                ),
              ),
            ),
          ),
          const SizedBox(height: 8),
        ],

        // 5. Expandable Safety Gate Presets (INV-07 test helpers kept neat)
        SectionCard(
          child: ExpansionTile(
            tilePadding: EdgeInsets.zero,
            title: const Text('MedGemma 2 Safety Gate Presets (INV-07)', style: TextStyle(fontWeight: FontWeight.w800)),
            subtitle: const Text('Test normal Rx, unmapped salt (AC-04), or ambiguous decimal blocking'),
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.tonal(
                    onPressed: _busy ? null : () => _uploadPresetScenario('Telma-H Sample Rx', 'MOCK_NORMAL'),
                    child: const Text('Upload Normal Rx'),
                  ),
                  FilledButton.tonal(
                    onPressed: _busy ? null : () => _uploadPresetScenario('Unmapped Salt Test', 'MOCK_UNMAPPED_SALT'),
                    child: const Text('0.99 Unmapped Salt (AC-04)'),
                  ),
                  FilledButton.tonal(
                    onPressed: _busy ? null : () => _uploadPresetScenario('Ambiguous Decimal Test', 'MOCK_AMBIGUOUS_DECIMAL'),
                    child: const Text('Ambiguous Decimal (INV-07)'),
                  ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),

        // 6. Verified Clinical Facts & Provenance Proof Inspector
        SectionHeaderRow(title: 'Verified Timeline & Source Provenance (${verifiedFacts.length})'),
        const SizedBox(height: 6),
        StateBoundary(
          isLoading: _loading,
          errorText: _error,
          isEmpty: verifiedFacts.isEmpty && amberFacts.isEmpty,
          emptyTitle: 'No Health Twin facts yet',
          emptySubtitle: 'Tap "Add Prescription / Lab" above to extract & verify records with MedGemma 2.',
          onRetry: _load,
          child: Column(
            children: verifiedFacts.map((fact) {
              return Padding(
                padding: const EdgeInsets.only(bottom: 8),
                child: SectionCard(
                  onTap: () => _inspectEvidence(fact.id),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: <Widget>[
                            Text(fact.verbatimText, style: const TextStyle(fontWeight: FontWeight.w700)),
                            const SizedBox(height: 4),
                            Text(
                              '${fact.factType} · ${fact.evidenceKind} · ${fact.normalizedCode ?? "No code"} ${fact.normalizedValue ?? ""}',
                              style: Theme.of(context).textTheme.bodySmall,
                            ),
                          ],
                        ),
                      ),
                      const SizedBox(width: 8),
                      StatusPill(
                        label: fact.reviewStatus,
                        icon: Icons.verified,
                        background: colors.successSoft,
                        foreground: colors.successDark,
                      ),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
        ),
        if (_selectedEvidence != null) ...<Widget>[
          const SizedBox(height: 12),
          SectionCard(
            tintColor: colors.bgSubtle,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SectionHeading('Provenance Inspector (${_selectedEvidence!.evidenceKind})'),
                const SizedBox(height: 6),
                Text('Verbatim: ${_selectedEvidence!.verbatimText}'),
                if (_selectedEvidence!.bboxNormalized != null)
                  Text('Bounding Box: ${_selectedEvidence!.bboxNormalized} (p.${_selectedEvidence!.pageNum ?? 1})'),
                if (_selectedEvidence!.signature != null) Text('Signature: ${_selectedEvidence!.signature}'),
                if (_selectedEvidence!.accessionFieldPath != null)
                  Text('Accession Field: ${_selectedEvidence!.accessionFieldPath}'),
                Text('Prior Amended Versions: ${_selectedEvidence!.priorVersions.length}'),
              ],
            ),
          ),
        ],
      ],
    );
  }
}

class _AddRecordSheet extends StatefulWidget {
  const _AddRecordSheet({required this.controller});

  final AppController controller;

  @override
  State<_AddRecordSheet> createState() => _AddRecordSheetState();
}

class _AddRecordSheetState extends State<_AddRecordSheet> {
  final TextEditingController _titleCtrl = TextEditingController(text: 'Apollo Cardiology OPD Note');
  final TextEditingController _dateCtrl = TextEditingController(
    text: DateTime.now().toIso8601String().substring(0, 10),
  );
  final TextEditingController _rawTextCtrl = TextEditingController(
    text: 'Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30 days',
  );
  bool _shareWithBrief = true;
  bool _useFileMode = false;
  bool _submitting = false;
  String? _pickedFileName;
  String? _pickedMimeType;
  String? _pickedBase64;
  String? _error;

  @override
  void dispose() {
    _titleCtrl.dispose();
    _dateCtrl.dispose();
    _rawTextCtrl.dispose();
    super.dispose();
  }

  Future<void> _pickFile() async {
    try {
      final file = await FilePicker.pickFile(
        type: FileType.custom,
        allowedExtensions: <String>['jpg', 'jpeg', 'png', 'pdf', 'txt'],
      );
      if (file == null) return;
      final bytes = await file.readAsBytes();
      if (bytes.isEmpty) return;
      final ext = (file.extension ?? '').toLowerCase();
      final mime = ext == 'pdf'
          ? 'application/pdf'
          : ext == 'png'
              ? 'image/png'
              : ext == 'txt'
                  ? 'text/plain'
                  : 'image/jpeg';
      setState(() {
        _pickedFileName = file.name;
        _pickedMimeType = mime;
        _pickedBase64 = base64Encode(bytes);
        if (_titleCtrl.text.trim().isEmpty || _titleCtrl.text == 'Apollo Cardiology OPD Note') {
          _titleCtrl.text = file.name;
        }
        _error = null;
      });
    } catch (err) {
      setState(() => _error = 'Could not read file: $err');
    }
  }

  Future<void> _submit() async {
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final rawText = _rawTextCtrl.text.trim();
      if (_useFileMode && (_pickedBase64 == null || _pickedBase64!.isEmpty)) {
        setState(() {
          _error = 'Pick a JPG/PNG/PDF prescription or switch to Paste Raw Rx Text.';
          _submitting = false;
        });
        return;
      }
      if (!_useFileMode && rawText.length < 2) {
        setState(() {
          _error = 'Paste prescription or lab text (e.g. Tab. Telma-H 40/12.5 mg 1-0-0).';
          _submitting = false;
        });
        return;
      }

      final token = widget.controller.session?.accessToken;
      if (token == null || token.isEmpty) {
        setState(() {
          _error = 'Sign in first before uploading records.';
          _submitting = false;
        });
        return;
      }
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/twin/documents',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'source_kind': (_pickedMimeType == 'application/pdf') ? 'UPLOAD_PDF' : 'UPLOAD_PHOTO',
          'mime_type': _useFileMode ? (_pickedMimeType ?? 'image/jpeg') : 'text/plain',
          'page_count': 1,
          if (_useFileMode && _pickedBase64 != null) 'content_base64': _pickedBase64,
          if (rawText.isNotEmpty) 'raw_text': rawText,
          'title': _titleCtrl.text.trim().isEmpty ? 'Clinical Prescription' : _titleCtrl.text.trim(),
          if (RegExp(r'^\d{4}-\d{2}-\d{2}$').hasMatch(_dateCtrl.text.trim()))
            'document_date': _dateCtrl.text.trim(),
          'share_with_brief': _shareWithBrief,
        },
      );
      if (mounted) Navigator.of(context).pop(true);
    } on ApiException catch (err) {
      if (mounted) setState(() => _error = err.toString());
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final bottomInset = MediaQuery.of(context).viewInsets.bottom;
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(16, 4, 16, bottomInset + 20),
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading('Add Prescription / Lab Record', style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 4),
              Text(
                'MedGemma 2 extracts raw Rx lines, checks NFI-2026 formulary safety (<0.85 enters Amber Review), and prepares Pillbox updates.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              Row(
                children: <Widget>[
                  Expanded(
                    child: ChoiceChip(
                      label: const Text('Paste Raw Rx Text'),
                      selected: !_useFileMode,
                      onSelected: (_) => setState(() => _useFileMode = false),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: ChoiceChip(
                      label: const Text('Upload Scan / PDF'),
                      selected: _useFileMode,
                      onSelected: (_) => setState(() => _useFileMode = true),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _titleCtrl,
                decoration: const InputDecoration(labelText: 'Record Title'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _dateCtrl,
                decoration: const InputDecoration(labelText: 'Document Date (YYYY-MM-DD)'),
              ),
              const SizedBox(height: 8),
              if (_useFileMode) ...<Widget>[
                OutlinedButton.icon(
                  onPressed: _submitting ? null : _pickFile,
                  icon: const Icon(Icons.upload_file_rounded),
                  label: Text(_pickedFileName == null ? 'Choose JPG / PNG / PDF' : 'Picked: $_pickedFileName'),
                ),
                const SizedBox(height: 8),
              ],
              TextField(
                controller: _rawTextCtrl,
                maxLines: 3,
                decoration: InputDecoration(
                  labelText: _useFileMode ? 'Optional OCR Hint / Notes' : 'Raw Prescription / Lab Text',
                  hintText: 'Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30 days',
                ),
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: <Widget>[
                  ActionChip(
                    label: const Text('Sample: Telma-H Rx'),
                    onPressed: () => setState(() {
                      _titleCtrl.text = 'Dr. Rao Cardiology Rx';
                      _rawTextCtrl.text = 'Tab. Telma-H 40/12.5 mg 1-0-0 (BF) x 30d';
                    }),
                  ),
                  ActionChip(
                    label: const Text('Sample: HbA1c Lab'),
                    onPressed: () => setState(() {
                      _titleCtrl.text = 'Metabolic Lab Update';
                      _rawTextCtrl.text = 'HbA1c 6.8% · Serum Creatinine 1.12 mg/dL';
                    }),
                  ),
                ],
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _shareWithBrief,
                onChanged: (v) => setState(() => _shareWithBrief = v),
                title: const Text('Include in Doctor 60s Brief'),
              ),
              if (_error != null) ...<Widget>[
                const SizedBox(height: 6),
                Text(_error!, style: TextStyle(color: AarogyaSemanticColors.of(context).dangerDark, fontWeight: FontWeight.w700)),
              ],
              const SizedBox(height: 10),
              SizedBox(
                width: double.infinity,
                child: FilledButton.icon(
                  onPressed: _submitting ? null : _submit,
                  icon: const ExcludeSemantics(child: Icon(Icons.auto_awesome_rounded)),
                  label: Text(_submitting ? 'Running MedGemma 2 Extraction...' : 'Encrypt & Extract with MedGemma 2'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SchedulePreset {
  final String label;
  final String freqCode;
  final String mealTiming;
  final List<String> times;

  const _SchedulePreset({
    required this.label,
    required this.freqCode,
    required this.mealTiming,
    required this.times,
  });
}

const List<_SchedulePreset> _kSchedulePresets = <_SchedulePreset>[
  _SchedulePreset(label: '1-0-0 Before Breakfast (07:30)', freqCode: 'OD', mealTiming: 'BEFORE_MEAL', times: <String>['07:30']),
  _SchedulePreset(label: '1-0-1 After Meals (08:00, 20:00)', freqCode: 'BD', mealTiming: 'AFTER_MEAL', times: <String>['08:00', '20:00']),
  _SchedulePreset(label: '0-0-1 Bedtime (21:30)', freqCode: 'HS', mealTiming: 'AFTER_MEAL', times: <String>['21:30']),
  _SchedulePreset(label: '1-1-1 After Meals (TID)', freqCode: 'TID', mealTiming: 'AFTER_MEAL', times: <String>['08:00', '13:30', '20:00']),
];

class _VerifyDraft {
  _VerifyDraft({
    required this.brandCtrl,
    required this.strengthCtrl,
    required this.durationCtrl,
    required this.saltCode,
    required this.schedulePreset,
  });

  final TextEditingController brandCtrl;
  final TextEditingController strengthCtrl;
  final TextEditingController durationCtrl;
  String saltCode;
  _SchedulePreset schedulePreset;

  factory _VerifyDraft.fromFact(ClinicalFact fact, List<NfiSaltEntry> salts) {
    final meta = fact.metadata;
    final brand = meta['brandName']?.toString() ?? fact.verbatimText.split('(').first.trim();
    final strength = meta['strength']?.toString() ?? '40/12.5mg';
    final duration = meta['durationDays']?.toString() ?? '30';
    final freq = meta['frequency']?.toString() ?? '';
    final meal = meta['mealTiming']?.toString() ?? '';

    var preset = _kSchedulePresets.first;
    if (freq == 'BD' || freq == '1-0-1') {
      preset = _kSchedulePresets[1];
    } else if (freq == 'HS' || freq == '0-0-1') {
      preset = _kSchedulePresets[2];
    } else if (freq == 'TID' || freq == '1-1-1') {
      preset = _kSchedulePresets[3];
    } else if (meal == 'AFTER_MEAL' && freq == 'OD') {
      preset = _kSchedulePresets[2];
    }

    final defaultSalt = (fact.normalizedCode != null && salts.any((s) => s.saltCode == fact.normalizedCode))
        ? fact.normalizedCode!
        : (salts.isNotEmpty ? salts.first.saltCode : 'NFI-TELM-H');

    return _VerifyDraft(
      brandCtrl: TextEditingController(text: brand),
      strengthCtrl: TextEditingController(text: strength),
      durationCtrl: TextEditingController(text: duration),
      saltCode: defaultSalt,
      schedulePreset: preset,
    );
  }
}
