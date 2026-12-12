import 'core_models.dart';

class SpecialistCard {
  final String rosterId;
  final int rosterVersion;
  final String practitionerRoleId;
  final String specialtyCode;
  final String? subSpecialtyCode;
  final String facilityId;
  final String facilityName;
  final int matchTier;
  final int? routeEtaS;
  final String etaStatus;
  final int distanceM;
  final String verifiedUntil;
  final int availableSlots;

  const SpecialistCard({
    required this.rosterId,
    required this.rosterVersion,
    required this.practitionerRoleId,
    required this.specialtyCode,
    required this.subSpecialtyCode,
    required this.facilityId,
    required this.facilityName,
    required this.matchTier,
    required this.routeEtaS,
    required this.etaStatus,
    required this.distanceM,
    required this.verifiedUntil,
    required this.availableSlots,
  });

  factory SpecialistCard.fromJson(Map<String, dynamic> json) => SpecialistCard(
        rosterId: json['roster_id']?.toString() ?? '',
        rosterVersion: asInt(json['roster_version'], fallback: 1),
        practitionerRoleId: json['practitioner_role_id']?.toString() ?? '',
        specialtyCode: json['specialty_code']?.toString() ?? 'EMERGENCY',
        subSpecialtyCode: json['sub_specialty_code']?.toString(),
        facilityId: json['facility_id']?.toString() ?? '',
        facilityName: json['facility_name']?.toString() ?? 'Verified Hospital Site',
        matchTier: asInt(json['match_tier'], fallback: 1),
        routeEtaS: json['route_eta_s'] is num ? (json['route_eta_s'] as num).toInt() : null,
        etaStatus: json['eta_status']?.toString() ?? 'LIVE',
        distanceM: asInt(json['distance_m']),
        verifiedUntil: json['verified_until']?.toString() ?? '',
        availableSlots: asInt(json['available_slots']),
      );
}

class EditableChip {
  final String problemCode;
  final String roleCode;
  final String label;

  const EditableChip({
    required this.problemCode,
    required this.roleCode,
    required this.label,
  });

  factory EditableChip.fromJson(Map<String, dynamic> json) => EditableChip(
        problemCode: json['problem_code']?.toString() ?? '',
        roleCode: json['role_code']?.toString() ?? '',
        label: json['label']?.toString() ?? '',
      );
}

class SpecialistSearchResult {
  final String mode;
  final bool distanceKnown;
  final String etaStatus;
  final bool requiresHumanReview;
  final bool canRequestAmbulance;
  final List<String> directEmergencyNumbers;
  final List<EditableChip> editableChips;
  final List<SpecialistCard> cards;

  const SpecialistSearchResult({
    required this.mode,
    required this.distanceKnown,
    required this.etaStatus,
    required this.requiresHumanReview,
    required this.canRequestAmbulance,
    required this.directEmergencyNumbers,
    required this.editableChips,
    required this.cards,
  });

  factory SpecialistSearchResult.fromJson(Map<String, dynamic> json) => SpecialistSearchResult(
        mode: json['mode']?.toString() ?? 'DESK',
        distanceKnown: json['distance_known'] == true,
        etaStatus: json['eta_status']?.toString() ?? 'UNAVAILABLE',
        requiresHumanReview: json['requires_human_review'] == true,
        canRequestAmbulance: json['can_request_ambulance'] != false,
        directEmergencyNumbers: asStringList(json['direct_emergency_numbers']),
        editableChips: asJsonMapList(json['editable_chips']).map(EditableChip.fromJson).toList(),
        cards: asJsonMapList(json['cards']).map(SpecialistCard.fromJson).toList(),
      );
}

class SosCaseSnapshot {
  final String caseId;
  final String state;
  final String contactMode;
  final bool isSupervised;
  final bool hasLead;
  final String? activeAttemptId;
  final String? roomRef;
  final String? firstAlertAt;
  final String? supervisorDueAt;
  final String? closedAt;
  final String? dispatchId;
  final String? ambulanceState;
  final int? latestAnnotationRev;
  final String? crewEscalatedAt;

