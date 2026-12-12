import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import '../../../l10n/app_localizations.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

enum _TileTone { danger, brand, blue, purple, success }

class _WorkspaceTileData {
  final int index;
  final String roleCode;
  final String title;
  final String subtitle;
  final String route;
  final String badge;
  final IconData icon;
  final _TileTone tone;

  const _WorkspaceTileData({
    required this.index,
    required this.roleCode,
    required this.title,
    required this.subtitle,
    required this.route,
    required this.badge,
    required this.icon,
    required this.tone,
  });

  (Color accent, Color softBg) resolveColors(AarogyaSemanticColors colors) {
    switch (tone) {
      case _TileTone.danger:
        return (colors.dangerDark, colors.dangerSoft);
      case _TileTone.brand:
        return (colors.brandDark, colors.brandSoft);
      case _TileTone.blue:
        return (colors.blue, colors.blueSoft);
      case _TileTone.purple:
        return (colors.purple, colors.purpleSoft);
      case _TileTone.success:
        return (colors.success, colors.successSoft);
    }
  }
}

const List<_WorkspaceTileData> _kAll10Workspaces = <_WorkspaceTileData>[
  _WorkspaceTileData(
    index: 1,
    roleCode: 'PUBLIC_EMERGENCY',
    title: 'Zero-Login Emergency SOS',
    subtitle: 'Roadside intake, GPS/landmark fallback, zero-commercial specialist ranking & ambulance.',
    route: '/sos',
    badge: 'INV-01 · INV-02',
    icon: Icons.emergency_outlined,
    tone: _TileTone.danger,
  ),
  _WorkspaceTileData(
    index: 2,
    roleCode: 'PATIENT',
    title: 'Family Health Twin & Provenance',
    subtitle: 'Document upload, AMBER_REVIEW safety gate, 3-mode provenance & amended history.',
    route: '/health?tab=twin',
    badge: 'INV-07 · AC-04/06',
    icon: Icons.monitor_heart_outlined,
    tone: _TileTone.brand,
  ),
  _WorkspaceTileData(
    index: 3,
    roleCode: 'FAMILY_CAREGIVER',
    title: 'Offline Pillbox, Family MPI & Store',
    subtitle: 'AES-256-GCM pillbox, 6-member DigiLocker gate, pharmacy 10m quotes, labs & home care.',
    route: '/health?tab=pillbox',
    badge: 'AC-08/11/15 · DPDP',
    icon: Icons.medication_outlined,
    tone: _TileTone.brand,
  ),
  _WorkspaceTileData(
    index: 4,
    roleCode: 'CLINICIAN',
    title: 'Clinician Loop 4B & Signed e-Rx',
    subtitle: 'CAS specialist accept/decline, split consent view, ICU transport upgrade & ML-DSA-65 e-Rx.',
    route: '/ops?tab=clinician',
    badge: 'INV-03/06/08',
    icon: Icons.medical_services_outlined,
    tone: _TileTone.brand,
  ),
  _WorkspaceTileData(
    index: 5,
    roleCode: 'HOSPITAL_STAFF',
    title: 'Hospital ER, Dispatch, Blood & Audit',
    subtitle: 'Owned/partner fleet takeover, atomic beds + ADT quarantine, Blood SOS ring & pre-audit.',
    route: '/ops?tab=hospital',
    badge: 'AC-03 · AC-14 · Loop 4B',
    icon: Icons.local_hospital_outlined,
    tone: _TileTone.blue,
  ),
  _WorkspaceTileData(
    index: 6,
    roleCode: 'PHARMACIST',
    title: 'Pharmacy Control Plane',
    subtitle: 'Atomic CSV import, rx.superseded.v1 +5m urgency ack, POS quarantine & ledger.',
    route: '/ops?tab=pharmacy',
    badge: 'INV-04/05/06 · AC-13',
    icon: Icons.local_pharmacy_outlined,
    tone: _TileTone.blue,
  ),
  _WorkspaceTileData(
    index: 7,
    roleCode: 'DIAGNOSTIC_STAFF',
    title: 'Diagnostics Lab & Pathologist',
    subtitle: 'NABL scope & scanner status, LOINC/UCUM signed result publishing & amendments.',
    route: '/ops?tab=diagnostics',
    badge: 'AC-11 · LOINC/UCUM',
    icon: Icons.biotech_outlined,
    tone: _TileTone.blue,
  ),
  _WorkspaceTileData(
    index: 8,
    roleCode: 'PAYER_TPA_REVIEWER',
    title: 'Payer / TPA Scoped Claim Audit',
    subtitle: 'Live CLAIM_REVIEW consent check before adjudication with immutable audit trail.',
    route: '/ops?tab=payer',
    badge: 'INV-08 · Scoped Read',
    icon: Icons.receipt_long_outlined,
    tone: _TileTone.purple,
  ),
  _WorkspaceTileData(
    index: 9,
    roleCode: 'FIELD_PARTNER',
    title: 'Field Partner (Driver / EMT / RN / ADL)',
    subtitle: 'Strict sub-role tabs: Driver route-only 403, Paramedic card, RN IV OTP & Attendant.',
    route: '/field-gov?tab=field',
    badge: 'T4B-14 · AC-08',
    icon: Icons.airport_shuttle_outlined,
    tone: _TileTone.success,
  ),
  _WorkspaceTileData(
    index: 10,
    roleCode: 'GOVERNANCE_OPS',
    title: 'Governance, Nominee & Breach Clocks',
    subtitle: 'Provider KYC, 2-person DPDP §14 approval, 6h CERT-In & 72h DPBI + 180d IN WORM.',
    route: '/field-gov?tab=governance',
    badge: 'INV-10 · AC-09/24',
    icon: Icons.gavel_outlined,
    tone: _TileTone.purple,
  ),
];

