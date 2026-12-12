// ignore: unused_import
import 'package:intl/intl.dart' as intl;

import 'app_localizations.dart';

// ignore_for_file: type=lint

/// The translations for Bengali Bangla (`bn`).
class AppLocalizationsBn extends AppLocalizations {
  AppLocalizationsBn([String locale = 'bn']) : super(locale);

  @override
  String get shellAppName => 'আরোগ্যটুইন';

  @override
  String get shellEmergencyStrip =>
      'জরুরি অবস্থা? যেকোনো সময় বিনামূল্যে কল করুন (লগইন লাগবে না)';

  @override
  String get shellDial112 => '112 জাতীয় জরুরি';

  @override
  String get shellDial108 => '108 অ্যাম্বুলেন্স';

  @override
  String get shellSkipToContent => 'মূল বিষয়বস্তুতে যান';

  @override
  String get shellSeniorMode => 'সিনিয়র 18pt+';

  @override
  String get shellHighContrast => 'হাই কন্ট্রাস্ট';

  @override
  String get shellSpeakAloud => 'পড়ে শোনান';

  @override
  String get shellOfflineMode => 'অফলাইন প্রিভিউ';

  @override
  String get shellOnlineBadge => 'লাইভ সিঙ্ক';

  @override
  String get shellOfflineBadge => 'অফলাইন';

  @override
  String get shellCareTimezone => 'যত্নের সময় অঞ্চল';

  @override
  String get shellCaregiverTimezone => 'আপনার সময় অঞ্চল';

  @override
  String get shellMemberSwitchLabel => 'সদস্য';

  @override
  String get shellLocaleLabel => 'ভাষা';

  @override
  String get navHome => 'হোম';

  @override
  String get navLogin => 'সাইন ইন';

  @override
  String get navSos => 'জরুরি SOS';

  @override
  String get navFamily => 'পরিবার';

  @override
  String get navTwin => 'হেলথ টুইন';

  @override
  String get navPillbox => 'পিলবক্স';

  @override
  String get navRefills => 'রিফিল';

  @override
  String get navPharmacy => 'ফার্মেসি';

  @override
  String get navDiagnostics => 'ডায়াগনস্টিকস';

  @override
  String get navCare => 'হোম কেয়ার';

  @override
  String get navConsent => 'সম্মতি ও QR';

  @override
  String get navVoice => 'ভয়েস সহায়তা';

  @override
  String get navClinician => 'চিকিৎসক';

  @override
  String get navHospital => 'হাসপাতাল';

  @override
  String get navPharmacyOps => 'ফার্মেসি B2B';

  @override
  String get navDiagnosticsOps => 'ল্যাব B2B';

  @override
  String get navPayer => 'পেয়ার / TPA';

  @override
  String get navField => 'ফিল্ড পার্টনার';

  @override
  String get navGovernance => 'গভর্নেন্স';

  @override
  String get sosTitle => 'লগইন-ছাড়া জরুরি SOS';

  @override
  String get sosSubtitle =>
      'অ্যাকাউন্ট, ABHA, QR কার্ড বা বেড কনফার্মেশন ছাড়াই কাজ করে।';

  @override
  String get sosGpsLocating => 'GPS খোঁজা হচ্ছে...';

  @override
  String get sosGpsReady => 'GPS প্রস্তুত';

  @override
  String get sosGpsDenied => 'GPS অনুমোদিত নয় — ল্যান্ডমার্ক লিখুন';

  @override
  String get sosGpsOffline => 'অফলাইন — ল্যান্ডমার্ক / 112 ব্যবহার করুন';

  @override
  String get sosChipsLabel => 'কী হয়েছে নির্বাচন করুন';

  @override
  String get sosTranscriptLabel => 'সম্পাদনাযোগ্য উপসর্গ / স্থান';

  @override
  String get sosLandmarkLabel => 'নিকটবর্তী ল্যান্ডমার্ক / ঠিকানা';

  @override
  String get sosCallbackLabel => 'কলব্যাক ফোন (ঐচ্ছিক)';

  @override
  String get sosFindSpecialists => 'বিশেষজ্ঞ খুঁজুন';

  @override
  String get sosRequestAmbulance => 'এখনই অ্যাম্বুলেন্স পাঠান';

  @override
  String get sosZeroCommercialBanner =>
      'শূন্য বাণিজ্যিক র‍্যাংকিং: শুধুমাত্র চিকিৎসা মিল, ETA ও দূরত্ব অনুযায়ী (INV-01)।';

  @override
  String get sosMapUnavailableFallback =>
      'মানচিত্র উপলব্ধ নয় — নিচের বিশেষজ্ঞ তালিকা সম্পূর্ণ সচল রয়েছে।';

  @override
  String get sosProblemsChest_pain => 'বুকে ব্যথা';

  @override
  String get sosProblemsHead_trauma => 'মাথায় আঘাত';

  @override
  String get sosProblemsPossible_stroke => 'স্ট্রোকের সন্দেহ';

  @override
  String get sosProblemsBurn => 'গুরুতর পোড়া';

  @override
  String get sosProblemsPediatric_seizure => 'শিশুর খিঁচুনি';

  @override
  String get sosProblemsObstetric_emergency => 'প্রসূতি জরুরি';

  @override
  String get statesLoading => 'চিকিৎসা তথ্য নিরাপদে লোড হচ্ছে...';

  @override
  String get statesEmptyTitle => 'এখনও কোনো রেকর্ড নেই';

  @override
  String get statesEmptyCta => 'শুরু করুন';

  @override
  String get statesErrorPrefix => 'অনুরোধ সম্পন্ন করা যায়নি';

  @override
  String get statesCorrelationId => 'কোরিলেশন ID';

  @override
  String get statesRetry => 'আবার চেষ্টা করুন';

  @override
  String get statesDegradedPrefix => 'অফলাইন — শেষ সিঙ্ক';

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
  String get tabSos => 'SOS';

  @override
  String get tabHealth => 'Health';

  @override
  String get tabOps => 'Care Ops';

  @override
  String get tabFieldGov => 'Field & Gov';
}
