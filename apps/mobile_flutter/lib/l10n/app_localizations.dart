import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:flutter_localizations/flutter_localizations.dart';
import 'package:intl/intl.dart' as intl;

import 'app_localizations_bn.dart';
import 'app_localizations_en.dart';
import 'app_localizations_gu.dart';
import 'app_localizations_hi.dart';
import 'app_localizations_kn.dart';
import 'app_localizations_ml.dart';
import 'app_localizations_mr.dart';
import 'app_localizations_ta.dart';
import 'app_localizations_te.dart';

// ignore_for_file: type=lint

/// Callers can lookup localized strings with an instance of AppLocalizations
/// returned by `AppLocalizations.of(context)`.
///
/// Applications need to include `AppLocalizations.delegate()` in their app's
/// `localizationDelegates` list, and the locales they support in the app's
/// `supportedLocales` list. For example:
///
/// ```dart
/// import 'l10n/app_localizations.dart';
///
/// return MaterialApp(
///   localizationsDelegates: AppLocalizations.localizationsDelegates,
///   supportedLocales: AppLocalizations.supportedLocales,
///   home: MyApplicationHome(),
/// );
/// ```
///
/// ## Update pubspec.yaml
///
/// Please make sure to update your pubspec.yaml to include the following
/// packages:
///
/// ```yaml
/// dependencies:
///   # Internationalization support.
///   flutter_localizations:
///     sdk: flutter
///   intl: any # Use the pinned version from flutter_localizations
///
///   # Rest of dependencies
/// ```
///
/// ## iOS Applications
///
/// iOS applications define key application metadata, including supported
/// locales, in an Info.plist file that is built into the application bundle.
/// To configure the locales supported by your app, you’ll need to edit this
/// file.
///
/// First, open your project’s ios/Runner.xcworkspace Xcode workspace file.
/// Then, in the Project Navigator, open the Info.plist file under the Runner
/// project’s Runner folder.
///
/// Next, select the Information Property List item, select Add Item from the
/// Editor menu, then select Localizations from the pop-up menu.
///
/// Select and expand the newly-created Localizations item then, for each
/// locale your application supports, add a new item and select the locale
/// you wish to add from the pop-up menu in the Value field. This list should
/// be consistent with the languages listed in the AppLocalizations.supportedLocales
/// property.
abstract class AppLocalizations {
  AppLocalizations(String locale)
    : localeName = intl.Intl.canonicalizedLocale(locale.toString());

  final String localeName;

  static AppLocalizations of(BuildContext context) {
    return Localizations.of<AppLocalizations>(context, AppLocalizations)!;
  }

  static const LocalizationsDelegate<AppLocalizations> delegate =
      _AppLocalizationsDelegate();

  /// A list of this localizations delegate along with the default localizations
  /// delegates.
  ///
  /// Returns a list of localizations delegates containing this delegate along with
  /// GlobalMaterialLocalizations.delegate, GlobalCupertinoLocalizations.delegate,
  /// and GlobalWidgetsLocalizations.delegate.
  ///
  /// Additional delegates can be added by appending to this list in
  /// MaterialApp. This list does not have to be used at all if a custom list
  /// of delegates is preferred or required.
  static const List<LocalizationsDelegate<dynamic>> localizationsDelegates =
      <LocalizationsDelegate<dynamic>>[
        delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ];

  /// A list of this localizations delegate's supported locales.
  static const List<Locale> supportedLocales = <Locale>[
    Locale('bn'),
    Locale('en'),
    Locale('gu'),
    Locale('hi'),
    Locale('kn'),
    Locale('ml'),
    Locale('mr'),
    Locale('ta'),
    Locale('te'),
  ];

  /// No description provided for @shellAppName.
  ///
  /// In en, this message translates to:
  /// **'AarogyaTwin'**
  String get shellAppName;

  /// No description provided for @shellEmergencyStrip.
  ///
  /// In en, this message translates to:
  /// **'Emergency? Call free anytime (No login required)'**
  String get shellEmergencyStrip;

  /// No description provided for @shellDial112.
  ///
  /// In en, this message translates to:
  /// **'Call 112 National'**
  String get shellDial112;

  /// No description provided for @shellDial108.
  ///
  /// In en, this message translates to:
  /// **'Call 108 Ambulance'**
  String get shellDial108;

