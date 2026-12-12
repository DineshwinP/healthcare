import 'dart:convert';

Map<String, dynamic> asJsonMap(Object? raw) {
  if (raw is Map<String, dynamic>) return raw;
  if (raw is Map) {
    return raw.map((key, value) => MapEntry(key.toString(), value));
  }
  return <String, dynamic>{};
}

List<Map<String, dynamic>> asJsonMapList(Object? raw) {
  if (raw is List) {
    return raw.map((e) => asJsonMap(e)).toList();
  }
  return <Map<String, dynamic>>[];
}

List<String> asStringList(Object? raw) {
  if (raw is List) {
    return raw.map((e) => e.toString()).toList();
  }
  return <String>[];
}

int asInt(Object? raw, {int fallback = 0}) {
  if (raw is int) return raw;
  if (raw is num) return raw.toInt();
  return int.tryParse(raw?.toString() ?? '') ?? fallback;
}

double? asDoubleNullable(Object? raw) {
  if (raw == null) return null;
  if (raw is num) return raw.toDouble();
  return double.tryParse(raw.toString());
}

String formatPaiseInr(Object? minorRaw) {
  final minor = BigInt.tryParse(minorRaw?.toString() ?? '0') ?? BigInt.zero;
  final neg = minor < BigInt.zero;
  final abs = neg ? -minor : minor;
  final rupees = abs ~/ BigInt.from(100);
  final paise = (abs % BigInt.from(100)).toString().padLeft(2, '0');
  return '${neg ? '-' : ''}₹$rupees.$paise';
}

class AuthSession {
  final String accessToken;
  final String userId;
  final String role;
  final String subRole;
  final String? orgId;
  final bool mfaVerified;

  const AuthSession({
    required this.accessToken,
    required this.userId,
    required this.role,
    required this.subRole,
    required this.orgId,
    required this.mfaVerified,
  });

  factory AuthSession.fromJson(Map<String, dynamic> json) {
    return AuthSession(
      accessToken: json['accessToken']?.toString() ?? json['access_token']?.toString() ?? '',
      userId: json['userId']?.toString() ?? json['user_id']?.toString() ?? '',
      role: json['role']?.toString() ?? 'PATIENT',
      subRole: json['subRole']?.toString() ?? json['sub_role']?.toString() ?? 'NONE',
      orgId: json['orgId']?.toString() ?? json['org_id']?.toString(),
      mfaVerified: json['mfaVerified'] == true || json['mfa_verified'] == true,
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'accessToken': accessToken,
        'userId': userId,
        'role': role,
        'subRole': subRole,
        'orgId': orgId,
        'mfaVerified': mfaVerified,
      };
}

class FamilyMember {
  final String id;
  final String familyId;
  final String fullName;
  final String dob;
  final String relationship;
  final String careTimezone;
  final bool isMinor;
  final bool trackingDisabled;

  const FamilyMember({
    required this.id,
    required this.familyId,
    required this.fullName,
    required this.dob,
    required this.relationship,
    required this.careTimezone,
    required this.isMinor,
    required this.trackingDisabled,
  });

  factory FamilyMember.fromJson(Map<String, dynamic> json) {
    return FamilyMember(
      id: json['id']?.toString() ?? '',
      familyId: json['family_id']?.toString() ?? '',
      fullName: json['full_name']?.toString() ?? '',
      dob: json['dob']?.toString() ?? '',
      relationship: json['relationship']?.toString() ?? 'SELF',
      careTimezone: json['care_timezone']?.toString() ?? 'Asia/Kolkata',
      isMinor: json['is_minor'] == true,
      trackingDisabled: json['tracking_disabled'] == true,
    );
  }
}

class ClinicalFact {
  final String id;
  final String factType;
  final String evidenceKind;
  final String? documentId;
  final int? pageNum;
  final Map<String, dynamic>? bboxNormalized;
  final String? signedResourceId;
  final int? signedResourceVersion;
  final String? accessionFieldPath;
  final String verbatimText;
  final String? normalizedCode;
  final String? normalizedValue;
  final String? ucumUnit;
  final String? confidence;
  final String? nullReason;
  final String reviewStatus;
  final String? supersedesFactId;
  final String createdAt;

  const ClinicalFact({
    required this.id,
    required this.factType,
    required this.evidenceKind,
    required this.documentId,
    required this.pageNum,
    required this.bboxNormalized,
    required this.signedResourceId,
    required this.signedResourceVersion,
    required this.accessionFieldPath,
    required this.verbatimText,
    required this.normalizedCode,
    required this.normalizedValue,
    required this.ucumUnit,
    required this.confidence,
    required this.nullReason,
    required this.reviewStatus,
    required this.supersedesFactId,
    required this.createdAt,
  });

