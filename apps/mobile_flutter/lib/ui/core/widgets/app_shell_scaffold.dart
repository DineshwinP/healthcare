import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import '../../../data/services/location_service.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../../l10n/app_localizations.dart';
import '../state/app_controller.dart';
import '../theme/aarogya_theme.dart';
import 'shared_widgets.dart';

class AppShellScaffold extends StatefulWidget {
  const AppShellScaffold({
    super.key,
    required this.controller,
    required this.navigationShell,
  });

  final AppController controller;
  final StatefulNavigationShell navigationShell;

  @override
  State<AppShellScaffold> createState() => _AppShellScaffoldState();
}

class _AppShellScaffoldState extends State<AppShellScaffold> {
  final FocusNode _mainContentFocusNode = FocusNode(debugLabel: 'MainContentFocus');

  @override
  void dispose() {
    _mainContentFocusNode.dispose();
    super.dispose();
  }

  void _openPreferencesSheet(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => _PreferencesBottomSheet(controller: widget.controller),
    );
  }

  void _openSecurityArchitectureDialog(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Row(
          children: <Widget>[
            Icon(Icons.security_rounded, color: colors.brandDark),
            const SizedBox(width: 8),
            const Expanded(child: Text('Post-Quantum Security & Compliance')),
          ],
        ),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Text(
                'AarogyaTwin enforces INV-07 through INV-11 end-to-end across mobile & core services:',
                style: Theme.of(context).textTheme.bodyMedium,
              ),
              const SizedBox(height: 10),
              _SecurityRow(
                title: 'PQC Hybrid Envelope (INV-11)',
                detail: 'X25519 + ML-KEM-768 key exchange; per-record AES-256-GCM DEKs wrapped by regional KMS.',
                colors: colors,
              ),
              _SecurityRow(
                title: 'Dual Post-Quantum Signatures',
                detail: 'ML-DSA-65 (FIPS 204) for e-Rx & Loop 4B annotations; SLH-DSA-SHA2-128f (FIPS 205) for consent & DPDP §14 nominees.',
                colors: colors,
              ),
              _SecurityRow(
                title: 'Live Consent & Privacy (INV-08 / INV-09)',
                detail: 'Every clinical brief/document checks active consent_grants; 0 raw PAN/CVV/PII in telemetry or Kafka.',
                colors: colors,
              ),
              _SecurityRow(
                title: 'Active Standards Profile',
                detail: '${widget.controller.fhirProfile.fullLabel} · 180-Day India WORM ICT Logs',
                colors: colors,
              ),
            ],
          ),
        ),
        actions: <Widget>[
          TextButton(
            onPressed: () {
              widget.controller.cycleFhirProfile();
              Navigator.of(ctx).pop();
            },
            child: const Text('Switch FHIR Standard'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Close'),
          ),
        ],
      ),
    );
  }

  void _openLocationPickerSheet(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SectionHeading(
                  'Care & Emergency Location',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 4),
                Text(
                  'Choose live device GPS or a corridor landmark. Missing GPS keeps Desk Mode active with zero blocking.',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () async {
                    Navigator.of(ctx).pop();
                    await widget.controller.refreshGpsLocation();
                  },
                  icon: const ExcludeSemantics(child: Icon(Icons.my_location_rounded)),
                  label: const Text('Detect Current GPS Location'),
                ),
                const SizedBox(height: 10),
                ...kHyderabadLandmarks.map((lm) {
                  final active = widget.controller.locationState.addressLabel == lm.area;
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: ListTile(
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                      selected: active,
                      selectedTileColor: colors.brandSoft,
                      leading: ExcludeSemantics(
                        child: Icon(Icons.place_outlined, color: colors.brandDark),
                      ),
                      title: Text(lm.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                      subtitle: Text(lm.area),
                      onTap: () {
                        widget.controller.selectManualLandmark(
                          label: lm.area,
                          lat: lm.lat,
                          lon: lm.lon,
                        );
                        Navigator.of(ctx).pop();
                      },
                    ),
                  );
                }),
                OutlinedButton.icon(
                  onPressed: () {
                    widget.controller.setPermissionDeniedFallback();
                    Navigator.of(ctx).pop();
                  },
                  icon: ExcludeSemantics(child: Icon(Icons.gps_off, color: colors.amberDark)),
                  label: const Text('Simulate Denied GPS (Desk Mode)'),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  void _openMemberSwitcherSheet(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    final colors = AarogyaSemanticColors.of(context);
    showModalBottomSheet<void>(
      context: context,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 20),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Switch ${l10n.shellMemberSwitchLabel}',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 4),
              Text(
                'Switching clears in-memory clinical caches and aborts pending confirmations.',
                style: Theme.of(context).textTheme.bodySmall,
              ),
              const SizedBox(height: 12),
              ...widget.controller.members.map((m) {
                final active = m.id == widget.controller.activeMemberId;
                return ListTile(
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                  selected: active,
                  selectedTileColor: colors.brandSoft,
                  leading: ExcludeSemantics(
                    child: Icon(active ? Icons.check_circle : Icons.person_outline),
                  ),
                  title: Text('${m.fullName} (${m.relationship})',
                      style: const TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text('${l10n.shellCareTimezone}: ${m.careTimezone} · DOB: ${m.dob}'),
                  onTap: () {
                    widget.controller.switchMember(m.id);
                    Navigator.of(ctx).pop();
                  },
                );
              }),
            ],
          ),
        ),
      ),
    );
  }

  void _openWorkspaceDrawerSheet(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final session = widget.controller.session;
    showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(16, 4, 16, 24),
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SectionHeading(
                  'Role & Professional Workspaces',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 4),
                Text(
                  session == null
                      ? 'Signed out (Public Emergency SOS works with zero login). Choose a role or workspace below.'
                      : 'Active Session: ${session.role} (${session.subRole})',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () {
                    Navigator.of(ctx).pop();
                    context.go('/login');
                  },
                  icon: const ExcludeSemantics(child: Icon(Icons.login)),
                  label: Text(session == null ? 'Open Sign-In & Pilot Directory' : 'Switch Account / Sign Out'),
                ),
                const SizedBox(height: 12),
                ...const <({String title, String subtitle, String route, IconData icon})>[
                  (
                    title: '1. Emergency SOS & Map',
                    subtitle: 'Public zero-login triage, GPS & ambulance dispatch',
                    route: '/sos',
                    icon: Icons.emergency_outlined,
                  ),
                  (
                    title: '2–3. Patient Twin, Pillbox & Family Store',
                    subtitle: 'Verified timeline, offline pillbox, 10m pharmacy & labs',
                    route: '/health',
                    icon: Icons.monitor_heart_outlined,
                  ),
                  (
                    title: '4. Clinician Loop 4B & e-Rx',
                    subtitle: 'CAS specialist accept, split consent & ML-DSA-65 e-Rx',
                    route: '/ops?tab=clinician',
                    icon: Icons.medical_services_outlined,
                  ),
                  (
                    title: '5. Hospital ER, Dispatch & Blood SOS',
                    subtitle: 'Atomic beds, fleet takeover, blood ring & bill audit',
                    route: '/ops?tab=hospital',
                    icon: Icons.local_hospital_outlined,
                  ),
                  (
                    title: '6. Pharmacy Control Plane',
                    subtitle: 'Lot ledger, CSV staging & rx.superseded urgency ack',
                    route: '/ops?tab=pharmacy',
                    icon: Icons.local_pharmacy_outlined,
                  ),
                  (
                    title: '7. Diagnostics Lab & Pathologist',
                    subtitle: 'NABL scope, scanner status & LOINC/UCUM signing',
                    route: '/ops?tab=diagnostics',
                    icon: Icons.biotech_outlined,
                  ),
                  (
                    title: '8. Payer / TPA Claim Audit',
                    subtitle: 'Scoped CLAIM_REVIEW live consent verification',
                    route: '/ops?tab=payer',
                    icon: Icons.receipt_long_outlined,
                  ),
                  (
                    title: '9. Field Partner (Driver / EMT / RN / ADL)',
                    subtitle: 'Role-isolated route map, emergency card & shift OTP',
                    route: '/field-gov?tab=field',
                    icon: Icons.airport_shuttle_outlined,
                  ),
                  (
                    title: '10. Governance Ops & Breach Clocks',
                    subtitle: '6h CERT-In + 72h DPBI + 2-person DPDP nominee',
                    route: '/field-gov?tab=governance',
                    icon: Icons.gavel_outlined,
                  ),
                ].map(
                  (w) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: ExcludeSemantics(
                      child: CircleAvatar(
                        backgroundColor: colors.brandSoft,
                        child: Icon(w.icon, color: colors.brandDark, size: 20),
                      ),
                    ),
                    title: Text(w.title, style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text(w.subtitle),
                    trailing: const ExcludeSemantics(child: Icon(Icons.chevron_right)),
                    onTap: () {
                      Navigator.of(ctx).pop();
                      context.go(w.route);
                    },
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    final controller = widget.controller;
    return ListenableBuilder(
      listenable: controller,
      child: widget.navigationShell,
      builder: (context, navShell) {
        final l10n = AppLocalizations.of(context);
        final colors = AarogyaSemanticColors.of(context);
        final activeMember = controller.activeMember;
        final session = controller.session;
        final location = controller.locationState;
        final minTouchHeight = controller.seniorMode ? 54.0 : 48.0;

        final firstName = activeMember.fullName.split(' ').first;

        final destinations = <NavigationDestination>[
          NavigationDestination(
            icon: const Icon(Icons.home_outlined),
            selectedIcon: const Icon(Icons.home_rounded),
            label: l10n.tabHome,
          ),
          NavigationDestination(
            icon: const Icon(Icons.emergency_outlined),
            selectedIcon: const Icon(Icons.emergency_rounded),
            label: l10n.tabSos,
          ),
          NavigationDestination(
            icon: const Icon(Icons.favorite_outline_rounded),
            selectedIcon: const Icon(Icons.favorite_rounded),
            label: l10n.tabHealth,
          ),
          NavigationDestination(
            icon: const Icon(Icons.local_hospital_outlined),
            selectedIcon: const Icon(Icons.local_hospital_rounded),
            label: l10n.tabOps,
          ),
          NavigationDestination(
            icon: const Icon(Icons.verified_user_outlined),
            selectedIcon: const Icon(Icons.verified_user_rounded),
            label: l10n.tabFieldGov,
          ),
        ];

        final railDestinations = <NavigationRailDestination>[
          NavigationRailDestination(
            icon: const Icon(Icons.home_outlined),
            selectedIcon: const Icon(Icons.home_rounded),
            label: Text(l10n.tabHome),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.emergency_outlined),
            selectedIcon: const Icon(Icons.emergency_rounded),
            label: Text(l10n.tabSos),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.favorite_outline_rounded),
            selectedIcon: const Icon(Icons.favorite_rounded),
            label: Text(l10n.tabHealth),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.local_hospital_outlined),
            selectedIcon: const Icon(Icons.local_hospital_rounded),
            label: Text(l10n.tabOps),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.verified_user_outlined),
            selectedIcon: const Icon(Icons.verified_user_rounded),
            label: Text(l10n.tabFieldGov),
          ),
        ];

        return Scaffold(
          body: FocusTraversalGroup(
            policy: OrderedTraversalPolicy(),
            child: Column(
              children: <Widget>[
                // Non-zero-size assertive live region so TalkBack/VoiceOver announce reliably
                Semantics(
                  container: true,
                  liveRegion: true,
                  child: ExcludeFocus(
                    child: SizedBox(
                      width: 1,
                      height: 1,
                      child: Opacity(
                        opacity: 0.001,
                        child: Text(controller.liveAnnouncement),
                      ),
                    ),
                  ),
                ),
                EmergencyStrip112(onDialTriggered: controller.announce),
                if (!controller.isOnline) OfflineStatusBanner(lastSyncedAt: controller.lastSyncedAt),
                // Clean Swiggy-style Header Bar: Location Picker (Left) + Member & Workspace Actions (Right)
                Material(
                  color: Colors.white,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
                    decoration: BoxDecoration(
                      border: Border(bottom: BorderSide(color: colors.border)),
                    ),
                    child: Wrap(
                      spacing: 8,
                      runSpacing: 6,
                      alignment: WrapAlignment.spaceBetween,
                      crossAxisAlignment: WrapCrossAlignment.center,
                      children: <Widget>[
                        Semantics(
                          button: true,
                          label: 'Location: ${location.addressLabel}. Tap to change pickup area',
                          child: Material(
                            color: colors.bgSubtle,
                            shape: RoundedRectangleBorder(
                              borderRadius: BorderRadius.circular(999),
                              side: BorderSide(color: colors.border),
                            ),
                            clipBehavior: Clip.antiAlias,
                            child: InkWell(
                              key: const Key('shell_location_picker_btn'),
                              onTap: () => _openLocationPickerSheet(context),
                              child: ConstrainedBox(
                                constraints: BoxConstraints(
                                  minHeight: minTouchHeight,
                                  maxWidth: controller.seniorMode ? 220 : 150,
                                ),
                                child: Padding(
                                  padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                  child: Row(
                                    mainAxisSize: MainAxisSize.min,
                                    children: <Widget>[
                                      ExcludeSemantics(
                                        child: Icon(
                                          location.status == LocationStatus.gpsLive
                                              ? Icons.my_location_rounded
                                              : Icons.location_on_rounded,
                                          size: 18,
                                          color: colors.dangerDark,
                                        ),
                                      ),
                                      const SizedBox(width: 6),
                                      Flexible(
                                        child: Text(
                                          location.addressLabel,
                                          softWrap: true,
                                          maxLines: 1,
                                          overflow: TextOverflow.ellipsis,
                                          style: const TextStyle(
                                            fontWeight: FontWeight.w800,
                                            fontSize: 13.5,
                                          ),
                                        ),
                                      ),
                                      const SizedBox(width: 2),
                                      const ExcludeSemantics(child: Icon(Icons.keyboard_arrow_down, size: 18)),
                                    ],
                                  ),
                                ),
                              ),
                            ),
                          ),
                        ),
                        Row(
                          mainAxisSize: MainAxisSize.min,
                          children: <Widget>[
                            Semantics(
                              button: true,
                              label: '${l10n.shellMemberSwitchLabel}: ${activeMember.fullName}',
                              child: Material(
                                color: colors.brandSoft,
                                shape: RoundedRectangleBorder(
                                  borderRadius: BorderRadius.circular(999),
                                  side: BorderSide(color: colors.brand.withValues(alpha: 0.3)),
                                ),
                                clipBehavior: Clip.antiAlias,
                                child: InkWell(
                                  key: const Key('shell_member_picker_btn'),
                                  onTap: () => _openMemberSwitcherSheet(context),
                                  child: ConstrainedBox(
                                    constraints: BoxConstraints(minHeight: minTouchHeight),
                                    child: Padding(
                                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                                      child: Row(
                                        mainAxisSize: MainAxisSize.min,
                                        children: <Widget>[
                                          ExcludeSemantics(
                                            child: CircleAvatar(
                                              radius: 12,
                                              backgroundColor: colors.brandDark,
                                              child: Text(
                                                firstName.isEmpty ? 'A' : firstName[0],
                                                style: const TextStyle(
                                                  color: Colors.white,
                                                  fontWeight: FontWeight.w800,
                                                  fontSize: 11,
                                                ),
                                              ),
                                            ),
                                          ),
                                          const SizedBox(width: 6),
                                          Text(
                                            firstName,
                                            style: TextStyle(
                                              fontWeight: FontWeight.w800,
                                              fontSize: 13,
                                              color: colors.brandDark,
                                            ),
                                          ),
                                          ExcludeSemantics(
                                            child: Icon(
                                              Icons.keyboard_arrow_down,
                                              size: 16,
                                              color: colors.brandDark,
                                            ),
                                          ),
                                        ],
                                      ),
                                    ),
                                  ),
                                ),
                              ),
                            ),
                            IconButton(
                              key: const Key('skip_to_content_btn'),
                              tooltip: l10n.shellSkipToContent,
                              onPressed: () => _mainContentFocusNode.requestFocus(),
                              icon: const Icon(Icons.keyboard_double_arrow_down),
                            ),
                            IconButton(
                              key: const Key('shell_security_btn'),
                              tooltip: 'Security & Standard (${controller.fhirProfile.shortLabel})',
                              onPressed: () => _openSecurityArchitectureDialog(context),
                              icon: Icon(Icons.shield_outlined, color: colors.brandDark),
                            ),
                            IconButton(
                              key: const Key('shell_login_icon_btn'),
                              tooltip: session == null
                                  ? 'Switch Role / Sign In'
                                  : 'Active role: ${session.role}. Tap to switch workspace or sign out',
                              onPressed: () => _openWorkspaceDrawerSheet(context),
                              icon: Icon(
                                session == null ? Icons.workspaces_outlined : Icons.verified_user_rounded,
                                color: session == null ? AarogyaTokens.textPrimary : colors.brandDark,
                              ),
                            ),
                            IconButton(
                              key: const Key('shell_settings_btn'),
                              tooltip: l10n.settingsTitle,
                              onPressed: () => _openPreferencesSheet(context),
                              icon: const Icon(Icons.tune_rounded),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ),
                // Responsive Body: NavigationRail on >=720dp, Mobile Bottom NavigationBar on <720dp
                Expanded(
                  child: Focus(
                    focusNode: _mainContentFocusNode,
                    child: LayoutBuilder(
                      builder: (context, constraints) {
                        if (constraints.maxWidth >= 720) {
                          return Row(
                            children: <Widget>[
                              SingleChildScrollView(
                                child: ConstrainedBox(
                                  constraints: BoxConstraints(minHeight: constraints.maxHeight),
                                  child: IntrinsicHeight(
                                    child: NavigationRail(
                                      selectedIndex: widget.navigationShell.currentIndex,
                                      onDestinationSelected: (idx) => widget.navigationShell.goBranch(
                                        idx,
                                        initialLocation: idx == widget.navigationShell.currentIndex,
                                      ),
                                      labelType: NavigationRailLabelType.all,
                                      destinations: railDestinations,
                                    ),
                                  ),
                                ),
                              ),
                              const VerticalDivider(width: 1),
                              Expanded(
                                child: Center(
                                  child: ConstrainedBox(
                                    constraints: const BoxConstraints(maxWidth: 960),
                                    child: navShell!,
                                  ),
                                ),
                              ),
                            ],
                          );
                        }
                        return navShell!;
                      },
                    ),
                  ),
                ),
              ],
            ),
          ),
          bottomNavigationBar: MediaQuery.sizeOf(context).width < 720
              ? NavigationBar(
                  selectedIndex: widget.navigationShell.currentIndex,
                  onDestinationSelected: (idx) => widget.navigationShell.goBranch(
                    idx,
                    initialLocation: idx == widget.navigationShell.currentIndex,
                  ),
                  destinations: destinations,
                )
              : null,
        );
      },
    );
  }
}

class _PreferencesBottomSheet extends StatefulWidget {
  const _PreferencesBottomSheet({required this.controller});

  final AppController controller;

  @override
  State<_PreferencesBottomSheet> createState() => _PreferencesBottomSheetState();
}

class _PreferencesBottomSheetState extends State<_PreferencesBottomSheet> {
  late final TextEditingController _coreUrlCtrl;
  late final TextEditingController _emergencyUrlCtrl;

  @override
  void initState() {
    super.initState();
    _coreUrlCtrl = TextEditingController(text: widget.controller.apiClient.coreBaseUrl);
    _emergencyUrlCtrl = TextEditingController(text: widget.controller.apiClient.emergencyBaseUrl);
  }

  @override
  void dispose() {
    _coreUrlCtrl.dispose();
    _emergencyUrlCtrl.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final l10n = AppLocalizations.of(context);
    return SafeArea(
      child: Padding(
        padding: EdgeInsets.fromLTRB(18, 6, 18, MediaQuery.viewInsetsOf(context).bottom + 20),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: <Widget>[
              SectionHeading(l10n.settingsTitle, style: Theme.of(context).textTheme.titleLarge),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                key: const Key('locale_dropdown'),
                isExpanded: true,
                initialValue: widget.controller.localeCode,
                decoration: InputDecoration(labelText: l10n.shellLocaleLabel),
                items: kSupportedLocales
                    .map(
                      (loc) => DropdownMenuItem<String>(
                        value: loc.code,
                        child: Text(
                          '${loc.nativeName} (${loc.label})',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    )
                    .toList(),
                onChanged: (v) {
                  if (v != null) {
                    widget.controller.setLocaleCode(v);
                    setState(() {});
                  }
                },
              ),
              const SizedBox(height: 8),
              SwitchListTile(
                key: const Key('senior_mode_switch'),
                value: widget.controller.seniorMode,
                onChanged: (v) async {
                  await widget.controller.setSeniorMode(v);
                  if (mounted) setState(() {});
                },
                title: Text(l10n.shellSeniorMode),
                subtitle: const Text('Enforces 18pt+ body text & 54dp+ touch targets'),
              ),
              SwitchListTile(
                key: const Key('high_contrast_switch'),
                value: widget.controller.highContrast,
                onChanged: (v) async {
                  await widget.controller.setHighContrast(v);
                  if (mounted) setState(() {});
                },
                title: Text(l10n.shellHighContrast),
                subtitle: const Text('WCAG AAA foreground/border contrast'),
              ),
              SwitchListTile(
                key: const Key('offline_preview_switch'),
                value: widget.controller.offlinePreview,
                onChanged: (v) async {
                  await widget.controller.setOfflinePreview(v);
                  if (mounted) setState(() {});
                },
                title: Text(l10n.shellOfflineMode),
                subtitle: const Text('Uses AES-256-GCM offline Pillbox & QR cache; locks checkout'),
              ),
              const Divider(height: 20),
              SectionHeading('Live Backend Endpoints', style: Theme.of(context).textTheme.titleMedium),
              const SizedBox(height: 8),
              TextField(
                controller: _coreUrlCtrl,
                textInputAction: TextInputAction.next,
                decoration: const InputDecoration(labelText: 'Core API URL (:4000)'),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _emergencyUrlCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'Emergency Engine URL (:4100)'),
              ),
              const SizedBox(height: 10),
              FilledButton.icon(
                onPressed: () async {
                  await widget.controller.updateBackendUrls(
                    coreUrl: _coreUrlCtrl.text,
                    emergencyUrl: _emergencyUrlCtrl.text,
                  );
                  if (context.mounted) Navigator.of(context).pop();
                },
                icon: const ExcludeSemantics(child: Icon(Icons.save)),
                label: const Text('Save Backend Endpoints'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _SecurityRow extends StatelessWidget {
  const _SecurityRow({
    required this.title,
    required this.detail,
    required this.colors,
  });

  final String title;
  final String detail;
  final AarogyaSemanticColors colors;

  @override
  Widget build(BuildContext context) {
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: colors.bgSubtle,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: colors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: <Widget>[
          Text(title, style: TextStyle(fontWeight: FontWeight.w800, fontSize: 13, color: colors.brandDark)),
          const SizedBox(height: 2),
          Text(detail, style: Theme.of(context).textTheme.bodySmall),
        ],
      ),
    );
  }
}