  /// No description provided for @shellSkipToContent.
  ///
  /// In en, this message translates to:
  /// **'Skip to main content'**
  String get shellSkipToContent;

  /// No description provided for @shellSeniorMode.
  ///
  /// In en, this message translates to:
  /// **'Senior 18pt+'**
  String get shellSeniorMode;

  /// No description provided for @shellHighContrast.
  ///
  /// In en, this message translates to:
  /// **'High Contrast'**
  String get shellHighContrast;

  /// No description provided for @shellSpeakAloud.
  ///
  /// In en, this message translates to:
  /// **'Read Aloud'**
  String get shellSpeakAloud;

  /// No description provided for @shellOfflineMode.
  ///
  /// In en, this message translates to:
  /// **'Offline Preview'**
  String get shellOfflineMode;

  /// No description provided for @shellOnlineBadge.
  ///
  /// In en, this message translates to:
  /// **'Live Sync'**
  String get shellOnlineBadge;

  /// No description provided for @shellOfflineBadge.
  ///
  /// In en, this message translates to:
  /// **'Offline'**
  String get shellOfflineBadge;

  /// No description provided for @shellCareTimezone.
  ///
  /// In en, this message translates to:
  /// **'Care TZ'**
  String get shellCareTimezone;

  /// No description provided for @shellCaregiverTimezone.
  ///
  /// In en, this message translates to:
  /// **'Your TZ'**
  String get shellCaregiverTimezone;

  /// No description provided for @shellMemberSwitchLabel.
  ///
  /// In en, this message translates to:
  /// **'Active Member'**
  String get shellMemberSwitchLabel;

  /// No description provided for @shellLocaleLabel.
  ///
  /// In en, this message translates to:
  /// **'Language'**
  String get shellLocaleLabel;

  /// No description provided for @navHome.
  ///
  /// In en, this message translates to:
  /// **'Home'**
  String get navHome;

  /// No description provided for @navLogin.
  ///
  /// In en, this message translates to:
  /// **'Sign In'**
  String get navLogin;

  /// No description provided for @navSos.
  ///
  /// In en, this message translates to:
  /// **'Emergency SOS'**
  String get navSos;

  /// No description provided for @navFamily.
  ///
  /// In en, this message translates to:
  /// **'Family MPI'**
  String get navFamily;

  /// No description provided for @navTwin.
  ///
  /// In en, this message translates to:
  /// **'Health Twin'**
  String get navTwin;

  /// No description provided for @navPillbox.
  ///
  /// In en, this message translates to:
  /// **'Pillbox'**
  String get navPillbox;

  /// No description provided for @navRefills.
  ///
  /// In en, this message translates to:
  /// **'Refills'**
  String get navRefills;

  /// No description provided for @navPharmacy.
  ///
  /// In en, this message translates to:
  /// **'Pharmacy'**
  String get navPharmacy;

  /// No description provided for @navDiagnostics.
  ///
  /// In en, this message translates to:
  /// **'Diagnostics'**
  String get navDiagnostics;

  /// No description provided for @navCare.
  ///
  /// In en, this message translates to:
  /// **'Home Care'**
  String get navCare;

  /// No description provided for @navConsent.
  ///
  /// In en, this message translates to:
  /// **'Consent & QR'**
  String get navConsent;

  /// No description provided for @navVoice.
  ///
  /// In en, this message translates to:
  /// **'Voice Assist'**
  String get navVoice;

  /// No description provided for @navClinician.
  ///
  /// In en, this message translates to:
  /// **'Clinician'**
  String get navClinician;

  /// No description provided for @navHospital.
  ///
  /// In en, this message translates to:
  /// **'Hospital Ops'**
  String get navHospital;

  /// No description provided for @navPharmacyOps.
  ///
  /// In en, this message translates to:
  /// **'Pharmacy B2B'**
  String get navPharmacyOps;

  /// No description provided for @navDiagnosticsOps.
  ///
  /// In en, this message translates to:
  /// **'Diagnostics B2B'**
  String get navDiagnosticsOps;

  /// No description provided for @navPayer.
  ///
  /// In en, this message translates to:
  /// **'Payer / TPA'**
  String get navPayer;