  const SosCaseSnapshot({
    required this.caseId,
    required this.state,
    required this.contactMode,
    required this.isSupervised,
    required this.hasLead,
    required this.activeAttemptId,
    required this.roomRef,
    required this.firstAlertAt,
    required this.supervisorDueAt,
    required this.closedAt,
    required this.dispatchId,
    required this.ambulanceState,
    required this.latestAnnotationRev,
    required this.crewEscalatedAt,
  });

  factory SosCaseSnapshot.fromJson(Map<String, dynamic> json) => SosCaseSnapshot(
        caseId: json['case_id']?.toString() ?? '',
        state: json['state']?.toString() ?? 'OPEN',
        contactMode: json['contact_mode']?.toString() ?? 'NONE',
        isSupervised: json['is_supervised'] == true,
        hasLead: json['has_lead'] == true,
        activeAttemptId: json['active_attempt_id']?.toString(),
        roomRef: json['room_ref']?.toString(),
        firstAlertAt: json['first_alert_at']?.toString(),
        supervisorDueAt: json['supervisor_due_at']?.toString(),
        closedAt: json['closed_at']?.toString(),
        dispatchId: json['dispatch_id']?.toString(),
        ambulanceState: json['ambulance_state']?.toString(),
        latestAnnotationRev:
            json['latest_annotation_rev'] is num ? (json['latest_annotation_rev'] as num).toInt() : null,
        crewEscalatedAt: json['crew_escalated_at']?.toString(),
      );
}

class BloodCaseStatus {
  final String bloodCaseId;
  final String facilityId;
  final String componentType;
  final String bloodGroup;
  final int unitsNeeded;
  final int unitsConfirmed;
  final String urgencyMode;
  final String status;
  final int currentRingKm;
  final String? verifiedAt;
  final String? verifiedUntil;
  final String? closedAt;

  const BloodCaseStatus({
    required this.bloodCaseId,
    required this.facilityId,
    required this.componentType,
    required this.bloodGroup,
    required this.unitsNeeded,
    required this.unitsConfirmed,
    required this.urgencyMode,
    required this.status,
    required this.currentRingKm,
    required this.verifiedAt,
    required this.verifiedUntil,
    required this.closedAt,
  });

  factory BloodCaseStatus.fromJson(Map<String, dynamic> json) => BloodCaseStatus(
        bloodCaseId: json['blood_case_id']?.toString() ?? json['id']?.toString() ?? '',
        facilityId: json['facility_id']?.toString() ?? '',
        componentType: json['component_type']?.toString() ?? 'PRBC',
        bloodGroup: json['blood_group']?.toString() ?? 'O+',
        unitsNeeded: asInt(json['units_needed'], fallback: 1),
        unitsConfirmed: asInt(json['units_confirmed']),
        urgencyMode: json['urgency_mode']?.toString() ?? 'CRITICAL',
        status: json['status']?.toString() ?? 'DRAFT',
        currentRingKm: asInt(json['current_ring_km'], fallback: 5),
        verifiedAt: json['verified_at']?.toString(),
        verifiedUntil: json['verified_until']?.toString(),
        closedAt: json['closed_at']?.toString(),
      );
}

class WsFrame {
  final String type;
  final String? channel;
  final String? eventType;
  final int? cursor;
  final int? currentCursor;
  final bool requiresSnapshot;
  final String? payloadRef;
  final String? code;

  const WsFrame({
    required this.type,
    required this.channel,
    required this.eventType,
    required this.cursor,
    required this.currentCursor,
    required this.requiresSnapshot,
    required this.payloadRef,
    required this.code,
  });

  factory WsFrame.fromJson(Map<String, dynamic> json) => WsFrame(
        type: json['type']?.toString() ?? 'DELTA',
        channel: json['channel']?.toString(),
        eventType: json['event_type']?.toString(),
        cursor: json['cursor'] is num ? (json['cursor'] as num).toInt() : null,
        currentCursor: json['current_cursor'] is num ? (json['current_cursor'] as num).toInt() : null,
        requiresSnapshot: json['requires_snapshot'] == true,
        payloadRef: json['payload_ref']?.toString(),
        code: json['code']?.toString(),
      );
}
