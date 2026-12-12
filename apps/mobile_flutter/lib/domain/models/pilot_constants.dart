import 'dart:typed_data';
import 'package:material_ui/material_ui.dart';
import 'package:cryptography/cryptography.dart';

class PilotIds {
  PilotIds._();

  static const String tenantId = '11111111-1111-4111-8111-111111111111';
  static const String userPatient = '20000000-0000-4000-8000-000000000001';
  static const String userCaregiver = '20000000-0000-4000-8000-000000000002';
  static const String userClinician1 = '20000000-0000-4000-8000-000000000003';
  static const String userClinician2 = '20000000-0000-4000-8000-000000000004';
  static const String userHospBed = '20000000-0000-4000-8000-000000000005';
  static const String userHospFleet = '20000000-0000-4000-8000-000000000006';
  static const String userHospBlood = '20000000-0000-4000-8000-000000000007';
  static const String userHospBill = '20000000-0000-4000-8000-000000000008';
  static const String userPharmacist = '20000000-0000-4000-8000-000000000009';
  static const String userLabManager = '20000000-0000-4000-8000-000000000010';
  static const String userPathologist = '20000000-0000-4000-8000-000000000011';
  static const String userPayer = '20000000-0000-4000-8000-000000000012';
  static const String userFieldDriver = '20000000-0000-4000-8000-000000000013';
  static const String userFieldParamedic1 = '20000000-0000-4000-8000-000000000014';
  static const String userFieldParamedic2 = '20000000-0000-4000-8000-000000000015';
  static const String userFieldRn = '20000000-0000-4000-8000-000000000016';
  static const String userFieldAttendant = '20000000-0000-4000-8000-000000000017';
  static const String userGovOp1 = '20000000-0000-4000-8000-000000000018';
  static const String userGovOp2 = '20000000-0000-4000-8000-000000000019';

  static const String family1 = '30000000-0000-4000-8000-000000000001';
  static const String memberSelf = '31000000-0000-4000-8000-000000000001';
  static const String memberMother = '31000000-0000-4000-8000-000000000002';

  static const String facHospital1 = '40000000-0000-4000-8000-000000000001';
  static const String facHospital2 = '40000000-0000-4000-8000-000000000002';
  static const String facPharmacy1 = '40000000-0000-4000-8000-000000000003';
  static const String facLab1 = '40000000-0000-4000-8000-000000000004';
  static const String facLab2 = '40000000-0000-4000-8000-000000000005';
  static const String facCare1 = '40000000-0000-4000-8000-000000000006';
  static const String facBlood1 = '40000000-0000-4000-8000-000000000007';

  static const String practRole1 = '50000000-0000-4000-8000-000000000001';
  static const String practRole2 = '50000000-0000-4000-8000-000000000002';
  static const String roster1 = '51000000-0000-4000-8000-000000000001';
  static const String roster2 = '51000000-0000-4000-8000-000000000002';

  static const String pharmItemMetformin = '60000000-0000-4000-8000-000000000001';
  static const String pharmItemAtorva = '60000000-0000-4000-8000-000000000002';

  static const String bedIcu1 = '61000000-0000-4000-8000-000000000001';
  static const String bedIcu2 = '61000000-0000-4000-8000-000000000002';
  static const String bedWard1 = '61000000-0000-4000-8000-000000000003';

  static const String vehicleBls1 = '62000000-0000-4000-8000-000000000001';
  static const String vehicleAls1 = '62000000-0000-4000-8000-000000000002';
  static const String vehicleIcuPartner = '62000000-0000-4000-8000-000000000003';
  static const String crewOwned1 = '63000000-0000-4000-8000-000000000001';
  static const String crewOwned2 = '63000000-0000-4000-8000-000000000002';
  static const String crewPartner1 = '63000000-0000-4000-8000-000000000003';

  static const String sampleDoseOccurrenceId = '70000000-0000-4000-8000-000000000001';
  static const String sampleMedOrderId = '71000000-0000-4000-8000-000000000001';

  static const String devTotpSecretBase32 = 'JBSWY3DPEHPK3PXP';
}

class LocaleMeta {
  final String code;
  final String label;
  final String nativeName;

  const LocaleMeta({
    required this.code,
    required this.label,
    required this.nativeName,
  });

  Locale toLocale() => Locale(code);
}

const List<LocaleMeta> kSupportedLocales = <LocaleMeta>[
  LocaleMeta(code: 'en', label: 'English', nativeName: 'English'),
  LocaleMeta(code: 'te', label: 'Telugu', nativeName: 'తెలుగు'),
  LocaleMeta(code: 'hi', label: 'Hindi', nativeName: 'हिन्दी'),
  LocaleMeta(code: 'ta', label: 'Tamil', nativeName: 'தமிழ்'),
  LocaleMeta(code: 'mr', label: 'Marathi', nativeName: 'मराठी'),
  LocaleMeta(code: 'kn', label: 'Kannada', nativeName: 'ಕನ್ನಡ'),
  LocaleMeta(code: 'bn', label: 'Bengali', nativeName: 'বাংলা'),
  LocaleMeta(code: 'gu', label: 'Gujarati', nativeName: 'ગુજરાતી'),
  LocaleMeta(code: 'ml', label: 'Malayalam', nativeName: 'മലയാളം'),
];

class PilotAccountPreset {
  final String label;
  final String phone;
  final String role;
  final String subRole;
  final bool requiresMfa;
  final String destinationPath;

  const PilotAccountPreset({
    required this.label,
    required this.phone,
    required this.role,
    required this.subRole,
    required this.requiresMfa,
    required this.destinationPath,
  });
}