  /// No description provided for @navField.
  ///
  /// In en, this message translates to:
  /// **'Field Partner'**
  String get navField;

  /// No description provided for @navGovernance.
  ///
  /// In en, this message translates to:
  /// **'Governance'**
  String get navGovernance;

  /// No description provided for @sosTitle.
  ///
  /// In en, this message translates to:
  /// **'Zero-Login Emergency SOS'**
  String get sosTitle;

  /// No description provided for @sosSubtitle.
  ///
  /// In en, this message translates to:
  /// **'Works without login, ABHA, QR card, or confirmed bed. Transport never blocks on doctor consent.'**
  String get sosSubtitle;

  /// No description provided for @sosGpsLocating.
  ///
  /// In en, this message translates to:
  /// **'Locating GPS...'**
  String get sosGpsLocating;

  /// No description provided for @sosGpsReady.
  ///
  /// In en, this message translates to:
  /// **'GPS Ready'**
  String get sosGpsReady;

  /// No description provided for @sosGpsDenied.
  ///
  /// In en, this message translates to:
  /// **'GPS Denied — Use Landmark'**
  String get sosGpsDenied;

  /// No description provided for @sosGpsOffline.
  ///
  /// In en, this message translates to:
  /// **'Offline — Use Landmark / 112'**
  String get sosGpsOffline;

  /// No description provided for @sosChipsLabel.
  ///
  /// In en, this message translates to:
  /// **'Tap What Happened'**
  String get sosChipsLabel;

  /// No description provided for @sosTranscriptLabel.
  ///
  /// In en, this message translates to:
  /// **'Editable Symptom / Location Note'**
  String get sosTranscriptLabel;

  /// No description provided for @sosLandmarkLabel.
  ///
  /// In en, this message translates to:
  /// **'Landmark / Street Pin (Fallback)'**
  String get sosLandmarkLabel;

  /// No description provided for @sosCallbackLabel.
  ///
  /// In en, this message translates to:
  /// **'Callback Phone (Optional E.164)'**
  String get sosCallbackLabel;

  /// No description provided for @sosFindSpecialists.
  ///
  /// In en, this message translates to:
  /// **'Find Specialists'**
  String get sosFindSpecialists;

  /// No description provided for @sosRequestAmbulance.
  ///
  /// In en, this message translates to:
  /// **'Request Ambulance Now'**
  String get sosRequestAmbulance;

  /// No description provided for @sosZeroCommercialBanner.
  ///
  /// In en, this message translates to:
  /// **'Zero Commercial Ranking: Ordered strictly by clinical match, route ETA, and distance (INV-01).'**
  String get sosZeroCommercialBanner;

  /// No description provided for @sosMapUnavailableFallback.
  ///
  /// In en, this message translates to:
  /// **'Map view unavailable — ordered accessible specialist list remains 100% active below.'**
  String get sosMapUnavailableFallback;

  /// No description provided for @sosProblemsChest_pain.
  ///
  /// In en, this message translates to:
  /// **'Chest Pain'**
  String get sosProblemsChest_pain;

  /// No description provided for @sosProblemsHead_trauma.
  ///
  /// In en, this message translates to:
  /// **'Head Trauma'**
  String get sosProblemsHead_trauma;

  /// No description provided for @sosProblemsPossible_stroke.
  ///
  /// In en, this message translates to:
  /// **'Possible Stroke'**
  String get sosProblemsPossible_stroke;

  /// No description provided for @sosProblemsBurn.
  ///
  /// In en, this message translates to:
  /// **'Severe Burn'**
  String get sosProblemsBurn;

  /// No description provided for @sosProblemsPediatric_seizure.
  ///
  /// In en, this message translates to:
  /// **'Child Seizure'**
  String get sosProblemsPediatric_seizure;

  /// No description provided for @sosProblemsObstetric_emergency.
  ///
  /// In en, this message translates to:
  /// **'Obstetric Emergency'**
  String get sosProblemsObstetric_emergency;

  /// No description provided for @statesLoading.
  ///
  /// In en, this message translates to:
  /// **'Loading clinical data securely...'**
  String get statesLoading;

  /// No description provided for @statesEmptyTitle.
  ///
  /// In en, this message translates to:
  /// **'No records found yet'**
  String get statesEmptyTitle;

