import 'dart:convert';
import 'dart:ui' as ui;
import 'package:flutter_map/flutter_map.dart';
import 'package:latlong2/latlong.dart';
import 'package:material_ui/material_ui.dart';
import '../../../data/services/location_service.dart';
import '../theme/aarogya_theme.dart';
import 'shared_widgets.dart';

enum MapFacilityKind { hospitalEr, pharmacy, lab, ambulance, bloodBank, homeCare }

class MapFacilityPin {
  final String id;
  final String facilityId;
  final String title;
  final String subtitle;
  final MapFacilityKind kind;
  final double lat;
  final double lon;
  final String etaText;
  final String? badge;

  const MapFacilityPin({
    required this.id,
    required this.facilityId,
    required this.title,
    required this.subtitle,
    required this.kind,
    required this.lat,
    required this.lon,
    required this.etaText,
    this.badge,
  });
}

/// Transparent 1x1 PNG used when rendering vector grid fallback or automated widget tests.
final _kBlankPngBytes = base64Decode(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
);

class _MemoryBlankTileProvider extends TileProvider {
  _MemoryBlankTileProvider();

  @override
  ImageProvider getImage(TileCoordinates coordinates, TileLayer options) {
    return MemoryImage(_kBlankPngBytes);
  }
}

class AarogyaMapView extends StatefulWidget {
  const AarogyaMapView({
    super.key,
    required this.pickupLat,
    required this.pickupLon,
    required this.addressLabel,
    this.pins = const <MapFacilityPin>[],
    this.selectedPinId,
    this.routeDestination,
    this.ambulancePoint,
    this.height = 280,
    this.offlineMode = false,
    this.mapUnavailable = false,
    this.isGpsLive = true,
    this.interactive = true,
    this.onPinSelected,
    this.onRecenter,
    this.onToggleDeskMode,
  });

  final double pickupLat;
  final double pickupLon;
  final String addressLabel;
  final List<MapFacilityPin> pins;
  final String? selectedPinId;
  final LatLng? routeDestination;
  final LatLng? ambulancePoint;
  final double height;
  final bool offlineMode;
  final bool mapUnavailable;
  final bool isGpsLive;
  final bool interactive;
  final ValueChanged<MapFacilityPin>? onPinSelected;
  final VoidCallback? onRecenter;
  final VoidCallback? onToggleDeskMode;

  @override
  State<AarogyaMapView> createState() => _AarogyaMapViewState();
}

class _AarogyaMapViewState extends State<AarogyaMapView> {
  final MapController _mapController = MapController();

  bool get _isWidgetTestEnv =>
      WidgetsBinding.instance.runtimeType.toString().contains('Test');

  (Color accent, Color softBg, IconData icon, String shortKind) _pinStyle(
    MapFacilityKind kind,
    AarogyaSemanticColors colors,
  ) {
    switch (kind) {
      case MapFacilityKind.hospitalEr:
        return (colors.blue, colors.blueSoft, Icons.local_hospital_rounded, 'ER');
      case MapFacilityKind.pharmacy:
        return (colors.successDark, colors.successSoft, Icons.local_pharmacy_rounded, 'Rx');
      case MapFacilityKind.lab:
        return (colors.purple, colors.purpleSoft, Icons.biotech_rounded, 'Lab');
      case MapFacilityKind.ambulance:
        return (colors.dangerDark, colors.dangerSoft, Icons.emergency_rounded, 'EMS');
      case MapFacilityKind.bloodBank:
        return (colors.danger, colors.dangerSoft, Icons.bloodtype_rounded, 'Blood');
      case MapFacilityKind.homeCare:
        return (colors.brandDark, colors.brandSoft, Icons.home_repair_service_rounded, 'Care');
    }
  }

  void _recenterMap() {
    try {
      _mapController.move(LatLng(widget.pickupLat, widget.pickupLon), 13.5);
    } on Object {
      // Safe no-op if map controller hasn't attached to a FlutterMap yet
    }
    widget.onRecenter?.call();
  }

