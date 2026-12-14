import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/api_client.dart';
import '../../../data/services/location_service.dart';
import '../../../domain/models/core_models.dart';
import '../../core/state/app_controller.dart';
import '../../core/theme/aarogya_theme.dart';
import '../../core/widgets/aarogya_map_view.dart';
import '../../core/widgets/shared_widgets.dart';

class FieldPartnerSection extends StatefulWidget {
  const FieldPartnerSection({super.key, required this.controller});

  final AppController controller;

  @override
  State<FieldPartnerSection> createState() => _FieldPartnerSectionState();
}

class _FieldPartnerSectionState extends State<FieldPartnerSection> {
  final TextEditingController _dispatchIdCtrl = TextEditingController();
  final TextEditingController _otpCtrl = TextEditingController(text: '111111');
  bool _loading = false;
  String? _statusMsg;
  String? _errorText;
  Map<String, dynamic>? _assignment;
  List<Map<String, dynamic>> _shifts = <Map<String, dynamic>>[];

  @override
  void initState() {
    super.initState();
    _dispatchIdCtrl.text = widget.controller.activeDispatchId ?? '';
    if (widget.controller.session != null) {
      _loadForCurrentRole();
    }
  }

  @override
  void dispose() {
    _dispatchIdCtrl.dispose();
    _otpCtrl.dispose();
    super.dispose();
  }