  /// No description provided for @statesEmptyCta.
  ///
  /// In en, this message translates to:
  /// **'Get Started'**
  String get statesEmptyCta;

  /// No description provided for @statesErrorPrefix.
  ///
  /// In en, this message translates to:
  /// **'Unable to complete request'**
  String get statesErrorPrefix;

  /// No description provided for @statesCorrelationId.
  ///
  /// In en, this message translates to:
  /// **'Correlation ID'**
  String get statesCorrelationId;

  /// No description provided for @statesRetry.
  ///
  /// In en, this message translates to:
  /// **'Retry'**
  String get statesRetry;

  /// No description provided for @statesDegradedPrefix.
  ///
  /// In en, this message translates to:
  /// **'Offline — Last synced'**
  String get statesDegradedPrefix;

  /// No description provided for @workspaceHomeTitle.
  ///
  /// In en, this message translates to:
  /// **'10 Role Workspaces'**
  String get workspaceHomeTitle;

  /// No description provided for @emergencyStripAction.
  ///
  /// In en, this message translates to:
  /// **'Open Emergency SOS'**
  String get emergencyStripAction;

  /// No description provided for @offlineCacheSuccess.
  ///
  /// In en, this message translates to:
  /// **'Saved encrypted offline snapshot'**
  String get offlineCacheSuccess;

  /// No description provided for @memberSwitchCleared.
  ///
  /// In en, this message translates to:
  /// **'Switched member and cleared cached clinical state'**
  String get memberSwitchCleared;

  /// No description provided for @settingsTitle.
  ///
  /// In en, this message translates to:
  /// **'App Preferences & Connection'**
  String get settingsTitle;

  /// No description provided for @demoSignInTitle.
  ///
  /// In en, this message translates to:
  /// **'Pilot Directory Quick Sign-In'**
  String get demoSignInTitle;

  /// No description provided for @allWorkspacesLabel.
  ///
  /// In en, this message translates to:
  /// **'Workspaces'**
  String get allWorkspacesLabel;

  /// No description provided for @tabHome.
  ///
  /// In en, this message translates to:
  /// **'Home'**
  String get tabHome;

  /// No description provided for @tabSos.
  ///
  /// In en, this message translates to:
  /// **'SOS & Map'**
  String get tabSos;

  /// No description provided for @tabHealth.
  ///
  /// In en, this message translates to:
  /// **'Health'**
  String get tabHealth;

  /// No description provided for @tabOps.
  ///
  /// In en, this message translates to:
  /// **'Care Ops'**
  String get tabOps;

  /// No description provided for @tabFieldGov.
  ///
  /// In en, this message translates to:
  /// **'Field & Gov'**
  String get tabFieldGov;
}

class _AppLocalizationsDelegate
    extends LocalizationsDelegate<AppLocalizations> {
  const _AppLocalizationsDelegate();

  @override
  Future<AppLocalizations> load(Locale locale) {
    return SynchronousFuture<AppLocalizations>(lookupAppLocalizations(locale));
  }

  @override
  bool isSupported(Locale locale) => <String>[
    'bn',
    'en',
    'gu',
    'hi',
    'kn',
    'ml',
    'mr',
    'ta',
    'te',
  ].contains(locale.languageCode);

  @override
  bool shouldReload(_AppLocalizationsDelegate old) => false;
}

AppLocalizations lookupAppLocalizations(Locale locale) {
  // Lookup logic when only language code is specified.
  switch (locale.languageCode) {
    case 'bn':
      return AppLocalizationsBn();
    case 'en':
      return AppLocalizationsEn();
    case 'gu':
      return AppLocalizationsGu();
    case 'hi':
      return AppLocalizationsHi();
    case 'kn':
      return AppLocalizationsKn();
    case 'ml':
      return AppLocalizationsMl();
    case 'mr':
      return AppLocalizationsMr();
    case 'ta':
      return AppLocalizationsTa();
    case 'te':
      return AppLocalizationsTe();
  }

  throw FlutterError(
    'AppLocalizations.delegate failed to load unsupported locale "$locale". This is likely '
    'an issue with the localizations generation tool. Please file an issue '
    'on GitHub with a reproducible sample app and the gen-l10n configuration '
    'that was used.',
  );
}
