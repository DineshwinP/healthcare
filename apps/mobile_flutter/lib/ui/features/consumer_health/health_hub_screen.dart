import 'package:material_ui/material_ui.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';
import 'family_consent_section.dart';
import 'marketplace_section.dart';
import 'pillbox_section.dart';
import 'telemed_voice_section.dart';
import 'twin_section.dart';

class HealthHubScreen extends StatefulWidget {
  const HealthHubScreen({
    super.key,
    required this.controller,
    this.initialTab = 'twin',
  });

  final AppController controller;
  final String initialTab;

  @override
  State<HealthHubScreen> createState() => _HealthHubScreenState();
}

class _HealthHubScreenState extends State<HealthHubScreen> {
  late String _tab;

  @override
  void initState() {
    super.initState();
    _tab = _normalizeTab(widget.initialTab);
  }

  @override
  void didUpdateWidget(covariant HealthHubScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTab != oldWidget.initialTab) {
      _tab = _normalizeTab(widget.initialTab);
    }
  }

  String _normalizeTab(String raw) {
    const valid = <String>{'twin', 'pillbox', 'store', 'family', 'voice'};
    if (raw == 'pharmacy' || raw == 'diagnostics' || raw == 'care') return 'store';
    if (raw == 'consent') return 'family';
    if (raw == 'refills') return 'pillbox';
    return valid.contains(raw) ? raw : 'twin';
  }

  @override
  Widget build(BuildContext context) {
    // Listens to controller so memberCacheEpoch, offlinePreview & session state update live (INV-08).
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final colors = AarogyaSemanticColors.of(context);
        final member = widget.controller.activeMember;
        return KeyedSubtree(
      key: ValueKey<int>(widget.controller.memberCacheEpoch),
      child: ListView(
        key: const Key('health_scroll'),
        padding: const EdgeInsets.all(16),
        children: <Widget>[
          WorkspaceHeroCard(
            badge: 'INTERFACES 2 & 3 · PATIENT & FAMILY_CAREGIVER',
            title: 'Family Health Twin, Pillbox & Fulfilment',
            subtitle: 'Member: ${member.fullName} (${member.relationship}) · TZ: ${member.careTimezone}',
            gradientColors: <Color>[colors.brandDark, colors.brandDark],
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: const <({String id, String label, IconData icon})>[
              (id: 'twin', label: 'Twin', icon: Icons.monitor_heart),
              (id: 'pillbox', label: 'Pillbox', icon: Icons.medication),
              (id: 'store', label: 'Rx/Lab/Care', icon: Icons.storefront),
              (id: 'family', label: 'Family & Consent', icon: Icons.family_restroom),
              (id: 'voice', label: 'Telemed & Voice', icon: Icons.mic),
            ]
                .map(
                  (item) => Semantics(
                    label: '${item.label} section',
                    selected: _tab == item.id,
                    child: ChoiceChip(
                      avatar: ExcludeSemantics(child: Icon(item.icon, size: 18)),
                      label: Text(item.label),
                      selected: _tab == item.id,
                      onSelected: (_) => setState(() => _tab = item.id),
                    ),
                  ),
                )
                .toList(),
          ),
          const SizedBox(height: 14),
          if (_tab == 'twin') TwinSection(controller: widget.controller),
          if (_tab == 'pillbox') PillboxSection(controller: widget.controller),
          if (_tab == 'store') MarketplaceSection(controller: widget.controller),
          if (_tab == 'family') FamilyConsentSection(controller: widget.controller),
          if (_tab == 'voice') TelemedVoiceSection(controller: widget.controller),
        ],
      ),
    );
      },
    );
  }
}
