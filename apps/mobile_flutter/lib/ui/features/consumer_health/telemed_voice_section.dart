import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class TelemedVoiceSection extends StatefulWidget {
  const TelemedVoiceSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<TelemedVoiceSection> createState() => _TelemedVoiceSectionState();
}

class _TelemedVoiceSectionState extends State<TelemedVoiceSection> {
  final TextEditingController _transcriptCtrl =
      TextEditingController(text: 'Mark morning Metformin tablet taken');
  String _selectedAction = 'MARK_DOSE_TAKEN';
  bool _loading = false;
  String? _errorText;
  String? _statusMsg;
  Map<String, dynamic>? _telemedSession;
  Map<String, dynamic>? _voicePlan;

  @override
  void dispose() {
    _transcriptCtrl.dispose();
    super.dispose();
  }

  Future<void> _mintTelemedSession({required String mode}) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _errorText = 'Please sign in first.');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/telemed/sessions',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'practitioner_id': PilotIds.userClinician1,
          'mode': mode,
        },
      );
      setState(() {
        _telemedSession = res;
        _statusMsg = 'Fresh LiveKit token minted (never replayed from idempotency cache).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _planVoiceAction() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _errorText = 'Please sign in first.');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/voice/actions/plan',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'locale': widget.controller.localeCode,
          'transcript_text': _transcriptCtrl.text.trim(),
        },
      );
      setState(() => _voicePlan = res);
      if (mounted) {
        await _showExplicitConfirmationModal(res);
      }
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  String _formatReadableIso(String raw) {
    final dt = DateTime.tryParse(raw);
    if (dt == null) return raw;
    return DateFormat('dd MMM yyyy, HH:mm:ss').format(dt.toLocal());
  }

  Future<void> _showExplicitConfirmationModal(Map<String, dynamic> plan) async {
    final recipient = plan['proposed_recipient']?.toString() ?? widget.controller.activeMember.fullName;
    final amountMinor = asInt(plan['proposed_amount_minor']);
    final expiresAt = plan['expires_at']?.toString() ??
        DateTime.now().toUtc().add(const Duration(minutes: 5)).toIso8601String();
    final action = plan['proposed_action']?.toString() ?? _selectedAction;

    final confirmed = await showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => AlertDialog(
        title: const Text('Confirm Voice Action (Mandatory Review)'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text('Transcript: ${_transcriptCtrl.text.trim()}'),
              const SizedBox(height: 8),
              Text('Action: $action', style: const TextStyle(fontWeight: FontWeight.w800)),
              Text('Recipient: $recipient'),
              Text('Amount: ${formatPaiseInr(amountMinor)}'),
              Text('Expires At: ${_formatReadableIso(expiresAt)}'),
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            child: const Text('Confirm Explicitly'),
          ),
        ],
      ),
    );

    if (confirmed != true) return;

    final token = widget.controller.session?.accessToken;
    if (token == null) return;
    setState(() => _loading = true);
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/voice/actions/confirm',
        method: 'POST',
        token: token,
        idempotencyKey: const Uuid().v4(),
        memberScoped: true,
        body: <String, dynamic>{
          'plan_id': plan['plan_id'],
          'edited_transcript': _transcriptCtrl.text.trim(),
          'confirmed_amount_minor': amountMinor,
          'confirmed_recipient': recipient,
          'confirmed_action': action,
          'expires_at': expiresAt,
        },
      );
      setState(() => _statusMsg = 'Voice action confirmed: ${res["status"]} (${res["confirmed_action"]})');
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
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Scheduled Teleconsultation (LiveKit + Audio Fallback)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : () => _mintTelemedSession(mode: 'INSTANT_VIDEO'),
                    icon: const ExcludeSemantics(child: Icon(Icons.video_call)),
                    label: const Text('Join Instant Video'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : () => _mintTelemedSession(mode: 'AUDIO_FALLBACK'),
                    icon: const ExcludeSemantics(child: Icon(Icons.phone_in_talk)),
                    label: const Text('Switch to Audio Fallback'),
                  ),
                ],
              ),
              if (_telemedSession != null) ...<Widget>[
                const SizedBox(height: 10),
                Text(
                  'Room: ${_telemedSession!["room_id"]} · Mode: ${_telemedSession!["mode"]} · Expires: ${_formatReadableIso(_telemedSession!["expires_at"]?.toString() ?? "")}',
                  style: const TextStyle(fontWeight: FontWeight.w700),
                ),
                Text(
                  'Fresh LiveKit Token (${(_telemedSession!["token"]?.toString() ?? "").length} chars)',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          tintColor: colors.purpleSoft,
          borderColor: colors.purple.withValues(alpha: 0.35),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  LivePulseDot(color: colors.dangerDark, size: 10),
                  SectionHeading(
                    '9-Language Voice Concierge',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  StatusPill(
                    label: widget.controller.localeCode.toUpperCase(),
                    icon: Icons.translate_rounded,
                    background: Colors.white,
                    foreground: colors.purple,
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                'Edit transcript below before confirming — amount, recipient & expiry require explicit review modal approval.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 10),
              TextField(
                controller: _transcriptCtrl,
                maxLines: 2,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Editable Voice Transcript'),
              ),
              const SizedBox(height: 8),
              DropdownButtonFormField<String>(
                isExpanded: true,
                initialValue: _selectedAction,
                decoration: const InputDecoration(labelText: 'Action Intent'),
                items: const <DropdownMenuItem<String>>[
                  DropdownMenuItem(value: 'MARK_DOSE_TAKEN', child: Text('MARK_DOSE_TAKEN')),
                  DropdownMenuItem(value: 'BOOK_LAB', child: Text('BOOK_LAB')),
                  DropdownMenuItem(value: 'REORDER_REFILL', child: Text('REORDER_REFILL')),
                  DropdownMenuItem(value: 'OPEN_SOS', child: Text('OPEN_SOS')),
                ],
                onChanged: (v) {
                  if (v != null) setState(() => _selectedAction = v);
                },
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: _loading ? null : _planVoiceAction,
                style: FilledButton.styleFrom(backgroundColor: colors.purple),
                icon: const ExcludeSemantics(child: Icon(Icons.mic_rounded)),
                label: const Text('Plan & Confirm Voice Action'),
              ),
              if (_voicePlan != null) ...<Widget>[
                const SizedBox(height: 8),
                Text('Last Plan ID: ${_voicePlan!["plan_id"]}', style: Theme.of(context).textTheme.bodySmall),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
