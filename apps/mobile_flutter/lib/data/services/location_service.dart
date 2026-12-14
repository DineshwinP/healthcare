import 'dart:async';
import 'package:geocoding/geocoding.dart';
import 'package:geolocator/geolocator.dart';
import 'package:latlong2/latlong.dart';
import '../../domain/models/pilot_constants.dart';

enum LocationStatus { gpsLive, permissionDenied, manualLandmark }

class LocationState {
  final double lat;
  final double lon;
  final double accuracyM;
  final String addressLabel;
  final LocationStatus status;

  const LocationState({
    required this.lat,
    required this.lon,
    required this.accuracyM,
    required this.addressLabel,
    required this.status,
  });

  static const LocationState defaultFallback = LocationState(
    lat: 17.4156,
    lon: 78.4483,
    accuracyM: 25,
    addressLabel: 'Banjara Hills, Hyderabad',
    status: LocationStatus.manualLandmark,
  );

  LocationState copyWith({
    double? lat,
    double? lon,
    double? accuracyM,
    String? addressLabel,
    LocationStatus? status,
  }) {
    return LocationState(
      lat: lat ?? this.lat,
      lon: lon ?? this.lon,
      accuracyM: accuracyM ?? this.accuracyM,
      addressLabel: addressLabel ?? this.addressLabel,
      status: status ?? this.status,
    );
  }
}

class LandmarkPreset {
  final String id;
  final String label;
  final String area;
  final double lat;
  final double lon;

  const LandmarkPreset({
    required this.id,
    required this.label,
    required this.area,
    required this.lat,
    required this.lon,
  });
}

const List<LandmarkPreset> kHyderabadLandmarks = <LandmarkPreset>[
  LandmarkPreset(
    id: 'banjara',
    label: 'Banjara Hills Road No. 1',
    area: 'Banjara Hills, Hyderabad',
    lat: 17.4156,
    lon: 78.4483,
  ),
  LandmarkPreset(
    id: 'panjagutta',
    label: 'Panjagutta Circle Metro',
    area: 'Panjagutta, Hyderabad',
    lat: 17.4256,
    lon: 78.4508,
  ),
  LandmarkPreset(
    id: 'jubilee',
    label: 'Jubilee Hills Checkpost',
    area: 'Jubilee Hills, Hyderabad',
    lat: 17.4285,
    lon: 78.4126,
  ),
  LandmarkPreset(
    id: 'nampally',
    label: 'Abids · Nampally Corridor',
    area: 'Abids, Hyderabad',
    lat: 17.3892,
    lon: 78.4766,
  ),
];

class CorridorFacilitySite {
  final String facilityId;
  final String type; // HOSPITAL | PHARMACY | LAB | CARE_CENTER | BLOOD_BANK
  final String name;
  final String badge;
  final double lat;
  final double lon;

  const CorridorFacilitySite({
    required this.facilityId,
    required this.type,
    required this.name,
    required this.badge,
    required this.lat,
    required this.lon,
  });
}

const List<CorridorFacilitySite> kCorridorFacilitySites = <CorridorFacilitySite>[
  CorridorFacilitySite(
    facilityId: PilotIds.facHospital2,
    type: 'HOSPITAL',
    name: 'Deccan Metro Care Hospital',
    badge: 'Trauma · NICU · 24x7 OT',
    lat: 17.4239,
    lon: 78.4512,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facHospital1,
    type: 'HOSPITAL',
    name: 'Aarogya Apex Trauma & Heart Institute',
    badge: 'Cath Lab · Stroke Unit',
    lat: 17.3850,
    lon: 78.4867,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facPharmacy1,
    type: 'PHARMACY',
    name: 'Banjara 24x7 MedPlus Pilot Pharmacy',
    badge: '24x7 ICU Cold-Chain',
    lat: 17.4156,
    lon: 78.4483,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facLab1,
    type: 'LAB',
    name: 'Nizamabad-Hyd NABL Reference Diagnostics',
    badge: 'NABL · Home Pickup',
    lat: 17.4062,
    lon: 78.4744,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facLab2,
    type: 'LAB',
    name: 'Jubilee Molecular & PET-CT Centre',
    badge: 'PET-CT · NABL Scope',
    lat: 17.4319,
    lon: 78.4071,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facCare1,
    type: 'CARE_CENTER',
    name: 'Sahaya Home Nursing & Eldercare',
    badge: 'Verified RN · ADL Care',
    lat: 17.4000,
    lon: 78.4600,
  ),
  CorridorFacilitySite(
    facilityId: PilotIds.facBlood1,
    type: 'BLOOD_BANK',
    name: 'RedCross Pilot Component Blood Centre',
    badge: 'SDP Apheresis · PRBC',
    lat: 17.3920,
    lon: 78.4910,
  ),
];