const List<PilotAccountPreset> kPilotAccountPresets = <PilotAccountPreset>[
  PilotAccountPreset(
    label: 'Patient (Self)',
    phone: '+919848000001',
    role: 'PATIENT',
    subRole: 'NONE',
    requiresMfa: false,
    destinationPath: '/health',
  ),
  PilotAccountPreset(
    label: 'Family Caregiver',
    phone: '+919848000002',
    role: 'FAMILY_CAREGIVER',
    subRole: 'NONE',
    requiresMfa: false,
    destinationPath: '/health',
  ),
  PilotAccountPreset(
    label: 'Clinician Lead #1',
    phone: '+919848000003',
    role: 'CLINICIAN',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/ops',
  ),
  PilotAccountPreset(
    label: 'Clinician Backup #2',
    phone: '+919848000004',
    role: 'CLINICIAN',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/ops',
  ),
  PilotAccountPreset(
    label: 'Hospital Bed Mgr',
    phone: '+919848000005',
    role: 'HOSPITAL_STAFF',
    subRole: 'BED_MANAGER',
    requiresMfa: true,
    destinationPath: '/hospital',
  ),
  PilotAccountPreset(
    label: 'Hospital Fleet Planner',
    phone: '+919848000006',
    role: 'HOSPITAL_STAFF',
    subRole: 'FLEET_PLANNER',
    requiresMfa: true,
    destinationPath: '/hospital',
  ),
  PilotAccountPreset(
    label: 'Hospital Blood Officer',
    phone: '+919848000007',
    role: 'HOSPITAL_STAFF',
    subRole: 'BLOOD_OFFICER',
    requiresMfa: true,
    destinationPath: '/hospital',
  ),
  PilotAccountPreset(
    label: 'Hospital Bill Reviewer',
    phone: '+919848000008',
    role: 'HOSPITAL_STAFF',
    subRole: 'BILL_REVIEWER',
    requiresMfa: true,
    destinationPath: '/hospital',
  ),
  PilotAccountPreset(
    label: 'Pharmacist (24x7)',
    phone: '+919848000009',
    role: 'PHARMACIST',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/pharmacy-ops',
  ),
  PilotAccountPreset(
    label: 'Diagnostics Manager',
    phone: '+919848000010',
    role: 'DIAGNOSTIC_STAFF',
    subRole: 'LAB_MANAGER',
    requiresMfa: true,
    destinationPath: '/diagnostics-ops',
  ),
  PilotAccountPreset(
    label: 'Signing Pathologist',
    phone: '+919848000011',
    role: 'DIAGNOSTIC_STAFF',
    subRole: 'SIGNING_PATHOLOGIST',
    requiresMfa: true,
    destinationPath: '/diagnostics-ops',
  ),
  PilotAccountPreset(
    label: 'Payer / TPA Reviewer',
    phone: '+919848000012',
    role: 'PAYER_TPA_REVIEWER',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/payer',
  ),
  PilotAccountPreset(
    label: 'Field Driver (Route Only)',
    phone: '+919848000013',
    role: 'FIELD_PARTNER',
    subRole: 'DRIVER',
    requiresMfa: false,
    destinationPath: '/field-gov',
  ),
  PilotAccountPreset(
    label: 'Field Paramedic #1',
    phone: '+919848000014',
    role: 'FIELD_PARTNER',
    subRole: 'PARAMEDIC',
    requiresMfa: false,
    destinationPath: '/field-gov',
  ),
  PilotAccountPreset(
    label: 'Field RN (Home IV)',
    phone: '+919848000016',
    role: 'FIELD_PARTNER',
    subRole: 'RN',
    requiresMfa: false,
    destinationPath: '/field-gov',
  ),
  PilotAccountPreset(
    label: 'Field Attendant (ADL)',
    phone: '+919848000017',
    role: 'FIELD_PARTNER',
    subRole: 'ATTENDANT',
    requiresMfa: false,
    destinationPath: '/field-gov',
  ),
  PilotAccountPreset(
    label: 'Governance Operator #1',
    phone: '+919848000018',
    role: 'GOVERNANCE_OPS',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/governance',
  ),
  PilotAccountPreset(
    label: 'Governance Operator #2',
    phone: '+919848000019',
    role: 'GOVERNANCE_OPS',
    subRole: 'NONE',
    requiresMfa: true,
    destinationPath: '/governance',
  ),
];

/// Computes RFC 6238 6-digit TOTP using HMAC-SHA1 for development MFA convenience.
Future<String> computeTotpCode(String base32Secret, {DateTime? now}) async {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  final cleaned = base32Secret.toUpperCase().replaceAll('=', '').trim();
  var bits = 0;
  var value = 0;
  final keyBytes = <int>[];
  for (final codeUnit in cleaned.codeUnits) {
    final idx = alphabet.indexOf(String.fromCharCode(codeUnit));
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      keyBytes.add((value >> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  final epochSec = ((now ?? DateTime.now()).toUtc().millisecondsSinceEpoch) ~/ 1000;
  final counter = epochSec ~/ 30;
  final msg = ByteData(8)..setUint64(0, counter);
  final hmac = Hmac.sha1();
  final mac = await hmac.calculateMac(
    msg.buffer.asUint8List(),
    secretKey: SecretKey(keyBytes),
  );
  final bytes = mac.bytes;
  final offset = bytes[bytes.length - 1] & 0x0f;
  final binary = ((bytes[offset] & 0x7f) << 24) |
      ((bytes[offset + 1] & 0xff) << 16) |
      ((bytes[offset + 2] & 0xff) << 8) |
      (bytes[offset + 3] & 0xff);
  final otp = binary % 1000000;
  return otp.toString().padLeft(6, '0');
}