  Future<void> _signInSubRole(String phone) async {
    setState(() {
      _loading = true;
      _errorText = null;
      _assignment = null;
    });
    try {
      await widget.controller.loginWithPhoneOtpAndOptionalMfa(phone: phone);
      await _loadForCurrentRole();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _loadForCurrentRole() async {
    final session = widget.controller.session;
    if (session == null) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      if (session.subRole == 'DRIVER' || session.subRole == 'PARAMEDIC') {
        final dFilter = _dispatchIdCtrl.text.trim();
        final path = dFilter.isEmpty ? '/v2/field/assignment' : '/v2/field/assignment?dispatch_id=$dFilter';
        final res = await widget.controller.apiClient.requestJson(
          ApiTarget.emergency,
          path,
          token: session.accessToken,
        );
        if (mounted) setState(() => _assignment = res);
      } else {
        final res = await widget.controller.apiClient.requestJson(
          ApiTarget.core,
          '/v2/care/shifts',
          token: session.accessToken,
        );
        if (mounted) setState(() => _shifts = asJsonMapList(res['shifts']));
      }
    } on Object catch (e) {
      if (mounted) setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _testDriverCardIsolation() async {
    final token = widget.controller.session?.accessToken;
    if (token == null) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      await widget.controller.apiClient.requestJson(
        ApiTarget.emergency,
        '/v2/field/assignment/emergency-card',
        token: token,
      );
      setState(() => _statusMsg = 'Authorized Emergency Card & Latest Annotation retrieved.');
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _checkInOrOutShift(String shiftId, {required bool checkIn, bool shortenObs = false}) async {
    final token = widget.controller.session?.accessToken;
    if (token == null) return;
    setState(() {
      _loading = true;
      _errorText = null;
    });
    try {
      final path = checkIn ? '/v2/care/shifts/$shiftId/checkin' : '/v2/care/shifts/$shiftId/checkout';
      final res = await widget.controller.apiClient.requestJson(
        ApiTarget.core,
        path,
        method: 'POST',
        token: token,
        body: checkIn
            ? <String, dynamic>{
                'otp_code': _otpCtrl.text.trim(),
                if (widget.controller.session?.subRole == 'RN')
                  'aseptic_checklist': <Map<String, dynamic>>[
                    <String, dynamic>{'item': 'Sterile gloves + IV hub swab', 'checked': true},
                  ],
              }
            : <String, dynamic>{
                'otp_code': _otpCtrl.text.trim(),
                if (shortenObs) 'observation_duration_min': 5,
              },
      );
      setState(() => _statusMsg = 'Shift ${shiftId.substring(0, 8)} -> ${res["status"]}');
      await _loadForCurrentRole();
    } on Object catch (e) {
      setState(() => _errorText = e.toString());
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);
    final subRole = widget.controller.session?.subRole ?? 'NONE';

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: <Widget>[
        SectionCard(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              SectionHeading(
                'Strict Field Partner Role Isolation (4 Sub-Roles)',
                style: Theme.of(context).textTheme.titleMedium,
              ),
              const SizedBox(height: 8),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: <Widget>[
                  ChoiceChip(
                    key: const Key('field_role_driver'),
                    selected: subRole == 'DRIVER',
                    label: const Text('DRIVER (Route Only)'),
                    onSelected: (_) => _signInSubRole('+919848000013'),
                  ),
                  ChoiceChip(
                    key: const Key('field_role_paramedic'),
                    selected: subRole == 'PARAMEDIC',
                    label: const Text('PARAMEDIC'),
                    onSelected: (_) => _signInSubRole('+919848000014'),
                  ),
                  ChoiceChip(
                    key: const Key('field_role_rn'),
                    selected: subRole == 'RN',
                    label: const Text('RN (Home IV)'),
                    onSelected: (_) => _signInSubRole('+919848000016'),
                  ),
                  ChoiceChip(
                    key: const Key('field_role_attendant'),
                    selected: subRole == 'ATTENDANT',
                    label: const Text('ATTENDANT (ADL)'),
                    onSelected: (_) => _signInSubRole('+919848000017'),
                  ),
                ],
              ),
            ],
          ),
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
              onRetry: _loadForCurrentRole,
              child: const SizedBox.shrink(),
            ),
          ),
        if (subRole == 'DRIVER' || subRole == 'PARAMEDIC') ...<Widget>[
          SectionCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SectionHeading(
                  subRole == 'DRIVER'
                      ? 'DRIVER Route Navigation Only (Clinical Endpoints Return 403)'
                      : 'PARAMEDIC Scoped Assignment, Card & Latest Signed Annotation',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 10),
                AarogyaMapView(
                  height: 190,
                  pickupLat: widget.controller.locationState.lat,
                  pickupLon: widget.controller.locationState.lon,
                  addressLabel: _assignment?['pickup_landmark']?.toString() ??
                      widget.controller.locationState.addressLabel,
                  pins: buildNearbyCorridorPins(widget.controller.locationState)
                      .where((p) => p.kind == MapFacilityKind.hospitalEr)
                      .toList(),
                  routeDestination: const LatLng(17.3850, 78.4867),
                  offlineMode: !widget.controller.isOnline,
                  isGpsLive: widget.controller.locationState.status == LocationStatus.gpsLive,
                ),
                const SizedBox(height: 10),
                TextField(
                  controller: _dispatchIdCtrl,
                  textInputAction: TextInputAction.done,
                  decoration: const InputDecoration(labelText: 'Optional Dispatch UUID Filter'),
                ),
                const SizedBox(height: 10),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: <Widget>[
                    FilledButton.icon(
                      onPressed: _loading ? null : _loadForCurrentRole,
                      icon: const ExcludeSemantics(child: Icon(Icons.directions)),
                      label: const Text('Load Active Route'),
                    ),
                    OutlinedButton.icon(
                      onPressed: _loading ? null : _testDriverCardIsolation,
                      icon: const ExcludeSemantics(child: Icon(Icons.badge_outlined)),
                      label: Text(subRole == 'DRIVER' ? 'Verify Card 403 Block' : 'Read Emergency Card'),
                    ),
                  ],
                ),
                if (_assignment != null) ...<Widget>[
                  const SizedBox(height: 10),
                  Semantics(
                    liveRegion: true,
                    container: true,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: <Widget>[
                        Text('Call Sign: ${_assignment!["call_sign"]} -> Hospital: ${_assignment!["receiving_hospital"]}'),
                        Text('Pickup: ${_assignment!["pickup_landmark"] ?? "Corridor GPS"} · Route Only: ${_assignment!["route_only"]}'),
                      ],
                    ),
                  ),
                ],
              ],
            ),
          ),
          const SizedBox(height: 12),
        ],
        if (subRole == 'RN' || subRole == 'ATTENDANT' || subRole == 'NONE')
          SectionCard(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: <Widget>[
                SectionHeading(
                  'Home Care Shifts (${subRole == "RN" ? "RN Aseptic & 30m Lock" : "Attendant ADL Only"})',
                  style: Theme.of(context).textTheme.titleMedium,
                ),
                const SizedBox(height: 8),
                TextField(
                  controller: _otpCtrl,
                  keyboardType: TextInputType.number,
                  autofillHints: const <String>[AutofillHints.oneTimeCode],
                  textInputAction: TextInputAction.done,
                  decoration: const InputDecoration(labelText: 'Start / End OTP Code'),
                ),
                const SizedBox(height: 10),
                OutlinedButton.icon(
                  onPressed: _loading ? null : _loadForCurrentRole,
                  icon: const ExcludeSemantics(child: Icon(Icons.refresh)),
                  label: const Text('Reload Assigned Shifts'),
                ),
                ..._shifts.take(4).map((s) {
                  final sid = s['id']?.toString() ?? '';
                  final shortId = sid.length >= 8 ? sid.substring(0, 8) : sid;
                  return Card(
                    margin: const EdgeInsets.only(top: 8),
                    color: colors.bgSubtle,
                    child: Padding(
                      padding: const EdgeInsets.all(10),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: <Widget>[
                          Text('Shift $shortId · ${s["care_tier"]} · Role ${s["required_worker_role"]} · ${s["status"]}',
                              style: const TextStyle(fontWeight: FontWeight.w700)),
                          const SizedBox(height: 6),
                          Wrap(
                            spacing: 8,
                            runSpacing: 6,
                            children: <Widget>[
                              Semantics(
                                hint: 'Check in with OTP for shift $shortId',
                                child: FilledButton(
                                  onPressed: _loading ? null : () => _checkInOrOutShift(sid, checkIn: true),
                                  child: const Text('Check-In OTP'),
                                ),
                              ),
                              Semantics(
                                hint: 'Check out with OTP for shift $shortId',
                                child: OutlinedButton(
                                  onPressed: _loading ? null : () => _checkInOrOutShift(sid, checkIn: false),
                                  child: const Text('Check-Out OTP'),
                                ),
                              ),
                              Semantics(
                                hint: 'Test 5-minute observation shorten rejection for shift $shortId',
                                child: OutlinedButton(
                                  onPressed: _loading
                                      ? null
                                      : () => _checkInOrOutShift(sid, checkIn: false, shortenObs: true),
                                  child: const Text('Test 5m Shorten (403)'),
                                ),
                              ),
                            ],
                          ),
                        ],
                      ),
                    ),
                  );
                }),
              ],
            ),
          ),
      ],
    );
  }
}
