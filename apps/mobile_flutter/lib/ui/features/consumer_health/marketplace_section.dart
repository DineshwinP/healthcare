import 'dart:async';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/aarogya_map_view.dart';
import '../../core/widgets/shared_widgets.dart';

class MarketplaceSection extends StatefulWidget {
  const MarketplaceSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<MarketplaceSection> createState() => _MarketplaceSectionState();
}

class _MarketplaceSectionState extends State<MarketplaceSection> {
  final TextEditingController _saltCtrl = TextEditingController(text: 'NFI-MET-500');
  final TextEditingController _loincCtrl = TextEditingController(text: '4548-4,24323-8,PET-CT-WB');

  bool _loading = false;
  String? _statusNote;
  String? _errorText;
  List<PharmacyStockItem> _stock = <PharmacyStockItem>[];
  final Map<String, int> _qtyByItem = <String, int>{};
  int _quotedItemCount = 1;
  Map<String, dynamic>? _activeQuote;
  DateTime? _quoteExpiresAtUtc;
  Duration? _quoteRemaining;
  Timer? _quoteTimer;
  Map<String, dynamic>? _activeOrder;
  Map<String, dynamic>? _diagMatch;
  Map<String, dynamic>? _careQuote;
  Map<String, dynamic>? _careShift;
  bool _homeCollection = true;
  bool _isRnCare = false;

  @override
  void initState() {
    super.initState();
    if (widget.controller.isOnline) {
      _searchPharmacy();
    }
  }

  @override
  void dispose() {
    _quoteTimer?.cancel();
    _saltCtrl.dispose();
    _loincCtrl.dispose();
    super.dispose();
  }

