import 'package:material_ui/material_ui.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';
import 'clinician_section.dart';
import 'diagnostics_payer_section.dart';
import 'hospital_section.dart';
import 'pharmacy_ops_section.dart';

class OpsHubScreen extends StatefulWidget {
  const OpsHubScreen({
    super.key,
    required this.controller,
    this.initialTab = 'clinician',
  });

  final AppController controller;
  final String initialTab;

  @override
  State<OpsHubScreen> createState() => _OpsHubScreenState();
}

class _OpsHubScreenState extends State<OpsHubScreen> {
  late String _tab;

  @override
  void initState() {
    super.initState();
    _tab = _normalize(widget.initialTab);
  }

  @override
  void didUpdateWidget(covariant OpsHubScreen oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.initialTab != oldWidget.initialTab) {
      _tab = _normalize(widget.initialTab);
    }
  }

  String _normalize(String raw) {
    const valid = <String>{'clinician', 'hospital', 'pharmacy', 'diagnostics', 'payer'};
    return valid.contains(raw) ? raw : 'clinician';
  }

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: widget.controller,
      builder: (context, _) {
        final colors = AarogyaSemanticColors.of(context);
        return ListView(
      key: const Key('ops_scroll'),
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        WorkspaceHeroCard(
          badge: 'INTERFACES 4–8 · PROVIDER, CLINICAL & PAYER B2B (MFA)',
          title: 'Clinical, Hospital, Pharmacy, Lab & Payer Control Plane',
          subtitle: 'Every institutional action enforces TOTP MFA, license validity, CAS locks & live consent audits.',
          gradientColors: <Color>[colors.blue, colors.blue],
        ),
        const SizedBox(height: 12),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: const <({String id, String label, IconData icon})>[
            (id: 'clinician', label: 'Clinician', icon: Icons.medical_services),
            (id: 'hospital', label: 'Hospital', icon: Icons.local_hospital),
            (id: 'pharmacy', label: 'Pharmacy Ops', icon: Icons.local_pharmacy),
            (id: 'diagnostics', label: 'Lab Ops', icon: Icons.biotech),
            (id: 'payer', label: 'Payer / TPA', icon: Icons.receipt_long),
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
        if (_tab == 'clinician') ClinicianSection(controller: widget.controller),
        if (_tab == 'hospital') HospitalSection(controller: widget.controller),
        if (_tab == 'pharmacy') PharmacyOpsSection(controller: widget.controller),
        if (_tab == 'diagnostics') DiagnosticsOpsSection(controller: widget.controller),
        if (_tab == 'payer') PayerSection(controller: widget.controller),
      ],
    );
      },
    );
  }
}