class HomeScreen extends StatelessWidget {
  const HomeScreen({super.key, required this.controller});

  final AppController controller;

  @override
  Widget build(BuildContext context) {
    return ListenableBuilder(
      listenable: controller,
      builder: (context, _) {
        final l10n = AppLocalizations.of(context);
        final colors = AarogyaSemanticColors.of(context);
        final member = controller.activeMember;
        final session = controller.session;

        return ListView(
      key: const Key('home_scroll'),
      padding: const EdgeInsets.all(16),
      children: <Widget>[
        WorkspaceHeroCard(
          badge: 'AarogyaTwin v1 · Native Mobile Suite (10 Workspaces)',
          title: 'Consent-First Family Health Twin & 60s Loop 4B Coordination',
          subtitle:
              'Active Member: ${member.fullName} (${member.relationship} · ${member.careTimezone}) · '
              '${session == null ? "Public SOS ready with zero login" : "Signed in as ${session.role}"}',
          actions: <Widget>[
            FilledButton.icon(
              key: const Key('home_open_sos_btn'),
              onPressed: () => context.go('/sos'),
              style: FilledButton.styleFrom(
                backgroundColor: colors.dangerDark,
                foregroundColor: Colors.white,
              ),
              icon: const ExcludeSemantics(child: Icon(Icons.emergency)),
              label: Text(l10n.emergencyStripAction),
            ),
            FilledButton.icon(
              key: const Key('home_open_login_btn'),
              onPressed: () => context.go('/login'),
              style: FilledButton.styleFrom(
                backgroundColor: Colors.white,
                foregroundColor: colors.brandDark,
              ),
              icon: const ExcludeSemantics(child: Icon(Icons.person_outline)),
              label: Text(session == null ? 'Sign In / Switch Role' : 'Switch Role'),
            ),
          ],
        ),
        const SizedBox(height: 16),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: <Widget>[
              _QuickActionPill(
                icon: Icons.qr_code_2,
                label: 'Emergency QR',
                onTap: () => context.go('/sos/card/preview'),
              ),
              const SizedBox(width: 8),
              _QuickActionPill(
                icon: Icons.medication,
                label: 'Offline Pillbox',
                onTap: () => context.go('/health?tab=pillbox'),
              ),
              const SizedBox(width: 8),
              _QuickActionPill(
                icon: Icons.mic,
                label: '9-Lang Voice',
                onTap: () => context.go('/health?tab=voice'),
              ),
              const SizedBox(width: 8),
              _QuickActionPill(
                icon: Icons.bloodtype,
                label: 'Blood SOS Ring',
                onTap: () => context.go('/ops?tab=hospital'),
              ),
              const SizedBox(width: 8),
              _QuickActionPill(
                icon: Icons.shield,
                label: 'Dual-Clock Breach',
                onTap: () => context.go('/field-gov?tab=governance'),
              ),
            ],
          ),
        ),
        const SizedBox(height: 18),
        SectionHeading(
          '${l10n.workspaceHomeTitle} (10 Stakeholder Interfaces)',
          style: Theme.of(context).textTheme.headlineMedium,
        ),
        const SizedBox(height: 4),
        Text(
          'Tap any interface below. B2B & clinical actions stay RBAC + MFA + RLS enforced against live core-api and emergency-engine.',
          style: Theme.of(context).textTheme.bodySmall,
        ),
        const SizedBox(height: 12),
        LayoutBuilder(
          builder: (context, constraints) {
            final useTwoColumns = constraints.maxWidth >= 700;
            if (!useTwoColumns) {
              return Column(
                children: _kAll10Workspaces
                    .map(
                      (item) => Padding(
                        padding: const EdgeInsets.only(bottom: 12),
                        child: _WorkspaceCard(
                          data: item,
                          isCurrentRole: session?.role == item.roleCode,
                          onTap: () => context.go(item.route),
                        ),
                      ),
                    )
                    .toList(),
              );
            }

            // Build unconstrained 2-column rows so cards expand cleanly at 200% text scaling.
            final rows = <Widget>[];
            for (var i = 0; i < _kAll10Workspaces.length; i += 2) {
              final left = _kAll10Workspaces[i];
              final right = i + 1 < _kAll10Workspaces.length ? _kAll10Workspaces[i + 1] : null;
              rows.add(
                Padding(
                  padding: const EdgeInsets.only(bottom: 12),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Expanded(
                        child: _WorkspaceCard(
                          data: left,
                          isCurrentRole: session?.role == left.roleCode,
                          onTap: () => context.go(left.route),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Expanded(
                        child: right != null
                            ? _WorkspaceCard(
                                data: right,
                                isCurrentRole: session?.role == right.roleCode,
                                onTap: () => context.go(right.route),
                              )
                            : const SizedBox.shrink(),
                      ),
                    ],
                  ),
                ),
              );
            }
            return Column(children: rows);
          },
        ),
      ],
    );
      },
    );
  }
}