  @override
  Widget build(BuildContext context) {
    final colors = AarogyaSemanticColors.of(context);

    // INV-01 & T4B-20 graceful zero-map / Desk corridor mode
    if (widget.mapUnavailable) {
      return Semantics(
        container: true,
        label: 'Zero-Map Corridor List Fallback',
        child: SectionCard(
          tintColor: colors.amberSoft,
          borderColor: colors.amberBorder,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: <Widget>[
              Wrap(
                spacing: 8,
                runSpacing: 6,
                alignment: WrapAlignment.spaceBetween,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: <Widget>[
                  StatusPill(
                    label: 'Accessible Desk Corridor Mode',
                    icon: Icons.list_alt_rounded,
                    background: Colors.white,
                    foreground: colors.amberDark,
                  ),
                  if (widget.onToggleDeskMode != null)
                    TextButton.icon(
                      key: const Key('map_toggle_desk_btn'),
                      onPressed: widget.onToggleDeskMode,
                      icon: const ExcludeSemantics(child: Icon(Icons.map_outlined, size: 18)),
                      label: const Text('Restore Map'),
                    ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                'Pickup Area: ${widget.addressLabel} · Map tiles hidden or unavailable; keyboard-accessible nearby hospital sites stay live below.',
                style: TextStyle(color: colors.amberDark, fontWeight: FontWeight.w700),
              ),
              if (widget.pins.isNotEmpty) ...<Widget>[
                const SizedBox(height: 10),
                ...widget.pins.take(4).map((pin) {
                  final (accent, softBg, icon, _) = _pinStyle(pin.kind, colors);
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 6),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(14),
                      onTap: widget.onPinSelected == null ? null : () => widget.onPinSelected!(pin),
                      child: Container(
                        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
                        decoration: BoxDecoration(
                          color: Colors.white,
                          borderRadius: BorderRadius.circular(14),
                          border: Border.all(color: colors.border),
                        ),
                        child: Row(
                          children: <Widget>[
                            ExcludeSemantics(
                              child: CircleAvatar(
                                radius: 18,
                                backgroundColor: softBg,
                                child: Icon(icon, color: accent, size: 18),
                              ),
                            ),
                            const SizedBox(width: 10),
                            Expanded(
                              child: Column(
                                crossAxisAlignment: CrossAxisAlignment.start,
                                children: <Widget>[
                                  Text(pin.title, style: const TextStyle(fontWeight: FontWeight.w800)),
                                  Text(pin.subtitle, style: Theme.of(context).textTheme.bodySmall),
                                ],
                              ),
                            ),
                            StatusPill(
                              label: pin.etaText,
                              icon: Icons.schedule,
                              background: softBg,
                              foreground: accent,
                            ),
                          ],
                        ),
                      ),
                    ),
                  );
                }),
              ],
            ],
          ),
        ),
      );
    }

    final pickup = LatLng(widget.pickupLat, widget.pickupLon);
    final useBlankTiles = widget.offlineMode || _isWidgetTestEnv;

    final markers = <Marker>[
      Marker(
        point: pickup,
        width: 44,
        height: 44,
        child: Semantics(
          label: 'Pickup pin at ${widget.addressLabel}',
          child: Tooltip(
            message: 'Pickup: ${widget.addressLabel}',
            child: Center(
              child: Container(
                width: 34,
                height: 34,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: Colors.white,
                  border: Border.all(color: colors.dangerDark, width: 2.5),
                  boxShadow: const <BoxShadow>[
                    BoxShadow(color: Color(0x33BE123C), blurRadius: 8),
                  ],
                ),
                child: LivePulseDot(color: colors.danger, size: 10),
              ),
            ),
          ),
        ),
      ),
      if (widget.ambulancePoint != null)
        Marker(
          point: widget.ambulancePoint!,
          width: 48,
          height: 48,
          child: Semantics(
            label: 'En-route ambulance unit',
            child: Tooltip(
              message: 'Dispatched Ambulance',
              child: Container(
                decoration: BoxDecoration(
                  color: colors.dangerDark,
                  shape: BoxShape.circle,
                  border: Border.all(color: Colors.white, width: 2.5),
                  boxShadow: const <BoxShadow>[
                    BoxShadow(color: Color(0x440F172A), blurRadius: 8),
                  ],
                ),
                child: const Icon(Icons.local_shipping_rounded, color: Colors.white, size: 20),
              ),
            ),
          ),
        ),
      ...widget.pins.map((pin) {
        final (accent, _, icon, shortKind) = _pinStyle(pin.kind, colors);
        final selected = pin.id == widget.selectedPinId;
        return Marker(
          point: LatLng(pin.lat, pin.lon),
          width: 52,
          height: 52,
          child: Semantics(
            button: true,
            label: '$shortKind site ${pin.title}, ${pin.etaText}',
            child: Material(
              color: Colors.transparent,
              child: InkWell(
                customBorder: const CircleBorder(),
                onTap: () => widget.onPinSelected?.call(pin),
                child: Center(
                  child: Container(
                    width: selected ? 42 : 36,
                    height: selected ? 42 : 36,
                    decoration: BoxDecoration(
                      color: selected ? accent : Colors.white,
                      shape: BoxShape.circle,
                      border: Border.all(
                        color: selected ? Colors.white : accent,
                        width: selected ? 2.5 : 2,
                      ),
                      boxShadow: const <BoxShadow>[
                        BoxShadow(color: Color(0x280F172A), blurRadius: 8, offset: Offset(0, 3)),
                      ],
                    ),
                    child: Icon(
                      icon,
                      color: selected ? Colors.white : accent,
                      size: selected ? 20 : 18,
                    ),
                  ),
                ),
              ),
            ),
          ),
        );
      }),
    ];

    final polylines = <Polyline>[
      if (widget.routeDestination != null)
        Polyline(
          points: <LatLng>[pickup, widget.routeDestination!],
          color: colors.dangerDark,
          strokeWidth: 4,
          pattern: const StrokePattern.dotted(spacingFactor: 1.8),
        ),
      if (widget.ambulancePoint != null)
        Polyline(
          points: <LatLng>[widget.ambulancePoint!, pickup],
          color: colors.blue,
          strokeWidth: 4,
        ),
    ];

    return Semantics(
      container: true,
      label: 'Interactive Hyderabad care corridor map centered near ${widget.addressLabel}',
      child: Container(
        height: widget.height,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(24),
          border: Border.all(
            color: colors.highContrastActive ? colors.borderStrong : colors.border,
            width: colors.highContrastActive ? 2 : 1.2,
          ),
          boxShadow: colors.highContrastActive ? null : AarogyaTokens.cardShadows,
        ),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(24),
          child: Stack(
            children: <Widget>[
              // Subtle local corridor grid background underneath tiles (visible offline/loading)
              Positioned.fill(
                child: CustomPaint(
                  painter: _CorridorGridPainter(
                    lineColor: colors.border,
                    accentSoft: colors.brandSoft,
                  ),
                ),
              ),
              Positioned.fill(
                child: FlutterMap(
                  mapController: _mapController,
                  options: MapOptions(
                    initialCenter: pickup,
                    initialZoom: 12.8,
                    interactionOptions: InteractionOptions(
                      flags: widget.interactive ? InteractiveFlag.all : InteractiveFlag.none,
                    ),
                  ),
                  children: <Widget>[
                    TileLayer(
                      urlTemplate: useBlankTiles
                          ? null
                          : 'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
                      fallbackUrl: useBlankTiles
                          ? null
                          : 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
                      userAgentPackageName: 'com.aarogyatwin.mobile',
                      tileProvider: useBlankTiles
                          ? _MemoryBlankTileProvider()
                          : NetworkTileProvider(),
                    ),
                    CircleLayer(
                      circles: <CircleMarker>[
                        CircleMarker(
                          point: pickup,
                          radius: 34,
                          color: colors.danger.withValues(alpha: 0.14),
                          borderStrokeWidth: 1.5,
                          borderColor: colors.danger.withValues(alpha: 0.45),
                        ),
                      ],
                    ),
                    if (polylines.isNotEmpty) PolylineLayer(polylines: polylines),
                    MarkerLayer(markers: markers),
                  ],
                ),
              ),
              // Top-left address + GPS pill
              Positioned(
                top: 10,
                left: 10,
                right: 72,
                child: Align(
                  alignment: Alignment.topLeft,
                  child: Container(
                    padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                    decoration: BoxDecoration(
                      color: Colors.white.withValues(alpha: 0.94),
                      borderRadius: BorderRadius.circular(999),
                      border: Border.all(color: colors.border),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: <Widget>[
                        ExcludeSemantics(
                          child: Icon(
                            widget.isGpsLive ? Icons.gps_fixed : Icons.location_on_outlined,
                            size: 16,
                            color: widget.isGpsLive ? colors.successDark : colors.amberDark,
                          ),
                        ),
                        const SizedBox(width: 6),
                        Flexible(
                          child: Text(
                            widget.addressLabel,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                            style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 12.5),
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ),
              // Floating map controls (top-right, >=48dp touch targets)
              Positioned(
                top: 8,
                right: 8,
                child: Column(
                  children: <Widget>[
                    Material(
                      color: Colors.white,
                      shape: CircleBorder(side: BorderSide(color: colors.border)),
                      elevation: 2,
                      child: IconButton(
                        key: const Key('map_recenter_btn'),
                        tooltip: 'Recenter map on pickup point',
                        onPressed: _recenterMap,
                        icon: Icon(Icons.my_location_rounded, color: colors.brandDark),
                      ),
                    ),
                    if (widget.onToggleDeskMode != null) ...<Widget>[
                      const SizedBox(height: 8),
                      Material(
                        color: Colors.white,
                        shape: CircleBorder(side: BorderSide(color: colors.border)),
                        elevation: 2,
                        child: IconButton(
                          key: const Key('map_toggle_desk_btn'),
                          tooltip: 'Switch to Zero-Map Corridor List',
                          onPressed: widget.onToggleDeskMode,
                          icon: Icon(Icons.list_alt_rounded, color: colors.amberDark),
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              // Bottom-right OpenStreetMap attribution chip
              Positioned(
                bottom: 8,
                right: 8,
                child: Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.88),
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Text(
                    widget.offlineMode ? 'Offline Corridor Grid' : '© OpenStreetMap · CARTO',
                    style: Theme.of(context).textTheme.bodySmall?.copyWith(fontSize: 10.5),
                  ),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _CorridorGridPainter extends CustomPainter {
  const _CorridorGridPainter({
    required this.lineColor,
    required this.accentSoft,
  });

  final Color lineColor;
  final Color accentSoft;

  @override
  void paint(Canvas canvas, Size size) {
    final bgPaint = Paint()..color = const Color(0xFFF3F8F8);
    canvas.drawRect(Offset.zero & size, bgPaint);

    final gridPaint = Paint()
      ..color = lineColor.withValues(alpha: 0.75)
      ..strokeWidth = 1;
    for (double x = 0; x < size.width; x += 36) {
      canvas.drawLine(Offset(x, 0), Offset(x, size.height), gridPaint);
    }
    for (double y = 0; y < size.height; y += 36) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), gridPaint);
    }

    final arterialPaint = Paint()
      ..color = accentSoft.withValues(alpha: 0.9)
      ..strokeWidth = 6
      ..strokeCap = ui.StrokeCap.round;
    canvas.drawLine(
      Offset(0, size.height * 0.62),
      Offset(size.width, size.height * 0.34),
      arterialPaint,
    );
    canvas.drawLine(
      Offset(size.width * 0.28, 0),
      Offset(size.width * 0.56, size.height),
      arterialPaint,
    );
  }

  @override
  bool shouldRepaint(covariant _CorridorGridPainter oldDelegate) =>
      oldDelegate.lineColor != lineColor || oldDelegate.accentSoft != accentSoft;
}

List<MapFacilityPin> buildNearbyCorridorPins(LocationState location) {
  return kCorridorFacilitySites.map((site) {
    final meters = LocationService.distanceMetersBetween(
      location.lat,
      location.lon,
      site.lat,
      site.lon,
    );
    final etaMin = LocationService.estimatedMinutesFromMeters(meters);
    final kind = switch (site.type) {
      'HOSPITAL' => MapFacilityKind.hospitalEr,
      'PHARMACY' => MapFacilityKind.pharmacy,
      'LAB' => MapFacilityKind.lab,
      'BLOOD_BANK' => MapFacilityKind.bloodBank,
      'CARE_CENTER' => MapFacilityKind.homeCare,
      _ => MapFacilityKind.hospitalEr,
    };
    final kmText = (meters / 1000).toStringAsFixed(1);
    return MapFacilityPin(
      id: site.facilityId,
      facilityId: site.facilityId,
      title: site.name,
      subtitle: '${site.badge} · $kmText km away',
      kind: kind,
      lat: site.lat,
      lon: site.lon,
      etaText: '$etaMin min',
      badge: site.badge,
    );
  }).toList();
}
