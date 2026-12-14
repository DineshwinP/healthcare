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
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final colors = AarogyaSemanticColors.of(context);
        final member = widget.controller.activeMember;
        final segments = <({String id, String label, IconData icon, Color accent, Color soft})>[
          (
            id: 'twin',
            label: 'Health Twin',
            icon: Icons.monitor_heart_rounded,
            accent: colors.brandDark,
            soft: colors.brandSoft,
          ),
          (
            id: 'pillbox',
            label: 'Pillbox',
            icon: Icons.medication_rounded,
            accent: colors.successDark,
            soft: colors.successSoft,
          ),
          (
            id: 'store',
            label: 'Pharmacy & Labs',
            icon: Icons.storefront_rounded,
            accent: colors.blue,
            soft: colors.blueSoft,
          ),
          (
            id: 'family',
            label: 'Family & Consent',
            icon: Icons.family_restroom_rounded,
            accent: colors.purple,
            soft: colors.purpleSoft,
          ),
          (
            id: 'voice',
            label: 'Voice & Telemed',
            icon: Icons.mic_rounded,
            accent: colors.dangerDark,
            soft: colors.dangerSoft,
          ),
        ];

        return KeyedSubtree(
          key: ValueKey<int>(widget.controller.memberCacheEpoch),
          child: ListView(
            key: const Key('health_scroll'),
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
            children: <Widget>[
              WorkspaceHeroCard(
                badge: 'FAMILY HEALTH HUB · ${member.careTimezone}',
                title: '${member.fullName} (${member.relationship})',
                subtitle: 'Verified Health Twin, AES-256-GCM offline Pillbox, 10-min Pharmacy quotes, NABL Labs & 9-Language Voice.',
                gradientColors: <Color>[colors.brand, colors.brandDark],
              ),
              const SizedBox(height: 12),
              SingleChildScrollView(
                scrollDirection: Axis.horizontal,
                child: Row(
                  children: segments.map((item) {
                    final selected = _tab == item.id;
                    return Padding(
                      padding: const EdgeInsets.only(right: 8),
                      child: Semantics(
                        label: '${item.label} section',
                        selected: selected,
                        child: ChoiceChip(
                          avatar: ExcludeSemantics(
                            child: Icon(
                              item.icon,
                              size: 18,
                              color: selected ? item.accent : AarogyaTokens.textSecondary,
                            ),
                          ),
                          label: Text(
                            item.label,
                            style: TextStyle(
                              color: selected ? item.accent : AarogyaTokens.textPrimary,
                              fontWeight: FontWeight.w800,
                            ),
                          ),
                          selected: selected,
                          selectedColor: item.soft,
                          side: BorderSide(
                            color: selected ? item.accent : colors.borderStrong,
                            width: selected ? 1.6 : 1,
                          ),
                          onSelected: (_) => setState(() => _tab = item.id),
                        ),
                      ),
                    );
                  }).toList(),
                ),
              ),
              const SizedBox(height: 14),
              if (_tab == 'twin')
                TwinSection(
                  controller: widget.controller,
                  onOpenPillbox: () => setState(() => _tab = 'pillbox'),
                ),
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
