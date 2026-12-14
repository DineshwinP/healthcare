// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for English (`en`).
class AppLocalizationsEn extends AppLocalizations {
  AppLocalizationsEn([String locale = 'en']) : super(locale);

  @override
  String get shellAppName => 'AarogyaTwin';

  @override
  String get shellEmergencyStrip =>
      'Emergency? Call free anytime (No login required)';

  @override
  String get shellDial112 => 'Call 112 National';

  @override
  String get shellDial108 => 'Call 108 Ambulance';

  @override
  String get shellSkipToContent => 'Skip to main content';

  @override
  String get shellSeniorMode => 'Senior 18pt+';

  @override
  String get shellHighContrast => 'High Contrast';

  @override
  String get shellSpeakAloud => 'Read Aloud';

  @override
  String get shellOfflineMode => 'Offline Preview';

  @override
  String get shellOnlineBadge => 'Live Sync';

  @override
  String get shellOfflineBadge => 'Offline';

  @override
  String get shellCareTimezone => 'Care TZ';

  @override
  String get shellCaregiverTimezone => 'Your TZ';

  @override
  String get shellMemberSwitchLabel => 'Active Member';

  @override
  String get shellLocaleLabel => 'Language';

  @override
  String get navHome => 'Home';

  @override
  String get navLogin => 'Sign In';

  @override
  String get navSos => 'Emergency SOS';

  @override
  String get navFamily => 'Family MPI';

  @override
  String get navTwin => 'Health Twin';

  @override
  String get navPillbox => 'Pillbox';

  @override
  String get navRefills => 'Refills';

  @override
  String get navPharmacy => 'Pharmacy';

  @override
  String get navDiagnostics => 'Diagnostics';

  @override
  String get navCare => 'Home Care';

  @override
  String get navConsent => 'Consent & QR';

  @override
  String get navVoice => 'Voice Assist';

  @override
  String get navClinician => 'Clinician';

  @override
  String get navHospital => 'Hospital Ops';

  @override
  String get navPharmacyOps => 'Pharmacy B2B';

  @override
  String get navDiagnosticsOps => 'Diagnostics B2B';

  @override
  String get navPayer => 'Payer / TPA';

  @override
  String get navField => 'Field Partner';

  @override
  String get navGovernance => 'Governance';

  @override
  String get sosTitle => 'Zero-Login Emergency SOS';

  @override
  String get sosSubtitle =>
      'Works without login, ABHA, QR card, or confirmed bed. Transport never blocks on doctor consent.';

  @override
  String get sosGpsLocating => 'Locating GPS...';

  @override
  String get sosGpsReady => 'GPS Ready';

  @override
  String get sosGpsDenied => 'GPS Denied — Use Landmark';

  @override
  String get sosGpsOffline => 'Offline — Use Landmark / 112';

  @override
  String get sosChipsLabel => 'Tap What Happened';

  @override
  String get sosTranscriptLabel => 'Editable Symptom / Location Note';

  @override
  String get sosLandmarkLabel => 'Landmark / Street Pin (Fallback)';

  @override
  String get sosCallbackLabel => 'Callback Phone (Optional E.164)';

  @override
  String get sosFindSpecialists => 'Find Specialists';

  @override
  String get sosRequestAmbulance => 'Request Ambulance Now';

  @override
  String get sosZeroCommercialBanner =>
      'Zero Commercial Ranking: Ordered strictly by clinical match, route ETA, and distance (INV-01).';

  @override
  String get sosMapUnavailableFallback =>
      'Map view unavailable — ordered accessible specialist list remains 100% active below.';

  @override
  String get sosProblemsChest_pain => 'Chest Pain';

  @override
  String get sosProblemsHead_trauma => 'Head Trauma';

  @override
  String get sosProblemsPossible_stroke => 'Possible Stroke';

  @override
  String get sosProblemsBurn => 'Severe Burn';

  @override
  String get sosProblemsPediatric_seizure => 'Child Seizure';

  @override
  String get sosProblemsObstetric_emergency => 'Obstetric Emergency';

  @override
  String get statesLoading => 'Loading clinical data securely...';

  @override
  String get statesEmptyTitle => 'No records found yet';

  @override
  String get statesEmptyCta => 'Get Started';

  @override
  String get statesErrorPrefix => 'Unable to complete request';

  @override
  String get statesCorrelationId => 'Correlation ID';

  @override
  String get statesRetry => 'Retry';

  @override
  String get statesDegradedPrefix => 'Offline — Last synced';

  @override
  String get workspaceHomeTitle => '10 Role Workspaces';

  @override
  String get emergencyStripAction => 'Open Emergency SOS';

  @override
  String get offlineCacheSuccess => 'Saved encrypted offline snapshot';

  @override
  String get memberSwitchCleared =>
      'Switched member and cleared cached clinical state';

  @override
  String get settingsTitle => 'App Preferences & Connection';

  @override
  String get demoSignInTitle => 'Pilot Directory Quick Sign-In';

  @override
  String get allWorkspacesLabel => 'Workspaces';

  @override
  String get tabHome => 'Home';

  @override
  String get tabSos => 'SOS & Map';

  @override
  String get tabHealth => 'Health';

  @override
  String get tabOps => 'Care Ops';

  @override
  String get tabFieldGov => 'Field & Gov';
}
