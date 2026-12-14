import 'package:material_ui/material_ui.dart';
import 'package:uuid/uuid.dart';
import '../../../data/services/api_client.dart';
import '../../../domain/models/core_models.dart';
import '../../../domain/models/pilot_constants.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/shared_widgets.dart';

class PharmacyOpsSection extends StatefulWidget {
  const PharmacyOpsSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<PharmacyOpsSection> createState() => _PharmacyOpsSectionState();
}

class _PharmacyOpsSectionState extends State<PharmacyOpsSection> {
  final Uuid _uuid = const Uuid();
  final TextEditingController _posQtyCtrl = TextEditingController(text: '2');
  bool _loading = false;
  bool _posQuarantined = false;
  String? _statusMsg;
  String? _errorText;
  List<Map<String, dynamic>> _orders = <Map<String, dynamic>>[];
  List<Map<String, dynamic>> _ledger = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    if (widget.controller.session != null) {
      _refresh();
    }
  }

  @override
  void dispose() {
    _posQtyCtrl.dispose();
    super.dispose();
  }

  Future<void> _refresh() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final ordRes = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pharmacy/orders',
        token: token,
      );
      final ledRes = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/finance/ledger',
        token: token,
      );
      if (mounted) {
        setState(() {
          _orders = asJsonMapList(ordRes['orders']);
          _ledger = asJsonMapList(ledRes['entries']);
        });
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _importBatch() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    final suffix = _uuid.v4().substring(0, 6).toUpperCase();
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pharmacy/import',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'facility_id': PilotIds.facPharmacy1,
          'commit': true,
          'rows': <Map<String, dynamic>>[
            <String, dynamic>{
              'sku': 'SKU-MOB-$suffix',
              'batch_no': 'BATCH-$suffix',
              'manufacturer': 'Cipla Pilot Labs',
              'brand_name': 'Glycomet Trio $suffix',
              'nfi_salt_code': 'NFI-MET-500',
              'strength': '500mg',
              'form': 'TABLET',
              'units_per_pack': 10,
              'loose_sale_allowed': true,
              'expiry_date': '2027-12-31',
              'schedule_class': 'H',
              'on_hand': 40,
              'mrp_minor': 4500,
              'sale_price_minor': 3800,
              'discount_minor': 0,
              'hsn_code': '30049099',
              'gst_rule_version': 'GST-PHARM-2026-v1',
              'delivery_radius_m': 10000,
              'is_24x7_icu': true,
            },
          ],
        },
      );
      setState(() => _statusMsg = 'Atomic staging CSV/lot import committed (SKU-MOB-$suffix).');
      await _refresh();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _reconcilePos() async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final qty = int.tryParse(_posQtyCtrl.text.trim()) ?? 2;
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pharmacy/pos-reconcile',
        method: 'POST',
        token: token,
        body: <String, dynamic>{
          'facility_id': PilotIds.facPharmacy1,
          'inventory_item_id': PilotIds.pharmItemMetformin,
          'observed_pos_qty': qty,
        },
      );
      setState(() {
        _posQuarantined = res['quarantined'] == true;
        _statusMsg = 'POS Reconciled · Quarantined on shortfall: ${res["quarantined"]}';
      });
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _orderAction(String orderId, String endpoint) async {
    final token = widget.controller.session?.accessToken;
    if (token == null || token.isEmpty) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        '/v2/pharmacy/orders/$orderId/$endpoint',
        method: 'POST',
        token: token,
      );
      setState(() => _statusMsg = 'Order ${orderId.substring(0, 8)} $endpoint -> ${res["status"] ?? res["acknowledged_lines"]}');
      await _refresh();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        QuickRoleAuthCard(
          controller: widget.controller,
          roleLabel: 'Pharmacist (MFA + License)',
          phone: '+919848000009',
          onSignedIn: _refresh,
        ),
        const SizedBox(height: 12),
        if (_statusMsg != null)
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
                        _statusMsg!,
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
        SectionCard(
          tintColor: _posQuarantined ? colors.dangerSoft : Colors.white,
          borderColor: _posQuarantined ? colors.dangerDark : null,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  SectionHeading(
                    'Inventory Lots & POS Quarantine (Sole-Writer)',
                    style: Theme.of(context).textTheme.titleMedium,
                  ),
                  StatusPill(
                    label: _posQuarantined ? 'LOT QUARANTINED' : 'Batch Ledger Healthy',
                    icon: _posQuarantined ? Icons.warning_amber_rounded : Icons.verified_outlined,
                    background: _posQuarantined ? Colors.white : colors.successSoft,
                    foreground: _posQuarantined ? colors.dangerDark : colors.successDark,
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Container(
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: colors.bgSubtle,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: colors.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: <Widget>[
                    const Text(
                      'Lot MET-2026-A · Glycomet 500 SR · Exp 2027-12-31',
                      style: TextStyle(fontWeight: FontWeight.w800),
                    ),
                    const SizedBox(height: 4),
                    Text(
                      'Reserved 4 / On-Hand 40 (0 <= reserved <= on_hand) · MRP ₹45.00',
                      style: Theme.of(context).textTheme.bodySmall,
                    ),
                    const SizedBox(height: 6),
                    LinearProgressIndicator(
                      value: 0.10,
                      color: _posQuarantined ? colors.dangerDark : colors.successDark,
                      backgroundColor: Colors.white,
                    ),
                  ],
                ),
              ),
              const SizedBox(height: 10),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  FilledButton.icon(
                    onPressed: _loading ? null : _importBatch,
                    icon: const ExcludeSemantics(child: Icon(Icons.upload_file)),
                    label: const Text('Stage & Commit CSV Lot'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _loading ? null : _refresh,
                    icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                    label: const Text('Refresh Orders & Ledger'),
                  ),
                ],
              ),
              const SizedBox(height: 10),
              LayoutBuilder(
                builder: (context, constraints) {
                  final posField = TextField(
                    controller: _posQtyCtrl,
                    keyboardType: TextInputType.number,
                    textInputAction: TextInputAction.done,
                    decoration: const InputDecoration(labelText: 'Observed POS Qty'),
                  );
                  final posBtn = FilledButton(
                    onPressed: _loading ? null : _reconcilePos,
                    child: const Text('POS Sync'),
                  );
                  if (constraints.maxWidth < 420) {
                    return Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: <Widget>[posField, const SizedBox(height: 8), posBtn],
                    );
                  }
                  return Row(
                    children: <Widget>[
                      Expanded(child: posField),
                      const SizedBox(width: 8),
                      posBtn,
                    ],
                  );
                },
              ),
            ],
          ),
        ),
        const SizedBox(height: 12),
        SectionCard(
          tintColor: colors.amberSoft,
          borderColor: colors.amberBorder,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  StatusPill(
                    label: 'rx.superseded.v1 · +5m Escalation SLA',
                    icon: Icons.notification_important_rounded,
                    background: Colors.white,
                    foreground: colors.amberDark,
                  ),
                  Text(
                    'Superseded lines freeze automatically',
                    style: TextStyle(color: colors.amberDark, fontWeight: FontWeight.w800),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              SectionHeading(
                'Pharmacy Orders & Urgency Acknowledgment (${_orders.length})',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              ..._orders.take(5).map((o) {
                final oid = o['id']?.toString() ?? '';
                final shortId = oid.length >= 8 ? oid.substring(0, 8) : oid;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Card(
                    color: Colors.white,
                    child: Padding(
                      padding: const EdgeInsets.all(10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text('Order $shortId · ${o["status"]}', style: const TextStyle(fontWeight: FontWeight.w700)),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 6,
                            runSpacing: 6,
                            children: <Widget>[
                              Semantics(
                                hint: 'Accept pharmacy order $shortId',
                                child: OutlinedButton(
                                  onPressed: _loading ? null : () => _orderAction(oid, 'accept'),
                                  child: const Text('Accept'),
                                ),
                              ),
                              Semantics(
                                hint: 'Issue GST invoice for order $shortId',
                                child: OutlinedButton(
                                  onPressed: _loading ? null : () => _orderAction(oid, 'invoice'),
                                  child: const Text('GST Invoice'),
                                ),
                              ),
                              Semantics(
                                hint: 'Acknowledge rx.superseded.v1 for order $shortId',
                                child: FilledButton(
                                  onPressed: _loading ? null : () => _orderAction(oid, 'ack-supersede'),
                                  style: FilledButton.styleFrom(backgroundColor: colors.amberDark),
                                  child: const Text('Ack rx.superseded (+5m)'),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  ),
                );
              }),
              if (_ledger.isNotEmpty) ...<Widget>[
                const Divider(),
                SectionHeading('Double-Entry Finance Ledger (${_ledger.length} entries)'),
                ..._ledger.take(6).map(
                  (e) => ListTile(
                    contentPadding: EdgeInsets.zero,
                    title: Text('DR ${e["debit_account"]} -> CR ${e["credit_account"]}'),
                    subtitle: Text(
                      'Amount: ${formatPaiseInr(e["amount_minor"])}',
                      style: const TextStyle(fontWeight: FontWeight.w800),
                    ),
                  ),
                ),
              ],
            ],
          ),
        ),
      ],
    );
  }
}