class _QuickActionPill extends StatelessWidget {
  const _QuickActionPill({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return OutlinedButton.icon(
      onPressed: onTap,
      style: OutlinedButton.styleFrom(
        backgroundColor: Theme.of(context).colorScheme.surface,
        shape: const StadiumBorder(),
      ),
      icon: ExcludeSemantics(child: Icon(icon, size: 18, color: colors.brandDark)),
      label: Text(label),
    );
  }
}

class _WorkspaceCard extends StatelessWidget {
  const _WorkspaceCard({
    required this.data,
    required this.isCurrentRole,
    required this.onTap,
  });

  final _WorkspaceTileData data;
  final bool isCurrentRole;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final (accent, softBg) = data.resolveColors(colors);

    return MergeSemantics(
      child: SectionCard(
        key: Key('workspace_card_${data.index}'),
        onTap: onTap,
        borderColor: isCurrentRole ? colors.brandDark : null,
        tintColor: data.index == 1 ? colors.dangerSoft : Theme.of(context).colorScheme.surface,
        child: Row(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: <Widget>[
            ExcludeSemantics(
              child: Container(
                width: 48,
                height: 48,
                decoration: BoxDecoration(
                  color: softBg,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: accent.withValues(alpha: 0.35)),
                ),
                child: Icon(data.icon, color: accent, size: 24),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 6,
                    runSpacing: 4,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: <Widget>[
                      Text(
                        '${data.index}. ${data.title}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                      ),
                      if (isCurrentRole)
                        StatusPill(
                          label: 'ACTIVE',
                          icon: Icons.check_circle,
                          background: colors.successSoft,
                          foreground: colors.success,
                        ),
                    ],
                  ),
                  const SizedBox(height: 4),
                  Text(data.subtitle, style: Theme.of(context).textTheme.bodySmall),
                  const SizedBox(height: 8),
                  StatusPill(
                    label: '${data.roleCode} · ${data.badge}',
                    icon: Icons.verified_outlined,
                    background: softBg,
                    foreground: accent,
                  ),
                ],
              ),
            ),
            const SizedBox(width: 6),
            ExcludeSemantics(
              child: Icon(
                Icons.chevron_right,
                color: Theme.of(context).colorScheme.onSurfaceVariant,
              ),
            ),
          ],
        ),
      ),
    );
  }
}
