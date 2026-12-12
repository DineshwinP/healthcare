import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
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
                'Switch ${l10n.shellMemberSwitchLabel} (INV-08)',
                style: Theme.of(context).textTheme.titleLarge,
              ),
              const SizedBox(height: 4),
              Text(
                'Switching clears in-memory member caches and aborts pending confirmations.',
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
        final minTouchHeight = controller.seniorMode ? 54.0 : 48.0;

        final destinations = <NavigationDestination>[
          NavigationDestination(
            icon: const Icon(Icons.home_outlined),
            selectedIcon: const Icon(Icons.home),
            label: l10n.tabHome,
          ),
          NavigationDestination(
            icon: const Icon(Icons.emergency_outlined),
            selectedIcon: const Icon(Icons.emergency),
            label: l10n.tabSos,
          ),
          NavigationDestination(
            icon: const Icon(Icons.monitor_heart_outlined),
            selectedIcon: const Icon(Icons.monitor_heart),
            label: l10n.tabHealth,
          ),
          NavigationDestination(
            icon: const Icon(Icons.local_hospital_outlined),
            selectedIcon: const Icon(Icons.local_hospital),
            label: l10n.tabOps,
          ),
          NavigationDestination(
            icon: const Icon(Icons.verified_user_outlined),
            selectedIcon: const Icon(Icons.verified_user),
            label: l10n.tabFieldGov,
          ),
        ];

        final railDestinations = <NavigationRailDestination>[
          NavigationRailDestination(
            icon: const Icon(Icons.home_outlined),
            selectedIcon: const Icon(Icons.home),
            label: Text(l10n.tabHome),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.emergency_outlined),
            selectedIcon: const Icon(Icons.emergency),
            label: Text(l10n.tabSos),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.monitor_heart_outlined),
            selectedIcon: const Icon(Icons.monitor_heart),
            label: Text(l10n.tabHealth),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.local_hospital_outlined),
            selectedIcon: const Icon(Icons.local_hospital),
            label: Text(l10n.tabOps),
          ),
          NavigationRailDestination(
            icon: const Icon(Icons.verified_user_outlined),
            selectedIcon: const Icon(Icons.verified_user),
            label: Text(l10n.tabFieldGov),
          ),
        ];

        return Scaffold(
      body: FocusTraversalGroup(
        policy: OrderedTraversalPolicy(),
        child: Column(
          children: <Widget>[
            // Non-zero-size assertive live region so TalkBack/VoiceOver announce reliably (C1)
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
            // Clean Mobile Top App Bar with visible focus indicators on Material(clipBehavior: antiAlias)
            Material(
              color: Colors.white,
              child: Container(
                padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                decoration: BoxDecoration(
                  border: Border(bottom: BorderSide(color: colors.border)),
                ),
                child: Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  alignment: WrapAlignment.spaceBetween,
                  crossAxisAlignment: WrapCrossAlignment.center,
                  children: <Widget>[
                    Semantics(
                      button: true,
                      label: '${l10n.shellAppName} v1, ${l10n.navHome}',
                      child: Material(
                        color: colors.brand,
                        borderRadius: BorderRadius.circular(14),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          onTap: () => widget.navigationShell.goBranch(0),
                          child: ConstrainedBox(
                            constraints: BoxConstraints(minHeight: minTouchHeight, minWidth: 48),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  Flexible(
                                    child: Text(
                                      l10n.shellAppName,
                                      softWrap: true,
                                      style: const TextStyle(
                                        color: Colors.white,
                                        fontWeight: FontWeight.w800,
                                        fontSize: 15,
                                      ),
                                    ),
                                  ),
                                  const SizedBox(width: 5),
                                  const Text(
                                    'v1',
                                    style: TextStyle(
                                      color: Colors.white,
                                      fontSize: 12,
                                      fontWeight: FontWeight.w700,
                                    ),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                    Semantics(
                      button: true,
                      label:
                          '${l10n.shellMemberSwitchLabel}: ${activeMember.fullName}, ${activeMember.relationship}, ${activeMember.careTimezone}',
                      child: Material(
                        color: colors.bgSubtle,
                        shape: RoundedRectangleBorder(
                          borderRadius: BorderRadius.circular(14),
                          side: BorderSide(color: colors.border),
                        ),
                        clipBehavior: Clip.antiAlias,
                        child: InkWell(
                          key: const Key('shell_member_picker_btn'),
                          onTap: () => _openMemberSwitcherSheet(context),
                          child: ConstrainedBox(
                            constraints: BoxConstraints(minHeight: minTouchHeight),
                            child: Padding(
                              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
                              child: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: <Widget>[
                                  ExcludeSemantics(
                                    child: Icon(Icons.person_outline, size: 18, color: colors.brandDark),
                                  ),
                                  const SizedBox(width: 6),
                                  Flexible(
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      mainAxisSize: MainAxisSize.min,
                                      children: <Widget>[
                                        Text(
                                          activeMember.fullName,
                                          softWrap: true,
                                          style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 13.5),
                                        ),
                                        Text(
                                          '${activeMember.relationship} · ${activeMember.careTimezone}',
                                          softWrap: true,
                                          style: TextStyle(
                                            fontSize: 12,
                                            color: Theme.of(context).textTheme.bodySmall?.color,
                                          ),
                                        ),
                                      ],
                                    ),
                                  ),
                                  const SizedBox(width: 4),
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
                        IconButton(
                          key: const Key('skip_to_content_btn'),
                          tooltip: l10n.shellSkipToContent,
                          onPressed: () => _mainContentFocusNode.requestFocus(),
                          icon: const Icon(Icons.keyboard_double_arrow_down),
                        ),
                        IconButton(
                          key: const Key('shell_login_icon_btn'),
                          tooltip: session == null
                              ? l10n.navLogin
                              : 'Active role: ${session.role}. Tap to switch role or sign out',
                          onPressed: () => context.push('/login'),
                          icon: Icon(
                            session == null ? Icons.login : Icons.verified_user,
                            color: session == null ? AarogyaTokens.textPrimary : colors.brandDark,
                          ),
                        ),
                        IconButton(
                          key: const Key('shell_settings_btn'),
                          tooltip: l10n.settingsTitle,
                          onPressed: () => _openPreferencesSheet(context),
                          icon: const Icon(Icons.tune),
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
