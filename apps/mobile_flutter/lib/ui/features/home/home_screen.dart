import 'package:material_ui/material_ui.dart';
import 'package:go_router/go_router.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/location_service.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/aarogya_map_view.dart';
import '../../core/widgets/shared_widgets.dart';

class HomeScreen extends StatefulWidget {
  const HomeScreen({super.key, required this.controller});

  final AppController controller;

  @override
  State<HomeScreen> createState() => _HomeScreenState();
}

class _HomeScreenState extends State<HomeScreen> {
  final Uuid _uuid = const Uuid();
  List<DoseOccurrence> _todayDoses = <DoseOccurrence>[];
  String? _pillboxFeedback;
  String? _lastLoadedMemberId;

  @override
  void initState() {
    super.initState();
    _loadTodayPillbox();
  }

  Future<void> _loadTodayPillbox() async {
    final memberId = widget.controller.activeMemberId;
    _lastLoadedMemberId = memberId;
    final offlineSnapshot = await widget.controller.offlineStore.loadEncryptedPillbox(memberId);
    if (offlineSnapshot != null && offlineSnapshot.occurrences.isNotEmpty) {
      if (mounted) {
        setState(() => _todayDoses = offlineSnapshot.occurrences);
      }
    }

    final token = widget.controller.session?.accessToken;
    if (token != null && token.isNotEmpty && widget.controller.isOnline) {
      try {
        final res = await widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/pillbox/occurrences?member_id=$memberId',
          token: token,
          memberScoped: true,
        );
        final parsed = asJsonMapList(res['occurrences']).map(DoseOccurrence.fromJson).toList();
        if (mounted && parsed.isNotEmpty) {
          setState(() => _todayDoses = parsed);
        }
      } on Object {
        // Keep cached snapshot cleanly when offline or unauthenticated
      }
    }

