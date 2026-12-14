import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class PillboxSection extends StatefulWidget {
  const PillboxSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<PillboxSection> createState() => _PillboxSectionState();
}

class _PillboxSectionState extends State<PillboxSection> {
  final Uuid _uuid = const Uuid();
  final TextEditingController _reconcileCountCtrl = TextEditingController(text: '24');
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  List<DoseOccurrence> _occurrences = <DoseOccurrence>[];
  List<OfflineDoseAction> _queuedOffline = <OfflineDoseAction>[];
  Map<String, dynamic>? _refillForecast;

  @override
  void initState() {
    super.initState();
    _loadData();
  }

  @override
  void dispose() {
    _reconcileCountCtrl.dispose();
    super.dispose();
  }

  Future<void> _loadData() async {
    setState(() {
      _loading = true;
      _errorText = null;
    });
    final memberId = widget.controller.activeMemberId;
    try {
      final queue = await widget.controller.offlineStore.loadQueuedOfflineDoses(memberId);
      if (!widget.controller.isOnline) {
        final cached = await widget.controller.offlineStore.loadEncryptedPillbox(memberId);
        if (mounted) {
          setState(() {
            _queuedOffline = queue;
            _occurrences = cached?.occurrences ?? <DoseOccurrence>[];
            widget.controller.setLastSyncedAt(cached?.lastSyncedAt);
            _statusMsg = cached == null
                ? 'Offline and no local AES-256-GCM snapshot saved yet.'
                : 'Loaded encrypted offline snapshot (synced ${cached.lastSyncedAt}).';
          });
        }
        return;
      }

      final token = widget.controller.session?.accessToken;
      if (token == null || token.isEmpty) {
        if (mounted) setState(() => _queuedOffline = queue);
        return;
      }

      // Flush any queued offline confirmations causally via idempotent client_action_id
      for (final action in queue) {
        try {
          await widget.controller.apiClient.requestJson(
            ApiTarget.core,
            '/v2/pillbox/occurrences/${action.occurrenceId}/confirm',
            method: 'POST',
            token: token,
            idempotencyKey: action.clientActionId,
            memberScoped: true,
            body: <String, dynamic>{
              'taken_at': action.takenAt,
              'client_action_id': action.clientActionId,
            },
          );
          await widget.controller.offlineStore.removeQueuedOfflineDose(memberId, action.clientActionId);
        } catch (_) {
          // Keep failed sync action queued safely
        }
      }

      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pillbox/occurrences?member_id=$memberId',
        token: token,
        memberScoped: true,
      );
      final parsed = asJsonMapList(res['occurrences']).map(DoseOccurrence.fromJson).toList();
      final syncedAt = await widget.controller.offlineStore.saveEncryptedPillbox(memberId, parsed);
      widget.controller.setLastSyncedAt(syncedAt);

      final orderId = parsed.isNotEmpty ? parsed.first.medicationOrderId : PilotIds.sampleMedOrderId;
      Map<String, dynamic>? refillRes;
      try {
        refillRes = await widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/refills/ledger?member_id=$memberId&medication_order_id=$orderId',
          token: token,
          memberScoped: true,
        );
      } catch (_) {
        refillRes = null;
      }