class LocationService {
  LocationService({this.detectorOverride});

  final Future<LocationState> Function()? detectorOverride;
  static const Distance _distance = Distance();

  static int distanceMetersBetween(double lat1, double lon1, double lat2, double lon2) {
    return _distance
        .as(LengthUnit.Meter, LatLng(lat1, lon1), LatLng(lat2, lon2))
        .round();
  }

  static int estimatedMinutesFromMeters(int meters) {
    final mins = (meters / 450).ceil(); // ~27 km/h city traffic estimate
    return mins < 2 ? 2 : mins;
  }

  Future<LocationState> detectCurrentLocation() async {
    if (detectorOverride != null) {
      return detectorOverride!();
    }
    try {
      final enabled = await Geolocator.isLocationServiceEnabled()
          .timeout(const Duration(seconds: 3));
      if (!enabled) {
        return LocationState.defaultFallback.copyWith(
          addressLabel: 'Hyderabad Corridor (GPS Off · Landmark)',
          status: LocationStatus.permissionDenied,
        );
      }

      var permission = await Geolocator.checkPermission()
          .timeout(const Duration(seconds: 3));
      if (permission == LocationPermission.denied) {
        permission = await Geolocator.requestPermission()
            .timeout(const Duration(seconds: 4));
      }
      if (permission == LocationPermission.denied ||
          permission == LocationPermission.deniedForever) {
        return LocationState.defaultFallback.copyWith(
          addressLabel: 'Hyderabad Corridor (Desk Landmark)',
          status: LocationStatus.permissionDenied,
        );
      }

      final pos = await Geolocator.getCurrentPosition(
        locationSettings: const LocationSettings(
          accuracy: LocationAccuracy.medium,
          timeLimit: Duration(seconds: 5),
        ),
      );
      final label = await reverseGeocode(pos.latitude, pos.longitude);
      return LocationState(
        lat: pos.latitude,
        lon: pos.longitude,
        accuracyM: pos.accuracy > 0 ? pos.accuracy : 18,
        addressLabel: label,
        status: LocationStatus.gpsLive,
      );
    } on Object {
      // Headless VM / denied permission / Web HTTP fallback — zero coordinates logged (INV-09)
      return LocationState.defaultFallback;
    }
  }

  Future<String> reverseGeocode(double lat, double lon) async {
    try {
      if (GeocodingPlatformFactory.instance != null) {
        final geocoding = Geocoding();
        final marks = await geocoding
            .placemarkFromCoordinates(lat, lon)
            .timeout(const Duration(seconds: 3));
        if (marks.isNotEmpty) {
          final m = marks.first;
          final parts = <String>[
            if ((m.subLocality ?? '').trim().isNotEmpty) m.subLocality!.trim(),
            if ((m.locality ?? '').trim().isNotEmpty) m.locality!.trim(),
          ];
          if (parts.isNotEmpty) return parts.join(', ');
        }
      }
    } on Object {
      // Fallback safely when geocoding plugin is unimplemented (Web/macOS headless)
    }
    return 'Hyderabad Corridor (GPS Verified)';
  }
}
