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
        final segments = <({String id, String label, IconData icon, Color accent, Color soft})>[
          (
            id: 'clinician',
            label: 'Clinician',
            icon: Icons.medical_services_rounded,
            accent: colors.brandDark,
            soft: colors.brandSoft,
          ),
          (
            id: 'hospital',
            label: 'Hospital ER',
            icon: Icons.local_hospital_rounded,
            accent: colors.blue,
            soft: colors.blueSoft,
          ),
          (
            id: 'pharmacy',
            label: 'Pharmacy Ops',
            icon: Icons.local_pharmacy_rounded,
            accent: colors.successDark,
            soft: colors.successSoft,
          ),
          (
            id: 'diagnostics',
            label: 'Lab Ops',
            icon: Icons.biotech_rounded,
            accent: colors.purple,
            soft: colors.purpleSoft,
          ),
          (
            id: 'payer',
            label: 'Payer / TPA',
            icon: Icons.receipt_long_rounded,
            accent: colors.amberDark,
            soft: colors.amberSoft,
          ),
        ];

        return ListView(
          key: const Key('ops_scroll'),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            WorkspaceHeroCard(
              badge: 'PROVIDER & CLINICAL CONTROL PLANE (TOTP MFA)',
              title: 'Clinical, Hospital, Pharmacy, Lab & Payer Ops',
              subtitle: 'Role-scoped B2B execution enforcing TOTP MFA, CAS locks, license checks & live grant verification.',
              gradientColors: <Color>[colors.blue, const Color(0xFF3730A3)],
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
