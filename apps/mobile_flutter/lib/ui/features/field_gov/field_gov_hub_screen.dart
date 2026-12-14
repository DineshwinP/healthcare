import 'package:material_ui/material_ui.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';
import 'field_partner_section.dart';
import 'governance_section.dart';

class FieldGovHubScreen extends StatefulWidget {
  const FieldGovHubScreen({
    super.key,
    required this.controller,
    this.initialTab = 'field',
  });

  final AppController controller;
  final String initialTab;

  @override
  State<FieldGovHubScreen> createState() => _FieldGovHubScreenState();
}

class _FieldGovHubScreenState extends State<FieldGovHubScreen> {
  late String _tab;

  @override
  void initState() {
    super.initState();
    _tab = widget.initialTab == 'governance' ? 'governance' : 'field';
  }

  @override
  void didUpdateWidget(covariant FieldGovHubScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTab != oldWidget.initialTab) {
      _tab = widget.initialTab == 'governance' ? 'governance' : 'field';
    }
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final colors = AarogyaSemanticColors.of(context);
        final segments = <({String id, String label, IconData icon, Color accent, Color soft})>[
          (
            id: 'field',
            label: 'Field Partner',
            icon: Icons.airport_shuttle_rounded,
            accent: colors.successDark,
            soft: colors.successSoft,
          ),
          (
            id: 'governance',
            label: 'Governance Ops',
            icon: Icons.gavel_rounded,
            accent: colors.purple,
            soft: colors.purpleSoft,
          ),
        ];

        return ListView(
          key: const Key('field_gov_scroll'),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            WorkspaceHeroCard(
              badge: 'FIELD CREW PWA & STATUTORY GOVERNANCE',
              title: 'Field Partner Dispatch & Dual Breach Clocks',
              subtitle: 'Driver route isolation (403 on PHI), Paramedic emergency card, RN OTP shifts, 6h CERT-In & 72h DPBI compliance.',
              gradientColors: <Color>[colors.purple, const Color(0xFF4C1D95)],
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
            if (_tab == 'field') FieldPartnerSection(controller: widget.controller),
            if (_tab == 'governance') GovernanceSection(controller: widget.controller),
          ],
        );
      },
    );
  }
}