    if (mounted && _todayDoses.isEmpty) {
      setState(() {
        _todayDoses = const <DoseOccurrence>[
          DoseOccurrence(
            id: PilotIds.sampleDoseOccurrenceId,
            medicationOrderId: PilotIds.sampleMedOrderId,
            scheduledAt: '2026-12-14T20:00:00Z',
            effectiveGraceAt: '2026-12-14T21:00:00Z',
            status: 'DUE',
            snoozeCount: 0,
            snoozeTotalMin: 0,
            takenAt: null,
            escalatedAt: null,
            brandName: 'Glycomet 500 SR',
            nfiSaltCode: 'NFI-MET-500',
            strength: '500mg',
            mealTiming: 'AFTER_MEAL',
            doseValue: '1',
            doseUnit: 'tablet',
          ),
        ];
      });
    }
  }

  Future<void> _markDoseTaken(DoseOccurrence occ) async {
    final actionId = _uuid.v4();
    final nowIso = DateTime.now().toUtc().toIso8601String();
    final memberId = widget.controller.activeMemberId;

    final updated = _todayDoses
        .map(
          (e) => e.id == occ.id
              ? DoseOccurrence(
                  id: e.id,
                  medicationOrderId: e.medicationOrderId,
                  scheduledAt: e.scheduledAt,
                  effectiveGraceAt: e.effectiveGraceAt,
                  status: 'TAKEN',
                  snoozeCount: e.snoozeCount,
                  snoozeTotalMin: e.snoozeTotalMin,
                  takenAt: nowIso,
                  escalatedAt: e.escalatedAt,
                  brandName: e.brandName,
                  nfiSaltCode: e.nfiSaltCode,
                  strength: e.strength,
                  mealTiming: e.mealTiming,
                  doseValue: e.doseValue,
                  doseUnit: e.doseUnit,
                )
              : e,
        )
        .toList();

    setState(() => _todayDoses = updated);

    final token = widget.controller.session?.accessToken;
    if (!widget.controller.isOnline || token == null || token.isEmpty) {
      await widget.controller.offlineStore.enqueueOfflineDose(
        OfflineDoseAction(
          clientActionId: actionId,
          occurrenceId: occ.id,
          memberId: memberId,
          takenAt: nowIso,
        ),
      );
      await widget.controller.offlineStore.saveEncryptedPillbox(memberId, updated);
      if (mounted) {
        setState(() {
          _pillboxFeedback = '${occ.brandName} marked Taken & sealed offline (syncs automatically).';
        });
      }
      widget.controller.announce('${occ.brandName} marked taken offline');
      return;
    }

    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pillbox/occurrences/${occ.id}/confirm',
        method: 'POST',
        token: token,
        idempotencyKey: actionId,
        memberScoped: true,
        body: <String, dynamic>{
          'taken_at': nowIso,
          'client_action_id': actionId,
        },
      );
      await widget.controller.offlineStore.saveEncryptedPillbox(memberId, updated);
      if (mounted) {
        setState(() {
          _pillboxFeedback = '${occ.brandName} confirmed Taken · Refill ledger updated.';
        });
      }
      widget.controller.announce('${occ.brandName} confirmed taken');
    } on Object {
      // Queue cleanly if backend drops mid-request
      await widget.controller.offlineStore.enqueueOfflineDose(
        OfflineDoseAction(
          clientActionId: actionId,
          occurrenceId: occ.id,
          memberId: memberId,
          takenAt: nowIso,
        ),
      );
      if (mounted) {
        setState(() {
          _pillboxFeedback = '${occ.brandName} queued safely for next reconnect sync.';
        });
      }
    }
  }

  void _openQuickRoleSwitcherSheet(BuildContext context) {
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
                  'Professional & Role Workspaces',
                  style: Theme.of(context).textTheme.titleLarge,
                ),
                const SizedBox(height: 4),
                Text(
                  'Switch to Clinician, Hospital Ops, Pharmacy, Diagnostics, Payer, Field Partner or Governance workspaces.',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
                const SizedBox(height: 12),
                FilledButton.icon(
                  onPressed: () {
                    Navigator.of(ctx).pop();
                    context.go('/login');
                  },
                  icon: const ExcludeSemantics(child: Icon(Icons.verified_user)),
                  label: const Text('Sign In / OTP & TOTP MFA Directory'),
                ),
                const SizedBox(height: 10),
                ...const <({String label, String sub, String route, IconData icon})>[
                  (
                    label: 'Clinician Console',
                    sub: 'Emergency Loop 4B accept, ICU upgrade & e-Rx',
                    route: '/ops?tab=clinician',
                    icon: Icons.medical_services_outlined,
                  ),
                  (
                    label: 'Hospital ER, Fleet & Blood',
                    sub: 'Atomic beds, dispatch takeover & blood donor ring',
                    route: '/ops?tab=hospital',
                    icon: Icons.local_hospital_outlined,
                  ),
                  (
                    label: 'Pharmacy Operations',
                    sub: 'Inventory batches, GST invoicing & Rx supersession',
                    route: '/ops?tab=pharmacy',
                    icon: Icons.local_pharmacy_outlined,
                  ),
                  (
                    label: 'Diagnostics & Pathologist',
                    sub: 'NABL test catalog & structured LOINC reporting',
                    route: '/ops?tab=diagnostics',
                    icon: Icons.biotech_outlined,
                  ),
                  (
                    label: 'Payer / TPA Review',
                    sub: 'Consent-gated claim adjudication workbench',
                    route: '/ops?tab=payer',
                    icon: Icons.receipt_long_outlined,
                  ),
                  (
                    label: 'Field Partner (Driver / EMT / RN / ADL)',
                    sub: 'Route map navigation, emergency card & IV shifts',
                    route: '/field-gov?tab=field',
                    icon: Icons.airport_shuttle_outlined,
                  ),
                  (
                    label: 'Governance & Breach Clocks',
                    sub: 'CERT-In 6h, DPBI 72h & 2-person nominee signoff',
                    route: '/field-gov?tab=governance',
                    icon: Icons.gavel_outlined,
                  ),
                ].map(
                  (item) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    leading: ExcludeSemantics(
                      child: CircleAvatar(
                        backgroundColor: colors.brandSoft,
                        child: Icon(item.icon, color: colors.brandDark, size: 20),
                      ),
                    ),
                    title: Text(item.label, style: const TextStyle(fontWeight: FontWeight.w700)),
                    subtitle: Text(item.sub),
                    trailing: const ExcludeSemantics(child: Icon(Icons.chevron_right)),
                    onTap: () {
                      Navigator.of(ctx).pop();
                      context.go(item.route);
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
      builder: (context, _) {
        if (_lastLoadedMemberId != controller.activeMemberId) {
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) _loadTodayPillbox();
          });
        }

        final colors = AarogyaSemanticColors.of(context);
        final member = controller.activeMember;
        final firstName = member.fullName.split(' ').first;
        final location = controller.locationState;
        final nearbyPins = buildNearbyCorridorPins(location);

        return ListView(
          key: const Key('home_scroll'),
          padding: const EdgeInsets.fromLTRB(16, 12, 16, 24),
          children: <Widget>[
            // 1. Personalized Greeting + Floating Pill Search Bar
            Text(
              'Hi $firstName, how can we help today?',
              style: Theme.of(context).textTheme.headlineMedium,
            ),
            const SizedBox(height: 4),
            Text(
              'Care profile: ${member.fullName} · ${member.relationship} · ${member.careTimezone}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            const SizedBox(height: 10),
            FloatingPillSearchBar(
              key: const Key('home_search_bar'),
              hintText: 'Search doctors, medicines, labs, symptoms...',
              onTap: () => context.go('/health?tab=store'),
              onVoiceTap: () => context.go('/health?tab=voice'),
            ),
            const SizedBox(height: 14),

            // 2. Hero SOS & Quick Dispatch Banner
            Container(
              key: const Key('home_hero_sos_card'),
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(
                borderRadius: BorderRadius.circular(24),
                gradient: LinearGradient(
                  colors: <Color>[colors.danger, colors.dangerDark],
                  begin: Alignment.topLeft,
                  end: Alignment.bottomRight,
                ),
                boxShadow: const <BoxShadow>[
                  BoxShadow(
                    color: Color(0x2EE11D48),
                    blurRadius: 20,
                    offset: Offset(0, 8),
                  ),
                ],
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: <Widget>[
                  Wrap(
                    spacing: 8,
                    runSpacing: 6,
                    crossAxisAlignment: WrapCrossAlignment.center,
                    children: <Widget>[
                      const LivePulseDot(color: Colors.white, size: 9),
                      Container(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 4),
                        decoration: BoxDecoration(
                          color: Colors.black.withValues(alpha: 0.24),
                          borderRadius: BorderRadius.circular(999),
                        ),
                        child: const Text(
                          '24x7 Rapid Emergency · Zero Login Needed',
                          style: TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w800,
                            fontSize: 12,
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 10),
                  Semantics(
                    header: true,
                    child: const Text(
                      'Medical Emergency or Urgent Specialist?',
                      style: TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w800,
                        fontSize: 20,
                        height: 1.2,
                      ),
                    ),
                  ),
                  const SizedBox(height: 4),
                  const Text(
                    'Dispatch an ambulance immediately or connect to the fastest verified ER & specialist near you.',
                    style: TextStyle(color: Colors.white, fontSize: 13.5, height: 1.35),
                  ),
                  const SizedBox(height: 14),
                  Wrap(
                    spacing: 10,
                    runSpacing: 8,
                    children: <Widget>[
                      FilledButton.icon(
                        key: const Key('home_open_sos_btn'),
                        onPressed: () => context.go('/sos'),
                        style: FilledButton.styleFrom(
                          backgroundColor: Colors.white,
                          foregroundColor: colors.dangerDark,
                        ),
                        icon: const ExcludeSemantics(child: Icon(Icons.emergency_rounded)),
                        label: const Text('SOS Emergency & Ambulance'),
                      ),
                      OutlinedButton.icon(
                        key: const Key('home_qr_card_btn'),
                        onPressed: () => context.go('/sos/card/preview'),
                        style: OutlinedButton.styleFrom(
                          foregroundColor: Colors.white,
                          side: const BorderSide(color: Colors.white, width: 1.4),
                        ),
                        icon: const ExcludeSemantics(child: Icon(Icons.qr_code_2_rounded)),
                        label: const Text('Emergency QR Card'),
                      ),
                    ],
                  ),
                ],
              ),
            ),
            const SizedBox(height: 20),

            // 3. Vibrant Swiggy-Style Bento Grid ("Healthcare Services")
            const SectionHeaderRow(title: 'Healthcare Services'),
            const SizedBox(height: 10),
            LayoutBuilder(
              builder: (context, constraints) {
                final tiles = <Widget>[
                  BentoServiceTile(
                    key: const Key('bento_tile_specialist'),
                    title: 'Instant Specialist',
                    subtitle: 'Nearby ER & doctors · Zero-ad ranking',
                    badgeText: 'Nearby ER',
                    icon: Icons.medical_services_rounded,
                    accentColor: colors.blue,
                    softBgColor: colors.blueSoft,
                    onTap: () => context.go('/sos'),
                  ),
                  BentoServiceTile(
                    key: const Key('bento_tile_pharmacy'),
                    title: '10-Min Pharmacy',
                    subtitle: 'Rx-to-cart · Locked GST prices',
                    badgeText: '10m Lock',
                    icon: Icons.local_pharmacy_rounded,
                    accentColor: colors.successDark,
                    softBgColor: colors.successSoft,
                    onTap: () => context.go('/health?tab=store'),
                  ),
                  BentoServiceTile(
                    key: const Key('bento_tile_diagnostics'),
                    title: 'Lab & Diagnostics',
                    subtitle: 'NABL-verified home pickup',
                    badgeText: 'NABL',
                    icon: Icons.biotech_rounded,
                    accentColor: colors.purple,
                    softBgColor: colors.purpleSoft,
                    onTap: () => context.go('/health?tab=store'),
                  ),
                  BentoServiceTile(
                    key: const Key('bento_tile_care'),
                    title: 'Home Nurse & Care',
                    subtitle: 'Verified RN / Attendant shifts',
                    badgeText: '24x7 Care',
                    icon: Icons.home_repair_service_rounded,
                    accentColor: colors.brandDark,
                    softBgColor: colors.brandSoft,
                    onTap: () => context.go('/health?tab=store'),
                  ),
                  BentoServiceTile(
                    key: const Key('bento_tile_blood'),
                    title: 'Blood SOS Ring',
                    subtitle: 'Live donor & blood bank ring',
                    badgeText: '5–20 km',
                    icon: Icons.bloodtype_rounded,
                    accentColor: colors.dangerDark,
                    softBgColor: colors.dangerSoft,
                    onTap: () => context.go('/ops?tab=hospital'),
                  ),
                  BentoServiceTile(
                    key: const Key('bento_tile_twin'),
                    title: 'Health Twin & Pillbox',
                    subtitle: 'OCR safety gate & offline doses',
                    badgeText: 'AES-256',
                    icon: Icons.monitor_heart_rounded,
                    accentColor: colors.amberDark,
                    softBgColor: colors.amberSoft,
                    onTap: () => context.go('/health?tab=twin'),
                  ),
                ];

                if (constraints.maxWidth < 340) {
                  return Column(
                    children: tiles
                        .map((t) => Padding(padding: const EdgeInsets.only(bottom: 12), child: t))
                        .toList(),
                  );
                }

                final rows = <Widget>[];
                for (var i = 0; i < tiles.length; i += 2) {
                  rows.add(
                    Padding(
                      padding: const EdgeInsets.only(bottom: 12),
                      child: Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Expanded(child: tiles[i]),
                          const SizedBox(width: 12),
                          Expanded(child: i + 1 < tiles.length ? tiles[i + 1] : const SizedBox.shrink()),
                        ],
                      ),
                    ),
                  );
                }
                return Column(children: rows);
              },
            ),
            const SizedBox(height: 12),

            // 4. Today's Pillbox Strip
            SectionHeaderRow(
              title: "Today's Pillbox",
              actionLabel: 'Open all',
              onAction: () => context.go('/health?tab=pillbox'),
            ),
            if (_pillboxFeedback != null) ...<Widget>[
              const SizedBox(height: 6),
              Semantics(
                liveRegion: true,
                container: true,
                child: StatusPill(
                  label: _pillboxFeedback!,
                  icon: Icons.check_circle_rounded,
                  background: colors.successSoft,
                  foreground: colors.successDark,
                ),
              ),
            ],
            const SizedBox(height: 10),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: _todayDoses.take(5).map((occ) {
                  final taken = occ.status == 'TAKEN';
                  return Container(
                    width: 260,
                    margin: const EdgeInsets.only(right: 12),
                    child: SectionCard(
                      padding: const EdgeInsets.all(14),
                      tintColor: taken ? colors.successSoft : Colors.white,
                      borderColor: taken ? colors.successDark : null,
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            crossAxisAlignment: WrapCrossAlignment.center,
                            children: <Widget>[
                              StatusPill(
                                label: occ.mealTiming.replaceAll('_', ' '),
                                icon: Icons.restaurant_rounded,
                                background: colors.bgSubtle,
                                foreground: colors.brandDark,
                              ),
                              StatusPill(
                                label: occ.status,
                                icon: taken ? Icons.check_circle : Icons.schedule,
                                background: taken ? Colors.white : colors.amberSoft,
                                foreground: taken ? colors.successDark : colors.amberDark,
                              ),
                            ],
                          ),
                          const SizedBox(height: 8),
                          Text(
                            '${occ.brandName} · ${occ.strength}',
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15),
                          ),
                          const SizedBox(height: 2),
                          Text(
                            '${occ.doseValue} ${occ.doseUnit}',
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                          const SizedBox(height: 10),
                          Semantics(
                            hint: 'Mark ${occ.brandName} ${occ.strength} taken now',
                            child: FilledButton.icon(
                              onPressed: taken ? null : () => _markDoseTaken(occ),
                              icon: const ExcludeSemantics(child: Icon(Icons.check, size: 18)),
                              label: Text(taken ? 'Taken' : 'Mark Taken'),
                            ),
                          ),
                        ],
                      ),
                    ),
                  );
                }).toList(),
              ),
            ),
            const SizedBox(height: 20),

            // 5. Nearby Care Around You (Live Map Preview + Horizontal Cards)
            SectionHeaderRow(
              title: 'Nearby Care Around You',
              actionLabel: 'Full Map',
              onAction: () => context.go('/sos'),
            ),
            const SizedBox(height: 8),
            InkWell(
              borderRadius: BorderRadius.circular(24),
              onTap: () => context.go('/sos'),
              child: AarogyaMapView(
                key: const Key('home_nearby_map'),
                height: 165,
                pickupLat: location.lat,
                pickupLon: location.lon,
                addressLabel: location.addressLabel,
                pins: nearbyPins,
                offlineMode: !controller.isOnline,
                isGpsLive: location.status == LocationStatus.gpsLive,
                interactive: false,
                mapUnavailable: location.status == LocationStatus.permissionDenied,
              ),
            ),
            const SizedBox(height: 12),
            SingleChildScrollView(
              scrollDirection: Axis.horizontal,
              child: Row(
                children: nearbyPins.map((pin) {
                  return Container(
                    width: 248,
                    margin: const EdgeInsets.only(right: 12),
                    child: SectionCard(
                      padding: const EdgeInsets.all(14),
                      onTap: () {
                        if (pin.kind == MapFacilityKind.pharmacy ||
                            pin.kind == MapFacilityKind.lab ||
                            pin.kind == MapFacilityKind.homeCare) {
                          context.go('/health?tab=store');
                        } else {
                          context.go('/sos');
                        }
                      },
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          StatusPill(
                            label: pin.etaText,
                            icon: Icons.directions_car_outlined,
                            background: colors.blueSoft,
                            foreground: colors.blue,
                          ),
                          const SizedBox(height: 8),
                          Text(
                            pin.title,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                          ),
                          const SizedBox(height: 4),
                          Text(
                            pin.subtitle,
                            maxLines: 2,
                            overflow: TextOverflow.ellipsis,
                            style: Theme.of(context).textTheme.bodySmall,
                          ),
                        ],
                      ),
                    ),
                  );
                }).toList(),
              ),
            ),
            const SizedBox(height: 20),

            // 6. Clean Footer Workspace Switcher Card for Clinical/B2B/Field/Governance Roles
            SectionCard(
              key: const Key('home_workspace_switcher_btn'),
              tintColor: colors.bgSubtle,
              borderColor: colors.brand.withValues(alpha: 0.28),
              onTap: () => _openQuickRoleSwitcherSheet(context),
              child: Row(
                children: <Widget>[
                  ExcludeSemantics(
                    child: CircleAvatar(
                      radius: 22,
                      backgroundColor: colors.brandSoft,
                      child: Icon(Icons.workspaces_outline, color: colors.brandDark),
                    ),
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        const Text(
                          'Doctor, Hospital, Pharmacist, Lab, Field Partner or Governance?',
                          style: TextStyle(fontWeight: FontWeight.w800, fontSize: 14.5),
                        ),
                        const SizedBox(height: 2),
                        Text(
                          controller.session == null
                              ? 'Switch role workspace or verify OTP + TOTP MFA'
                              : 'Signed in as ${controller.session!.role} · Switch workspace',
                          style: Theme.of(context).textTheme.bodySmall,
                        ),
                      ],
                    ),
                  ),
                  const ExcludeSemantics(child: Icon(Icons.chevron_right)),
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}