      final remainingQueue = await widget.controller.offlineStore.loadQueuedOfflineDoses(memberId);
      if (mounted) {
        setState(() {
          _occurrences = parsed;
          _queuedOffline = remainingQueue;
          _refillForecast = refillRes;
        });
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _cacheOfflineSnapshot() async {
    final toSave = _occurrences.isNotEmpty
        ? _occurrences
        : <DoseOccurrence>[
            const DoseOccurrence(
              id: PilotIds.sampleDoseOccurrenceId,
              medicationOrderId: PilotIds.sampleMedOrderId,
              scheduledAt: '2026-12-12T08:00:00Z',
              effectiveGraceAt: '2026-12-12T09:00:00Z',
              status: 'DUE',
              snoozeCount: 0,
              snoozeTotalMin: 0,
              takenAt: null,
              escalatedAt: null,
              brandName: 'Glycomet 500',
              nfiSaltCode: 'NFI-MET-500',
              strength: '500mg',
              mealTiming: 'AFTER_MEAL',
              doseValue: '1',
              doseUnit: 'tablet',
            ),
          ];
    final synced = await widget.controller.offlineStore
        .saveEncryptedPillbox(widget.controller.activeMemberId, toSave);
    widget.controller.setLastSyncedAt(synced);
    setState(() {
      _occurrences = toSave;
      _statusMsg = 'Saved AES-256-GCM encrypted offline Pillbox snapshot ($synced).';
    });
  }

  Future<void> _confirmDose(DoseOccurrence occ) async {
    final actionId = _uuid.v4();
    final nowIso = DateTime.now().toUtc().toIso8601String();
    if (!widget.controller.isOnline) {
      await widget.controller.offlineStore.enqueueOfflineDose(
        OfflineDoseAction(
          clientActionId: actionId,
          occurrenceId: occ.id,
          memberId: widget.controller.activeMemberId,
          takenAt: nowIso,
        ),
      );
      final updated = _occurrences
          .map(
            (e) => e.id == occ.id
                ? DoseOccurrence(
                    id: e.id,
                    medicationOrderId: e.medicationOrderId,
                    scheduledAt: e.scheduledAt,
                    effectiveGraceAt: e.effectiveGraceAt,
                    status: 'TAKEN',
                    snoozeCount: e.snoozeCount,
                    snoozeTotalMin: e.snoozeTotalMin,
                    takenAt: nowIso,
                    escalatedAt: e.escalatedAt,
                    brandName: e.brandName,
                    nfiSaltCode: e.nfiSaltCode,
                    strength: e.strength,
                    mealTiming: e.mealTiming,
                    doseValue: e.doseValue,
                    doseUnit: e.doseUnit,
                  )
                : e,
          )
          .toList();
      await widget.controller.offlineStore
          .saveEncryptedPillbox(widget.controller.activeMemberId, updated);
      final q = await widget.controller.offlineStore
          .loadQueuedOfflineDoses(widget.controller.activeMemberId);
      setState(() {
        _occurrences = updated;
        _queuedOffline = q;
        _statusMsg = 'Dose Confirmed offline & encrypted (${q.length} queued for reconnect sync).';
      });
      return;
    }

    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() => _loading = true);
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pillbox/occurrences/${occ.id}/confirm',
        method: 'POST',
        token: token,
        idempotencyKey: actionId,
        memberScoped: true,
        body: <String, dynamic>{'taken_at': nowIso, 'client_action_id': actionId},
      );
      setState(() => _statusMsg = 'Confirmed dose Taken · Single refill debit recorded.');
      await _loadData();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _snoozeDose(DoseOccurrence occ, int minutes) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty || !widget.controller.isOnline) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pillbox/occurrences/${occ.id}/snooze',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{'snooze_minutes': minutes},
      );
      setState(() => _statusMsg = 'Snoozed +${minutes}m (max cap: 2 snoozes / 45m total).');
      await _loadData();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _reconcileCount() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty || !widget.controller.isOnline) return;
    final counted = double.tryParse(_reconcileCountCtrl.text.trim()) ?? 24;
    final orderId =
        _occurrences.isNotEmpty ? _occurrences.first.medicationOrderId : PilotIds.sampleMedOrderId;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/refills/reconcile',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'medication_order_id': orderId,
          'counted_units': counted,
          'reconcile_ref_id': _uuid.v4(),
        },
      );
      setState(() => _statusMsg = 'Manual refill count anchored ($counted units).');
      await _loadData();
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

  String _mealWindowFor(DoseOccurrence occ) {
    final dt = DateTime.tryParse(occ.scheduledAt)?.toLocal();
    if (dt == null) return 'Scheduled Window';
    final h = dt.hour;
    if (h < 12) return 'Morning';
    if (h < 17) return 'Afternoon';
    if (h < 21) return 'Evening';
    return 'Night';
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final forecast = _refillForecast != null ? asJsonMap(_refillForecast!['forecast']) : null;
    final forecastStatus = forecast?['status']?.toString() ?? 'OK';
    final needsCount = forecastStatus == 'COUNT_REQUIRED' ||
        (forecast != null &&
            (asInt(forecast['conservativeUnits'], fallback: 0) < 0 ||
                forecast['optimisticDaysRemaining'] == null));

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        QuickRoleAuthCard(
          controller: widget.controller,
          roleLabel: 'Patient (Self)',
          phone: '+919848000001',
          onSignedIn: _loadData,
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
              const SectionHeading('Offline Encrypted Sync & Queue'),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  FilledButton.icon(
                    key: const Key('pillbox_save_offline_btn'),
                    onPressed: _cacheOfflineSnapshot,
                    icon: const ExcludeSemantics(child: Icon(Icons.lock_outline)),
                    label: const Text('Save Encrypted Offline'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _loadData,
                    icon: const ExcludeSemantics(child: Icon(Icons.sync)),
                    label: const Text('Refresh / Sync Queue'),
                  ),
                  if (_queuedOffline.isNotEmpty)
                    StatusPill(
                      label: '${_queuedOffline.length} Queued Offline',
                      icon: Icons.cloud_upload,
                      background: colors.amberSoft,
                      foreground: colors.amberDark,
                    ),
                ],
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        if (_occurrences.isNotEmpty) ...<Widget>[
          Builder(
            builder: (context) {
              final takenCount = _occurrences.where((o) => o.status == 'TAKEN').length;
              final totalCount = _occurrences.length;
              final progress = totalCount == 0 ? 0.0 : takenCount / totalCount;
              return SectionCard(
                tintColor: colors.successSoft,
                borderColor: colors.successDark,
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    Row(
                      children: <Widget>[
                        Expanded(
                          child: SectionHeading(
                            'Daily Adherence Progress',
                            style: Theme.of(context).textTheme.titleMedium,
                          ),
                        ),
                        StatusPill(
                          label: '$takenCount / $totalCount Taken',
                          icon: Icons.check_circle_rounded,
                          background: Colors.white,
                          foreground: colors.successDark,
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    ClipRRect(
                      borderRadius: BorderRadius.circular(999),
                      child: LinearProgressIndicator(
                        value: progress,
                        minHeight: 8,
                        backgroundColor: Colors.white,
                        color: colors.successDark,
                      ),
                    ),
                  ],
                ),
              );
            },
          ),
          const SizedBox(height: 12),
        ],
        if (forecast != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: SectionCard(
              tintColor: needsCount ? colors.amberSoft : Colors.white,
              borderColor: needsCount ? colors.amberBorder : null,
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: <Widget>[
                      SectionHeading(
                        'Refill Runway Ledger',
                        style: Theme.of(context).textTheme.titleMedium,
                      ),
                      StatusPill(
                        label: needsCount ? 'COUNT_REQUIRED' : forecastStatus,
                        icon: needsCount ? Icons.inventory_2_outlined : Icons.verified_outlined,
                        background: needsCount ? Colors.white : colors.successSoft,
                        foreground: needsCount ? colors.amberDark : colors.successDark,
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Optimistic: ${forecast["optimisticUnits"]} units (${forecast["optimisticDaysRemaining"] ?? "COUNT_REQUIRED"}d) · '
                    'Conservative: ${forecast["conservativeUnits"]} units (${forecast["conservativeDaysRemaining"] ?? "COUNT_REQUIRED"}d)',
                  ),
                  const SizedBox(height: 8),
                  LayoutBuilder(
                    builder: (context, constraints) {
                      final field = TextField(
                        controller: _reconcileCountCtrl,
                        keyboardType: TextInputType.number,
                        textInputAction: TextInputAction.done,
                        decoration: const InputDecoration(labelText: 'Manual Strip Count'),
                      );
                      final btn = FilledButton(
                        onPressed: _loading || !widget.controller.isOnline ? null : _reconcileCount,
                        child: const Text('Anchor Count'),
                      );
                      if (constraints.maxWidth < 420) {
                        return Column(
                          crossAxisAlignment: CrossAxisAlignment.stretch,
                          children: <Widget>[field, const SizedBox(height: 8), btn],
                        );
                      }
                      return Row(
                        children: <Widget>[
                          Expanded(child: field),
                          const SizedBox(width: 8),
                          btn,
                        ],
                      );
                    },
                  ),
                ],
              ),
            ),
          ),
        const SectionHeading('Morning · Afternoon · Evening · Night Dose Schedule'),
        const SizedBox(height: 8),
        StateBoundary(
          isLoading: _loading,
          isEmpty: _occurrences.isEmpty,
          errorText: _errorText,
          emptyTitle: 'No dose occurrences loaded',
          emptySubtitle: 'Sign in or tap Save Encrypted Offline to initialize pillbox.',
          onRetry: _loadData,
          child: Column(
            children: _occurrences.map((occ) {
              final taken = occ.status == 'TAKEN';
              final snoozeDisabled = taken || !widget.controller.isOnline || occ.snoozeCount >= 2;
              final windowLabel = _mealWindowFor(occ);
              return Padding(
                padding: const EdgeInsets.only(bottom: 10),
                child: SectionCard(
                  tintColor: taken ? colors.successSoft : Colors.white,
                  borderColor: taken ? colors.successDark : null,
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 8,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          StatusPill(
                            label: windowLabel,
                            icon: Icons.wb_sunny_outlined,
                            background: colors.blueSoft,
                            foreground: colors.blue,
                          ),
                          StatusPill(
                            label: occ.status,
                            icon: taken ? Icons.check_circle : Icons.schedule,
                            background: taken ? Colors.white : colors.amberSoft,
                            foreground: taken ? colors.successDark : colors.amberDark,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Text(
                        '${occ.brandName} · ${occ.strength}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        '${occ.doseValue} ${occ.doseUnit} · ${occ.mealTiming} · Scheduled ${_formatReadableIso(occ.scheduledAt)} · Snoozes: ${occ.snoozeCount}/2 (${occ.snoozeTotalMin}/45m)',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        children: <Widget>[
                          Semantics(
                            hint: taken ? '${occ.brandName} already taken' : 'Confirm ${occ.brandName} ${occ.strength} taken',
                            child: FilledButton.icon(
                              onPressed: taken ? null : () => _confirmDose(occ),
                              icon: const ExcludeSemantics(child: Icon(Icons.check)),
                              label: Text(taken ? 'Taken' : 'Take Dose'),
                            ),
                          ),
                          Semantics(
                            hint: 'Snooze ${occ.brandName} dose by 15 minutes',
                            child: OutlinedButton(
                              onPressed: snoozeDisabled ? null : () => _snoozeDose(occ, 15),
                              child: const Text('Snooze 15m'),
                            ),
                          ),
                          Semantics(
                            hint: 'Snooze ${occ.brandName} dose by 30 minutes',
                            child: OutlinedButton(
                              onPressed: snoozeDisabled ? null : () => _snoozeDose(occ, 30),
                              child: const Text('Snooze 30m'),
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