  factory ClinicalFact.fromJson(Map<String, dynamic> json) {
    return ClinicalFact(
      id: json['id']?.toString() ?? '',
      factType: json['fact_type']?.toString() ?? 'MEDICATION',
      evidenceKind: json['evidence_kind']?.toString() ?? 'DOCUMENT_BOX',
      documentId: json['document_id']?.toString(),
      pageNum: json['page_num'] is num ? (json['page_num'] as num).toInt() : null,
      bboxNormalized: json['bbox_normalized'] is Map ? asJsonMap(json['bbox_normalized']) : null,
      signedResourceId: json['signed_resource_id']?.toString(),
      signedResourceVersion:
          json['signed_resource_version'] is num ? (json['signed_resource_version'] as num).toInt() : null,
      accessionFieldPath: json['accession_field_path']?.toString(),
      verbatimText: json['verbatim_text']?.toString() ?? '',
      normalizedCode: json['normalized_code']?.toString(),
      normalizedValue: json['normalized_value']?.toString(),
      ucumUnit: json['ucum_unit']?.toString(),
      confidence: json['confidence']?.toString(),
      nullReason: json['null_reason']?.toString(),
      reviewStatus: json['review_status']?.toString() ?? 'AMBER_REVIEW',
      supersedesFactId: json['supersedes_fact_id']?.toString(),
      createdAt: json['created_at']?.toString() ?? '',
    );
  }
}

class EvidenceDetail {
  final String factId;
  final String evidenceKind;
  final String? documentId;
  final int? pageNum;
  final Map<String, dynamic>? bboxNormalized;
  final String? signedResourceId;
  final int? signedResourceVersion;
  final String? accessionFieldPath;
  final String verbatimText;
  final String? normalizedCode;
  final String? normalizedValue;
  final String? ucumUnit;
  final String reviewStatus;
  final Map<String, dynamic>? signature;
  final List<Map<String, dynamic>> priorVersions;

  const EvidenceDetail({
    required this.factId,
    required this.evidenceKind,
    required this.documentId,
    required this.pageNum,
    required this.bboxNormalized,
    required this.signedResourceId,
    required this.signedResourceVersion,
    required this.accessionFieldPath,
    required this.verbatimText,
    required this.normalizedCode,
    required this.normalizedValue,
    required this.ucumUnit,
    required this.reviewStatus,
    required this.signature,
    required this.priorVersions,
  });

  factory EvidenceDetail.fromJson(Map<String, dynamic> json) {
    return EvidenceDetail(
      factId: json['fact_id']?.toString() ?? '',
      evidenceKind: json['evidence_kind']?.toString() ?? 'DOCUMENT_BOX',
      documentId: json['document_id']?.toString(),
      pageNum: json['page_num'] is num ? (json['page_num'] as num).toInt() : null,
      bboxNormalized: json['bbox_normalized'] is Map ? asJsonMap(json['bbox_normalized']) : null,
      signedResourceId: json['signed_resource_id']?.toString(),
      signedResourceVersion:
          json['signed_resource_version'] is num ? (json['signed_resource_version'] as num).toInt() : null,
      accessionFieldPath: json['accession_field_path']?.toString(),
      verbatimText: json['verbatim_text']?.toString() ?? '',
      normalizedCode: json['normalized_code']?.toString(),
      normalizedValue: json['normalized_value']?.toString(),
      ucumUnit: json['ucum_unit']?.toString(),
      reviewStatus: json['review_status']?.toString() ?? '',
      signature: json['signature'] is Map ? asJsonMap(json['signature']) : null,
      priorVersions: asJsonMapList(json['prior_versions']),
    );
  }
}

class DoseOccurrence {
  final String id;
  final String medicationOrderId;
  final String scheduledAt;
  final String effectiveGraceAt;
  final String status;
  final int snoozeCount;
  final int snoozeTotalMin;
  final String? takenAt;
  final String? escalatedAt;
  final String brandName;
  final String nfiSaltCode;
  final String strength;
  final String mealTiming;
  final String doseValue;
  final String doseUnit;

  const DoseOccurrence({
    required this.id,
    required this.medicationOrderId,
    required this.scheduledAt,
    required this.effectiveGraceAt,
    required this.status,
    required this.snoozeCount,
    required this.snoozeTotalMin,
    required this.takenAt,
    required this.escalatedAt,
    required this.brandName,
    required this.nfiSaltCode,
    required this.strength,
    required this.mealTiming,
    required this.doseValue,
    required this.doseUnit,
  });

  factory DoseOccurrence.fromJson(Map<String, dynamic> json) {
    return DoseOccurrence(
      id: json['id']?.toString() ?? '',
      medicationOrderId: json['medication_order_id']?.toString() ?? '',
      scheduledAt: json['scheduled_at']?.toString() ?? '',
      effectiveGraceAt: json['effective_grace_at']?.toString() ?? '',
      status: json['status']?.toString() ?? 'DUE',
      snoozeCount: asInt(json['snooze_count']),
      snoozeTotalMin: asInt(json['snooze_total_min']),
      takenAt: json['taken_at']?.toString(),
      escalatedAt: json['escalated_at']?.toString(),
      brandName: json['brand_name']?.toString() ?? 'Medication',
      nfiSaltCode: json['nfi_salt_code']?.toString() ?? '',
      strength: json['strength']?.toString() ?? '',
      mealTiming: json['meal_timing']?.toString() ?? 'AFTER_MEAL',
      doseValue: json['dose_value']?.toString() ?? '1',
      doseUnit: json['dose_unit']?.toString() ?? 'tab',
    );
  }

