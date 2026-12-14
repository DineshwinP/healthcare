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
  final Map<String, dynamic> metadata;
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
    required this.metadata,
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
      metadata: json['metadata_jsonb'] is Map ? asJsonMap(json['metadata_jsonb']) : const <String, dynamic>{},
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

class ClinicalDocumentRecord {
  final String id;
  final String title;
  final String? documentDate;
  final String sourceKind;
  final String mimeType;
  final bool shareWithBrief;
  final String? modelVersion;
  final String? inferenceBackend;
  final String contentSha256;
  final String createdAt;

  const ClinicalDocumentRecord({
    required this.id,
    required this.title,
    required this.documentDate,
    required this.sourceKind,
    required this.mimeType,
    required this.shareWithBrief,
    required this.modelVersion,
    required this.inferenceBackend,
    required this.contentSha256,
    required this.createdAt,
  });

  factory ClinicalDocumentRecord.fromJson(Map<String, dynamic> json) => ClinicalDocumentRecord(
        id: json['id']?.toString() ?? json['document_id']?.toString() ?? '',
        title: json['title']?.toString() ?? 'Clinical Record',
        documentDate: json['document_date']?.toString(),
        sourceKind: json['source_kind']?.toString() ?? 'UPLOAD_PHOTO',
        mimeType: json['mime_type']?.toString() ?? 'text/plain',
        shareWithBrief: json['share_with_brief'] != false,
        modelVersion: json['model_version']?.toString(),
        inferenceBackend: json['inference_backend']?.toString(),
        contentSha256: json['content_sha256']?.toString() ?? '',
        createdAt: json['created_at']?.toString() ?? '',
      );
}

class NfiSaltEntry {
  final String saltCode;
  final String genericName;
  final String therapeuticClass;

  const NfiSaltEntry({
    required this.saltCode,
    required this.genericName,
    required this.therapeuticClass,
  });

  factory NfiSaltEntry.fromJson(Map<String, dynamic> json) => NfiSaltEntry(
        saltCode: json['salt_code']?.toString() ?? '',
        genericName: json['generic_name']?.toString() ?? '',
        therapeuticClass: json['therapeutic_class']?.toString() ?? '',
      );
}

class BiomarkerPoint {
  final String label;
  final double value;
  final String recordedAt;
  final String? docId;

  const BiomarkerPoint({
    required this.label,
    required this.value,
    required this.recordedAt,
    required this.docId,
  });

  factory BiomarkerPoint.fromJson(Map<String, dynamic> json) => BiomarkerPoint(
        label: json['label']?.toString() ?? '',
        value: (json['value'] is num)
            ? (json['value'] as num).toDouble()
            : double.tryParse(json['value']?.toString() ?? '0') ?? 0,
        recordedAt: json['recordedAt']?.toString() ?? '',
        docId: json['docId']?.toString(),
      );
}

class BiomarkerDeltaModel {
  final String code;
  final String label;
  final String unit;
  final String latestValue;
  final String? previousValue;
  final String deltaLabel;
  final double? thresholdValue;
  final String? thresholdLabel;
  final bool isDrifting;
  final List<BiomarkerPoint> series;
  final String? docId;

  const BiomarkerDeltaModel({
    required this.code,
    required this.label,
    required this.unit,
    required this.latestValue,
    required this.previousValue,
    required this.deltaLabel,
    required this.thresholdValue,
    required this.thresholdLabel,
    required this.isDrifting,
    required this.series,
    required this.docId,
  });

  factory BiomarkerDeltaModel.fromJson(Map<String, dynamic> json) => BiomarkerDeltaModel(
        code: json['code']?.toString() ?? '',
        label: json['label']?.toString() ?? '',
        unit: json['unit']?.toString() ?? '',
        latestValue: json['latestValue']?.toString() ?? '',
        previousValue: json['previousValue']?.toString(),
        deltaLabel: json['deltaLabel']?.toString() ?? '',
        thresholdValue: (json['thresholdValue'] is num) ? (json['thresholdValue'] as num).toDouble() : null,
        thresholdLabel: json['thresholdLabel']?.toString(),
        isDrifting: json['isDrifting'] == true,
        series: asJsonMapList(json['series']).map(BiomarkerPoint.fromJson).toList(),
        docId: json['docId']?.toString(),
      );
}

class DuplicateSaltAlertModel {
  final String nfiSaltCode;
  final String genericName;
  final List<Map<String, dynamic>> items;

  const DuplicateSaltAlertModel({
    required this.nfiSaltCode,
    required this.genericName,
    required this.items,
  });

  factory DuplicateSaltAlertModel.fromJson(Map<String, dynamic> json) => DuplicateSaltAlertModel(
        nfiSaltCode: json['nfiSaltCode']?.toString() ?? '',
        genericName: json['genericName']?.toString() ?? '',
        items: asJsonMapList(json['items']),
      );
}

class CaregiverReviewFlag {
  final String flagId;
  final String flagKind;
  final String? nfiSaltCode;
  final String summary;
  final String status;
  final String createdAt;

  const CaregiverReviewFlag({
    required this.flagId,
    required this.flagKind,
    required this.nfiSaltCode,
    required this.summary,
    required this.status,
    required this.createdAt,
  });

  factory CaregiverReviewFlag.fromJson(Map<String, dynamic> json) => CaregiverReviewFlag(
        flagId: json['flagId']?.toString() ?? json['id']?.toString() ?? '',
        flagKind: json['flagKind']?.toString() ?? json['flag_kind']?.toString() ?? 'DUPLICATE_SALT',
        nfiSaltCode: json['nfiSaltCode']?.toString() ?? json['nfi_salt_code']?.toString(),
        summary: json['summary']?.toString() ?? '',
        status: json['status']?.toString() ?? 'OPEN',
        createdAt: json['createdAt']?.toString() ?? json['created_at']?.toString() ?? '',
      );
}

