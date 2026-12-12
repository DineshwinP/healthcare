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
        return ListView(
      key: const Key('field_gov_scroll'),
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        WorkspaceHeroCard(
          badge: 'INTERFACES 9 & 10 · FIELD_PARTNER & GOVERNANCE_OPS',
          title: 'Field Partner Dispatch & Statutory Governance',
          subtitle: 'Sub-role enforced field crew mobile PWA + 2-person DPDP nominee & dual-clock CERT-In/DPBI breach console.',
          gradientColors: <Color>[colors.purple, colors.purple],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: const <({String id, String label, IconData icon})>[
            (id: 'field', label: 'Field Partner', icon: Icons.airport_shuttle),
            (id: 'governance', label: 'Governance Ops', icon: Icons.gavel),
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
        if (_tab == 'field') FieldPartnerSection(controller: widget.controller),
        if (_tab == 'governance') GovernanceSection(controller: widget.controller),
      ],
    );
      },
    );
  }
}