  void _startQuoteCountdown(String? expiresIso) {
    _quoteTimer?.cancel();
    final parsed = expiresIso != null ? DateTime.tryParse(expiresIso)?.toUtc() : null;
    if (parsed == null) {
      _quoteExpiresAtUtc = null;
      _quoteRemaining = null;
      return;
    }
    _quoteExpiresAtUtc = parsed;
    _quoteRemaining = parsed.difference(DateTime.now().toUtc());
    _quoteTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (!mounted || _quoteExpiresAtUtc == null) {
        _quoteTimer?.cancel();
        return;
      }
      final diff = _quoteExpiresAtUtc!.difference(DateTime.now().toUtc());
      setState(() => _quoteRemaining = diff.isNegative ? Duration.zero : diff);
      if (diff.isNegative) {
        _quoteTimer?.cancel();
      }
    });
  }

  String _formatQuoteCountdown(Duration? remaining, String? rawIso) {
    final formattedTime = rawIso != null && DateTime.tryParse(rawIso) != null
        ? DateFormat('HH:mm:ss').format(DateTime.parse(rawIso).toLocal())
        : (rawIso ?? '-');
    if (remaining == null) return 'Expires at $formattedTime';
    if (remaining <= Duration.zero) return 'EXPIRED at $formattedTime — Re-lock quote';
    final mins = remaining.inMinutes.toString().padLeft(2, '0');
    final secs = (remaining.inSeconds % 60).toString().padLeft(2, '0');
    return 'Lock valid for ${mins}m ${secs}s (until $formattedTime)';
  }

  Future<void> _searchPharmacy() async {
    if (!widget.controller.isOnline) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pharmacy/search?nfi_salt_code=${Uri.encodeComponent(_saltCtrl.text.trim())}',
        token: widget.controller.session?.accessToken,
      );
      if (mounted) {
        setState(() => _stock = asJsonMapList(res['items']).map(PharmacyStockItem.fromJson).toList());
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _lock10MinQuote(PharmacyStockItem item, {bool loose = false}) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _errorText = 'Please sign in as Patient / Caregiver before creating a 10-min checkout quote.');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final qty = loose
          ? 3
          : ((_qtyByItem[item.inventoryItemId] ?? 1) * item.unitsPerPack);
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/quotes',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'patient_member_id': widget.controller.activeMemberId,
          'seller_facility_id': item.facilityId,
          'quote_type': 'PHARMACY',
          'lines': <Map<String, dynamic>>[
            <String, dynamic>{
              'inventory_item_id': item.inventoryItemId,
              'qty_units': qty,
              'loose_requested': loose,
            },
          ],
        },
      );
      setState(() {
        _quotedItemCount = loose ? 1 : (_qtyByItem[item.inventoryItemId] ?? 1);
        _activeQuote = res;
        _statusNote = '10-minute checkout quote locked (${formatPaiseInr(res["total_minor"])}).';
      });
      _startQuoteCountdown(res['expires_at']?.toString());
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _commitOrder() async {
    final token = widget.controller.session?.accessToken;
    final quote = _activeQuote;
    if (token == null || quote == null) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/orders',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'quote_id': quote['quote_id'],
          'patient_member_id': widget.controller.activeMemberId,
          'payment_method': 'HOSTED_UPI',
        },
      );
      setState(() {
        _activeOrder = res;
        _statusNote = 'Order created · Hosted UPI Checkout URL issued (Zero Raw PAN/CVV).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _matchDiagnostics() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _errorText = 'Please sign in before matching diagnostics panels.');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final codes = _loincCtrl.text
          .split(',')
          .map((e) => e.trim())
          .where((e) => e.isNotEmpty)
          .toList();
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/diagnostics/match',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'patient_member_id': widget.controller.activeMemberId,
          'origin': <String, dynamic>{'lat': 17.4062, 'lon': 78.4744},
          'loinc_codes': codes,
          'preferred_date': DateTime.now().add(const Duration(days: 1)).toIso8601String().substring(0, 10),
          'home_collection_preferred': _homeCollection,
        },
      );
      setState(() {
        _diagMatch = res;
        _statusNote = 'Diagnostics matching complete (${asJsonMapList(res["two_site_union_plans"]).length} 2-site union option(s)).';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _bookCareShiftQuote() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _errorText = 'Please sign in before booking a Care Shift.');
      return;
    }
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final quote = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/care/quotes',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'member_id': widget.controller.activeMemberId,
          'facility_id': PilotIds.facCare1,
          'care_tier': _isRnCare ? 'HOME_IV_RN' : 'POST_OP',
          'required_worker_role': _isRnCare ? 'RN' : 'ATTENDANT',
          if (_isRnCare) 'rn_order_id': PilotIds.sampleMedOrderId,
          'local_timezone': 'Asia/Kolkata',
          'start_at': '2026-12-13T14:30:00Z',
          'end_at': '2026-12-14T02:30:00Z',
        },
      );
      final shift = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/care/shifts',
        method: 'POST',
        token: token,
        memberScoped: true,
        body: <String, dynamic>{
          'quote_id': quote['quote_id'],
          'member_id': widget.controller.activeMemberId,
          'worker_id': _isRnCare ? PilotIds.userFieldRn : PilotIds.userFieldAttendant,
          if (_isRnCare) 'rn_order_id': PilotIds.sampleMedOrderId,
        },
      );
      setState(() {
        _careQuote = quote;
        _careShift = shift;
        _statusNote = 'Care Shift booked (${formatPaiseInr(quote["total_minor"])}) with Day/Night IST minute split.';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final offline = !widget.controller.isOnline;
    final storeSites = buildNearbyCorridorPins(widget.controller.locationState)
        .where((p) => p.kind == MapFacilityKind.pharmacy || p.kind == MapFacilityKind.lab)
        .toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        if (offline) ...<Widget>[
          Semantics(
            liveRegion: true,
            container: true,
            child: SectionCard(
              tintColor: colors.dangerSoft,
              borderColor: colors.dangerDark,
              child: Row(
                children: <Widget>[
                  ExcludeSemantics(child: Icon(Icons.lock_clock, color: colors.dangerDark)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      'OFFLINE COMMERCE BLOCKED · Offline: Checkout paused for safety. Quote locks & stock holds require live network verification.',
                      style: TextStyle(color: colors.dangerDark, fontWeight: FontWeight.w800),
                    ),
                  ),
                ],
              ),
            ),
          ),
          const SizedBox(height: 12),
        ],
        QuickRoleAuthCard(
          controller: widget.controller,
          roleLabel: 'Patient / Caregiver',
          phone: '+919848000001',
        ),
        const SizedBox(height: 12),
        const SectionHeading('Nearby Verified Pharmacies & NABL Labs'),
        const SizedBox(height: 8),
        SingleChildScrollView(
          scrollDirection: Axis.horizontal,
          child: Row(
            children: storeSites.map((site) {
              final isLab = site.kind == MapFacilityKind.lab;
              return Container(
                width: 245,
                margin: const EdgeInsets.only(right: 10),
                child: SectionCard(
                  padding: const EdgeInsets.all(12),
                  tintColor: isLab ? colors.purpleSoft : colors.successSoft,
                  borderColor: (isLab ? colors.purple : colors.successDark).withValues(alpha: 0.35),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: <Widget>[
                          StatusPill(
                            label: site.etaText,
                            icon: Icons.directions_bike_rounded,
                            background: Colors.white,
                            foreground: isLab ? colors.purple : colors.successDark,
                          ),
                          StatusPill(
                            label: isLab ? 'NABL Lab' : '24x7 Rx',
                            icon: isLab ? Icons.biotech : Icons.local_pharmacy,
                            background: Colors.white,
                            foreground: isLab ? colors.purple : colors.successDark,
                          ),
                        ],
                      ),
                      const SizedBox(height: 6),
                      Text(
                        site.title,
                        maxLines: 2,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(fontWeight: FontWeight.w800),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        site.subtitle,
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
        const SizedBox(height: 12),
        if (_statusNote != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: Semantics(
              liveRegion: true,
              container: true,
              child: SectionCard(
                tintColor: colors.brandSoft,
                borderColor: colors.brandDark,
                child: Row(
                  children: <Widget>[
                    ExcludeSemantics(child: Icon(Icons.info_outline, color: colors.brandDark)),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        _statusNote!,
                        style: TextStyle(fontWeight: FontWeight.w700, color: colors.brandDark),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        if (_errorText != null)
          Padding(
            padding: const EdgeInsets.only(bottom: 12),
            child: StateBoundary(
              isLoading: false,
              isEmpty: false,
              errorText: _errorText,
              onRetry: () => setState(() => _errorText = null),
              child: const SizedBox.shrink(),
            ),
          ),
        // 1. Swiggy Instamart-Style Pharmacy Fulfillment + Sticky Quote Cart Bar
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                '1. Verified Pharmacy & 10-Min Quote Lock',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              LayoutBuilder(
                builder: (context, constraints) {
                  final saltField = TextField(
                    controller: _saltCtrl,
                    textInputAction: TextInputAction.search,
                    decoration: const InputDecoration(labelText: 'NFI-2026 Salt Code'),
                  );
                  final searchBtn = FilledButton(
                    onPressed: offline || _loading ? null : _searchPharmacy,
                    child: const Text('Search'),
                  );
                  if (constraints.maxWidth < 420) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[saltField, const SizedBox(height: 8), searchBtn],
                    );
                  }
                  return Row(
                    children: <Widget>[
                      Expanded(child: saltField),
                      const SizedBox(width: 8),
                      searchBtn,
                    ],
                  );
                },
              ),
              const SizedBox(height: 10),
              ..._stock.map((item) {
                final packCount = _qtyByItem[item.inventoryItemId] ?? 1;
                return Container(
                  margin: const EdgeInsets.only(bottom: 10),
                  padding: const EdgeInsets.all(14),
                  decoration: BoxDecoration(
                    color: colors.bgSubtle,
                    borderRadius: BorderRadius.circular(18),
                    border: Border.all(color: colors.border),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: <Widget>[
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          StatusPill(
                            label: 'NFI ${item.nfiSaltCode}',
                            icon: Icons.verified_outlined,
                            background: Colors.white,
                            foreground: colors.brandDark,
                          ),
                          StatusPill(
                            label: item.isStaleFeed ? 'STALE: Call to Confirm' : 'Live Stock (${item.availableUnits})',
                            icon: item.isStaleFeed ? Icons.schedule : Icons.inventory_2_outlined,
                            background: item.isStaleFeed ? colors.amberSoft : colors.successSoft,
                            foreground: item.isStaleFeed ? colors.amberDark : colors.successDark,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      Text(
                        '${item.brandName} · ${item.strength}',
                        style: const TextStyle(fontWeight: FontWeight.w800, fontSize: 15.5),
                      ),
                      const SizedBox(height: 4),
                      Text(
                        'Sale ${formatPaiseInr(item.salePriceMinor)} · MRP ${formatPaiseInr(item.mrpMinor)}'
                        '${item.janAushadhiPriceMinor != null ? " · Jan Aushadhi ${formatPaiseInr(item.janAushadhiPriceMinor)}" : ""}',
                        style: TextStyle(color: colors.successDark, fontWeight: FontWeight.w700),
                      ),
                      Text(
                        'Batch ${item.batchNo} · ${item.unitsPerPack} tabs/pack',
                        style: Theme.of(context).textTheme.bodySmall,
                      ),
                      const SizedBox(height: 10),
                      Wrap(
                        spacing: 8,
                        runSpacing: 8,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        children: <Widget>[
                          Container(
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(14),
                              border: Border.all(color: colors.borderStrong),
                            ),
                            child: Row(
                              mainAxisSize: MainAxisSize.min,
                              children: <Widget>[
                                IconButton(
                                  tooltip: 'Decrease pack quantity for ${item.brandName}',
                                  onPressed: packCount > 1
                                      ? () => setState(() => _qtyByItem[item.inventoryItemId] = packCount - 1)
                                      : null,
                                  icon: const Icon(Icons.remove, size: 18),
                                ),
                                Text(
                                  '$packCount pack',
                                  style: const TextStyle(fontWeight: FontWeight.w800),
                                ),
                                IconButton(
                                  tooltip: 'Increase pack quantity for ${item.brandName}',
                                  onPressed: packCount < 5
                                      ? () => setState(() => _qtyByItem[item.inventoryItemId] = packCount + 1)
                                      : null,
                                  icon: const Icon(Icons.add, size: 18),
                                ),
                              ],
                            ),
                          ),
                          Semantics(
                            hint: 'Add $packCount pack of ${item.brandName} and lock 10-minute quote',
                            child: FilledButton.icon(
                              onPressed: offline || _loading || !item.isSellable
                                  ? null
                                  : () => _lock10MinQuote(item),
                              icon: const ExcludeSemantics(child: Icon(Icons.add_shopping_cart)),
                              label: const Text('Add & Lock 10m Quote'),
                            ),
                          ),
                          if (item.looseSaleAllowed)
                            Semantics(
                              hint: 'Lock 10-minute loose quote for 3 tablets of ${item.brandName}',
                              child: OutlinedButton(
                                onPressed: offline || _loading || !item.isSellable
                                    ? null
                                    : () => _lock10MinQuote(item, loose: true),
                                child: const Text('3 Loose Tabs'),
                              ),
                            ),
                        ],
                      ),
                    ],
                  ),
                );
              }),
              if (_activeQuote != null) ...<Widget>[
                const SizedBox(height: 10),
                StickyBottomCartBar(
                  itemCount: _quotedItemCount,
                  totalLabel: formatPaiseInr(_activeQuote!['total_minor']),
                  countdownLabel: _formatQuoteCountdown(
                    _quoteRemaining,
                    _activeQuote!['expires_at']?.toString(),
                  ),
                  ctaLabel: 'Checkout (Hosted UPI)',
                  disabled: offline ||
                      _loading ||
                      (_quoteRemaining != null && _quoteRemaining! <= Duration.zero),
                  onCheckout: _commitOrder,
                ),
              ],
              if (_activeOrder != null) ...<Widget>[
                const SizedBox(height: 10),
                Semantics(
                  liveRegion: true,
                  child: Text(
                    'Order ${_activeOrder!["order_id"]} · Payment Intent ${_activeOrder!["payment_intent_id"]}',
                    style: TextStyle(color: colors.successDark, fontWeight: FontWeight.w700),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        // 2. Diagnostics Matcher
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                '2. Diagnostics Complete & 2-Site Union Matcher',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              TextField(
                controller: _loincCtrl,
                textInputAction: TextInputAction.done,
                decoration: const InputDecoration(labelText: 'LOINC / Rare Test Codes (comma-separated)'),
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _homeCollection,
                onChanged: (v) => setState(() => _homeCollection = v),
                title: const Text('Prefer Home Phlebotomy Collection'),
              ),
              FilledButton.icon(
                onPressed: offline || _loading ? null : _matchDiagnostics,
                style: FilledButton.styleFrom(backgroundColor: colors.purple),
                icon: const ExcludeSemantics(child: Icon(Icons.biotech)),
                label: const Text('Find Valid NABL Labs & 2-Site Plans'),
              ),
              if (_diagMatch != null) ...<Widget>[
                const SizedBox(height: 10),
                Text(
                  'Uncovered Rare Tests: ${asStringList(_diagMatch!["uncovered_loinc_codes"]).isEmpty ? "None" : asStringList(_diagMatch!["uncovered_loinc_codes"]).join(", ")}',
                  style: TextStyle(fontWeight: FontWeight.w700, color: colors.amberDark),
                ),
                ...asJsonMapList(_diagMatch!['single_site_plans']).map(
                  (p) => ListTile(
                    leading: ExcludeSemantics(child: Icon(Icons.verified, color: colors.successDark)),
                    title: Text('${p['facility_name']} (${p['distance_m']}m)'),
                    subtitle: Text('Total ${formatPaiseInr(p['total_price_minor'])} · Accredited match: ${p['valid_accredited_count']}'),
                  ),
                ),
                ...asJsonMapList(_diagMatch!['two_site_union_plans']).map(
                  (p) => ListTile(
                    leading: ExcludeSemantics(child: Icon(Icons.alt_route, color: colors.blue)),
                    title: Text('2-Site Split: ${asStringList(p["facilities"]).join(" + ")}'),
                    subtitle: Text('Covered: ${asStringList(p["covered_loinc_codes"]).join(", ")} · Total ${formatPaiseInr(p["total_price_minor"])}'),
                  ),
                ),
              ],
            ],
          ),
        ),
        const SizedBox(height: 12),
        // 3. Home Care Shifts (IST Day/Night split)
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                '3. Home Care Attendant & RN Shifts (20:00–08:00 IST Split)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              SwitchListTile(
                contentPadding: EdgeInsets.zero,
                value: _isRnCare,
                onChanged: (v) => setState(() => _isRnCare = v),
                title: const Text('HOME_IV_RN Tier (Requires Signed Rx Order)'),
                subtitle: Text('Role required: ${_isRnCare ? "RN" : "ATTENDANT"} · Split Day 08–22 vs Night 22–08'),
              ),
              FilledButton.icon(
                onPressed: offline || _loading ? null : _bookCareShiftQuote,
                icon: const ExcludeSemantics(child: Icon(Icons.home_repair_service)),
                label: Text('Quote & Book ${_isRnCare ? "RN" : "Attendant"} Shift'),
              ),
              if (_careQuote != null && _careShift != null) ...<Widget>[
                const SizedBox(height: 10),
                Text(
                  'Shift ID: ${_careShift!["shift_id"]} · Start OTP: ${_careShift!["start_otp_dev"] ?? "Issued"} · End OTP: ${_careShift!["end_otp_dev"] ?? "Issued"}',
                  style: TextStyle(fontWeight: FontWeight.w700, color: colors.brandDark),
                ),
                Text(
                  'Total: ${formatPaiseInr(_careQuote!["total_minor"])} · Rate Segments: ${asJsonMapList(_careQuote!["rate_segments"]).map((s) => "${s['band']}: ${s['minutes']}m").join(" / ")}',
                  style: Theme.of(context).textTheme.bodySmall,
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