class DoctorBriefData {
  final String memberName;
  final String? bloodGroup;
  final List<String> allergies;
  final String? grantId;
  final String specialty;
  final String modelVersion;
  final String inferenceBackend;
  final String synthesisSummary;
  final List<String> criticalWarnings;
  final List<Map<String, dynamic>> prioritizedMedications;
  final List<String> clinicalQuestions;
  final List<BiomarkerDeltaModel> biomarkerDeltas;
  final List<DuplicateSaltAlertModel> duplicateSaltAlerts;
  final List<CaregiverReviewFlag> caregiverFlags;
  final List<ClinicalDocumentRecord> sharedDocuments;
  final List<Map<String, dynamic>> verifiedFacts;

  const DoctorBriefData({
    required this.memberName,
    required this.bloodGroup,
    required this.allergies,
    required this.grantId,
    required this.specialty,
    required this.modelVersion,
    required this.inferenceBackend,
    required this.synthesisSummary,
    required this.criticalWarnings,
    required this.prioritizedMedications,
    required this.clinicalQuestions,
    required this.biomarkerDeltas,
    required this.duplicateSaltAlerts,
    required this.caregiverFlags,
    required this.sharedDocuments,
    required this.verifiedFacts,
  });

  factory DoctorBriefData.fromJson(Map<String, dynamic> json) {
    final mem = json['member'] is Map ? asJsonMap(json['member']) : <String, dynamic>{};
    final brief = json['brief'] is Map ? asJsonMap(json['brief']) : <String, dynamic>{};
    return DoctorBriefData(
      memberName: mem['fullName']?.toString() ?? 'Patient',
      bloodGroup: mem['bloodGroup']?.toString(),
      allergies: asStringList(mem['allergies']),
      grantId: json['grant_id']?.toString(),
      specialty: json['specialty']?.toString() ?? 'all',
      modelVersion: brief['modelVersion']?.toString() ?? 'medgemma-2',
      inferenceBackend: brief['inferenceBackend']?.toString() ?? 'deterministic',
      synthesisSummary: brief['synthesisSummary']?.toString() ?? '',
      criticalWarnings: asStringList(brief['criticalWarnings']),
      prioritizedMedications: asJsonMapList(brief['prioritizedMedications']),
      clinicalQuestions: asStringList(brief['clinicalQuestions']),
      biomarkerDeltas: asJsonMapList(json['biomarker_deltas']).map(BiomarkerDeltaModel.fromJson).toList(),
      duplicateSaltAlerts: asJsonMapList(json['duplicate_salt_alerts']).map(DuplicateSaltAlertModel.fromJson).toList(),
      caregiverFlags: asJsonMapList(json['caregiver_flags']).map(CaregiverReviewFlag.fromJson).toList(),
      sharedDocuments: asJsonMapList(json['shared_documents']).map(ClinicalDocumentRecord.fromJson).toList(),
      verifiedFacts: asJsonMapList(json['verified_facts']),
    );
  }
}

class PatientBriefData {
  final String memberName;
  final String locale;
  final String modelVersion;
  final String inferenceBackend;
  final String plainSummary;
  final List<Map<String, dynamic>> medicationInstructions;
  final List<String> driftPrompts;
  final String? caregiverNotice;
  final int pillTaken;
  final int pillTotal;
  final int amberCount;
  final List<BiomarkerDeltaModel> biomarkerDeltas;
  final List<DuplicateSaltAlertModel> duplicateSaltAlerts;
  final List<Map<String, dynamic>> refillSummaries;

  const PatientBriefData({
    required this.memberName,
    required this.locale,
    required this.modelVersion,
    required this.inferenceBackend,
    required this.plainSummary,
    required this.medicationInstructions,
    required this.driftPrompts,
    required this.caregiverNotice,
    required this.pillTaken,
    required this.pillTotal,
    required this.amberCount,
    required this.biomarkerDeltas,
    required this.duplicateSaltAlerts,
    required this.refillSummaries,
  });

  factory PatientBriefData.fromJson(Map<String, dynamic> json) {
    final mem = json['member'] is Map ? asJsonMap(json['member']) : <String, dynamic>{};
    final brief = json['brief'] is Map ? asJsonMap(json['brief']) : <String, dynamic>{};
    final pt = json['pillbox_today'] is Map ? asJsonMap(json['pillbox_today']) : <String, dynamic>{};
    return PatientBriefData(
      memberName: mem['fullName']?.toString() ?? 'Patient',
      locale: json['locale']?.toString() ?? 'en',
      modelVersion: brief['modelVersion']?.toString() ?? 'medgemma-2',
      inferenceBackend: brief['inferenceBackend']?.toString() ?? 'deterministic',
      plainSummary: brief['plainSummary']?.toString() ?? '',
      medicationInstructions: asJsonMapList(brief['medicationInstructions']),
      driftPrompts: asStringList(brief['driftPrompts']),
      caregiverNotice: brief['caregiverNotice']?.toString(),
      pillTaken: asInt(pt['taken']),
      pillTotal: asInt(pt['total']),
      amberCount: asInt(json['amber_count']),
      biomarkerDeltas: asJsonMapList(json['biomarker_deltas']).map(BiomarkerDeltaModel.fromJson).toList(),
      duplicateSaltAlerts: asJsonMapList(json['duplicate_salt_alerts']).map(DuplicateSaltAlertModel.fromJson).toList(),
      refillSummaries: asJsonMapList(json['refill_summaries']),
    );
  }
}

String encodeBase64Utf8(String value) => base64Encode(utf8.encode(value));