  Map<String, dynamic> toJson() => <String, dynamic>{
        'id': id,
        'medication_order_id': medicationOrderId,
        'scheduled_at': scheduledAt,
        'effective_grace_at': effectiveGraceAt,
        'status': status,
        'snooze_count': snoozeCount,
        'snooze_total_min': snoozeTotalMin,
        'taken_at': takenAt,
        'escalated_at': escalatedAt,
        'brand_name': brandName,
        'nfi_salt_code': nfiSaltCode,
        'strength': strength,
        'meal_timing': mealTiming,
        'dose_value': doseValue,
        'dose_unit': doseUnit,
      };
}

class OfflineDoseAction {
  final String clientActionId;
  final String occurrenceId;
  final String memberId;
  final String takenAt;

  const OfflineDoseAction({
    required this.clientActionId,
    required this.occurrenceId,
    required this.memberId,
    required this.takenAt,
  });

  factory OfflineDoseAction.fromJson(Map<String, dynamic> json) => OfflineDoseAction(
        clientActionId: json['clientActionId']?.toString() ?? '',
        occurrenceId: json['occurrenceId']?.toString() ?? '',
        memberId: json['memberId']?.toString() ?? '',
        takenAt: json['takenAt']?.toString() ?? '',
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
        'clientActionId': clientActionId,
        'occurrenceId': occurrenceId,
        'memberId': memberId,
        'takenAt': takenAt,
      };
}

class EmergencyCardData {
  final String? bloodGroup;
  final List<String> severeAllergies;
  final List<String> highAlertMeds;
  final List<String> implants;
  final List<Map<String, dynamic>> iceContacts;
  final String lastVerifiedAt;

  const EmergencyCardData({
    required this.bloodGroup,
    required this.severeAllergies,
    required this.highAlertMeds,
    required this.implants,
    required this.iceContacts,
    required this.lastVerifiedAt,
  });

  factory EmergencyCardData.fromJson(Map<String, dynamic> json) => EmergencyCardData(
        bloodGroup: json['blood_group']?.toString(),
        severeAllergies: asStringList(json['severe_allergies']),
        highAlertMeds: asStringList(json['high_alert_meds']),
        implants: asStringList(json['implants']),
        iceContacts: asJsonMapList(json['ice_contacts']),
        lastVerifiedAt: json['last_verified_at']?.toString() ?? '',
      );

  Map<String, dynamic> toJson() => <String, dynamic>{
        'blood_group': bloodGroup,
        'severe_allergies': severeAllergies,
        'high_alert_meds': highAlertMeds,
        'implants': implants,
        'ice_contacts': iceContacts,
        'last_verified_at': lastVerifiedAt,
      };
}

class PharmacyStockItem {
  final String inventoryItemId;
  final String facilityId;
  final String sku;
  final String batchNo;
  final String brandName;
  final String nfiSaltCode;
  final String strength;
  final String form;
  final int unitsPerPack;
  final bool looseSaleAllowed;
  final int availableUnits;
  final bool isSellable;
  final bool isStaleFeed;
  final String mrpMinor;
  final String salePriceMinor;
  final String? janAushadhiPriceMinor;

  const PharmacyStockItem({
    required this.inventoryItemId,
    required this.facilityId,
    required this.sku,
    required this.batchNo,
    required this.brandName,
    required this.nfiSaltCode,
    required this.strength,
    required this.form,
    required this.unitsPerPack,
    required this.looseSaleAllowed,
    required this.availableUnits,
    required this.isSellable,
    required this.isStaleFeed,
    required this.mrpMinor,
    required this.salePriceMinor,
    required this.janAushadhiPriceMinor,
  });

  factory PharmacyStockItem.fromJson(Map<String, dynamic> json) => PharmacyStockItem(
        inventoryItemId: json['inventory_item_id']?.toString() ?? json['id']?.toString() ?? '',
        facilityId: json['facility_id']?.toString() ?? '',
        sku: json['sku']?.toString() ?? '',
        batchNo: json['batch_no']?.toString() ?? '',
        brandName: json['brand_name']?.toString() ?? '',
        nfiSaltCode: json['nfi_salt_code']?.toString() ?? '',
        strength: json['strength']?.toString() ?? '',
        form: json['form']?.toString() ?? 'TABLET',
        unitsPerPack: asInt(json['units_per_pack'], fallback: 10),
        looseSaleAllowed: json['loose_sale_allowed'] == true,
        availableUnits: asInt(json['available_units']),
        isSellable: json['is_sellable'] != false,
        isStaleFeed: json['is_stale_feed'] == true,
        mrpMinor: json['mrp_minor']?.toString() ?? '0',
        salePriceMinor: json['sale_price_minor']?.toString() ?? '0',
        janAushadhiPriceMinor: json['jan_aushadhi_price_minor']?.toString(),
      );
}

String encodeBase64Utf8(String value) => base64Encode(utf8.encode(value));
