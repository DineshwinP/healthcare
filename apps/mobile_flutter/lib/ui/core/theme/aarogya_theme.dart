import 'package:material_ui/material_ui.dart';

class AarogyaTokens {
  AarogyaTokens._();

  // Warm Pearl canvases & Mint-tinted subtle surface
  static const Color bgStudio = Color(0xFFF3F6FA);
  static const Color bgCanvas = Color(0xFFF8FAFC);
  static const Color bgWarmPearl = Color(0xFFFFFDF9);
  static const Color bgCard = Color(0xFFFFFFFF);
  static const Color bgSubtle = Color(0xFFF0FDFA);

  static const Color textPrimary = Color(0xFF0F172A);
  static const Color textSecondary = Color(0xFF475569);
  static const Color textMuted = Color(0xFF475569);

  // Healing Teal (Primary Brand)
  static const Color brand = Color(0xFF0D9488);
  static const Color brandDark = Color(0xFF0F766E);
  static const Color brandSoft = Color(0xFFCCFBF1);

  // Hospital Cobalt / Indigo
  static const Color blue = Color(0xFF4F46E5);
  static const Color blueSoft = Color(0xFFEEF2FF);

  // Pharmacy & Vitals Emerald (successDark keeps >=4.5:1 text contrast on white/soft)
  static const Color success = Color(0xFF059669);
  static const Color successDark = Color(0xFF047857);
  static const Color successSoft = Color(0xFFECFDF5);

  // Safety Gate / AMBER_REVIEW Warm Amber (amberDark keeps >=4.5:1 text contrast)
  static const Color amber = Color(0xFFD97706);
  static const Color amberDark = Color(0xFF92400E);
  static const Color amberSoft = Color(0xFFFFFBEB);
  static const Color amberBorder = Color(0xFFF59E0B);

  // Emergency & Blood SOS Vibrant Coral-Crimson
  static const Color danger = Color(0xFFE11D48);
  static const Color dangerDark = Color(0xFFBE123C);
  static const Color dangerSoft = Color(0xFFFFF1F2);

  // Diagnostics & AI Provenance Royal Violet
  static const Color purple = Color(0xFF7C3AED);
  static const Color purpleSoft = Color(0xFFF5F3FF);

  // Soft modern hairline border & subtle slate accents
  static const Color border = Color(0xFFE2E8F0);
  static const Color borderStrong = Color(0xFFCBD5E1);

  static const List<BoxShadow> cardShadows = <BoxShadow>[
    BoxShadow(
      color: Color(0x0D0F172A),
      blurRadius: 18,
      offset: Offset(0, 6),
    ),
  ];
}

@immutable
class AarogyaSemanticColors extends ThemeExtension<AarogyaSemanticColors> {
  const AarogyaSemanticColors({
    required this.brand,
    required this.brandDark,
    required this.brandSoft,
    required this.blue,
    required this.blueSoft,
    required this.success,
    required this.successDark,
    required this.successSoft,
    required this.amber,
    required this.amberDark,
    required this.amberSoft,
    required this.amberBorder,
    required this.danger,
    required this.dangerDark,
    required this.dangerSoft,
    required this.purple,
    required this.purpleSoft,
    required this.bgSubtle,
    required this.border,
    required this.borderStrong,
    required this.highContrastActive,
  });

  final Color brand;
  final Color brandDark;
  final Color brandSoft;
  final Color blue;
  final Color blueSoft;
  final Color success;
  final Color successDark;
  final Color successSoft;
  final Color amber;
  final Color amberDark;
  final Color amberSoft;
  final Color amberBorder;
  final Color danger;
  final Color dangerDark;
  final Color dangerSoft;
  final Color purple;
  final Color purpleSoft;
  final Color bgSubtle;
  final Color border;
  final Color borderStrong;
  final bool highContrastActive;

  static const AarogyaSemanticColors standard = AarogyaSemanticColors(
    brand: AarogyaTokens.brand,
    brandDark: AarogyaTokens.brandDark,
    brandSoft: AarogyaTokens.brandSoft,
    blue: AarogyaTokens.blue,
    blueSoft: AarogyaTokens.blueSoft,
    success: AarogyaTokens.success,
    successDark: AarogyaTokens.successDark,
    successSoft: AarogyaTokens.successSoft,
    amber: AarogyaTokens.amber,
    amberDark: AarogyaTokens.amberDark,
    amberSoft: AarogyaTokens.amberSoft,
    amberBorder: AarogyaTokens.amberBorder,
    danger: AarogyaTokens.danger,
    dangerDark: AarogyaTokens.dangerDark,
    dangerSoft: AarogyaTokens.dangerSoft,
    purple: AarogyaTokens.purple,
    purpleSoft: AarogyaTokens.purpleSoft,
    bgSubtle: AarogyaTokens.bgSubtle,
    border: AarogyaTokens.border,
    borderStrong: AarogyaTokens.borderStrong,
    highContrastActive: false,
  );

  static const AarogyaSemanticColors highContrastPalette = AarogyaSemanticColors(
    brand: Color(0xFF004D4D),
    brandDark: Color(0xFF003333),
    brandSoft: Color(0xFFD1FAE5),
    blue: Color(0xFF1E3A8A),
    blueSoft: Color(0xFFDBEAFE),
    success: Color(0xFF065F46),
    successDark: Color(0xFF064E3B),
    successSoft: Color(0xFFD1FAE5),
    amber: Color(0xFF92400E),
    amberDark: Color(0xFF78350F),
    amberSoft: Color(0xFFFEF3C7),
    amberBorder: Color(0xFF78350F),
    danger: Color(0xFF991B1B),
    dangerDark: Color(0xFF7F1D1D),
    dangerSoft: Color(0xFFFEE2E2),
    purple: Color(0xFF4C1D95),
    purpleSoft: Color(0xFFEDE9FE),
    bgSubtle: Color(0xFFF1F5F9),
    border: Color(0xFF0F172A),
    borderStrong: Color(0xFF000000),
    highContrastActive: true,
  );

  static AarogyaSemanticColors of(BuildContext context) {
    return Theme.of(context).extension<AarogyaSemanticColors>() ?? standard;
  }

  @override
  AarogyaSemanticColors copyWith({
    Color? brand,
    Color? brandDark,
    Color? brandSoft,
    Color? blue,
    Color? blueSoft,
    Color? success,
    Color? successDark,
    Color? successSoft,
    Color? amber,
    Color? amberDark,
    Color? amberSoft,
    Color? amberBorder,
    Color? danger,
    Color? dangerDark,
    Color? dangerSoft,
    Color? purple,
    Color? purpleSoft,
    Color? bgSubtle,
    Color? border,
    Color? borderStrong,
    bool? highContrastActive,
  }) {
    return AarogyaSemanticColors(
      brand: brand ?? this.brand,
      brandDark: brandDark ?? this.brandDark,
      brandSoft: brandSoft ?? this.brandSoft,
      blue: blue ?? this.blue,
      blueSoft: blueSoft ?? this.blueSoft,
      success: success ?? this.success,
      successDark: successDark ?? this.successDark,
      successSoft: successSoft ?? this.successSoft,
      amber: amber ?? this.amber,
      amberDark: amberDark ?? this.amberDark,
      amberSoft: amberSoft ?? this.amberSoft,
      amberBorder: amberBorder ?? this.amberBorder,
      danger: danger ?? this.danger,
      dangerDark: dangerDark ?? this.dangerDark,
      dangerSoft: dangerSoft ?? this.dangerSoft,
      purple: purple ?? this.purple,
      purpleSoft: purpleSoft ?? this.purpleSoft,
      bgSubtle: bgSubtle ?? this.bgSubtle,
      border: border ?? this.border,
      borderStrong: borderStrong ?? this.borderStrong,
      highContrastActive: highContrastActive ?? this.highContrastActive,
    );
  }

  @override
  AarogyaSemanticColors lerp(covariant ThemeExtension<AarogyaSemanticColors>? other, double t) {
    if (other is! AarogyaSemanticColors) return this;
    return AarogyaSemanticColors(
      brand: Color.lerp(brand, other.brand, t) ?? brand,
      brandDark: Color.lerp(brandDark, other.brandDark, t) ?? brandDark,
      brandSoft: Color.lerp(brandSoft, other.brandSoft, t) ?? brandSoft,
      blue: Color.lerp(blue, other.blue, t) ?? blue,
      blueSoft: Color.lerp(blueSoft, other.blueSoft, t) ?? blueSoft,
      success: Color.lerp(success, other.success, t) ?? success,
      successDark: Color.lerp(successDark, other.successDark, t) ?? successDark,
      successSoft: Color.lerp(successSoft, other.successSoft, t) ?? successSoft,
      amber: Color.lerp(amber, other.amber, t) ?? amber,
      amberDark: Color.lerp(amberDark, other.amberDark, t) ?? amberDark,
      amberSoft: Color.lerp(amberSoft, other.amberSoft, t) ?? amberSoft,
      amberBorder: Color.lerp(amberBorder, other.amberBorder, t) ?? amberBorder,
      danger: Color.lerp(danger, other.danger, t) ?? danger,
      dangerDark: Color.lerp(dangerDark, other.dangerDark, t) ?? dangerDark,
      dangerSoft: Color.lerp(dangerSoft, other.dangerSoft, t) ?? dangerSoft,
      purple: Color.lerp(purple, other.purple, t) ?? purple,
      purpleSoft: Color.lerp(purpleSoft, other.purpleSoft, t) ?? purpleSoft,
      bgSubtle: Color.lerp(bgSubtle, other.bgSubtle, t) ?? bgSubtle,
      border: Color.lerp(border, other.border, t) ?? border,
      borderStrong: Color.lerp(borderStrong, other.borderStrong, t) ?? borderStrong,
      highContrastActive: t < 0.5 ? highContrastActive : other.highContrastActive,
    );
  }
}

class AarogyaTheme {
  static ThemeData build({required bool highContrast, required bool seniorMode}) {
    final semantic = highContrast
        ? AarogyaSemanticColors.highContrastPalette
        : AarogyaSemanticColors.standard;
    final canvas = highContrast ? Colors.white : AarogyaTokens.bgCanvas;
    final cardBg = Colors.white;
    final textPrimary = highContrast ? Colors.black : AarogyaTokens.textPrimary;
    final textSecondary = highContrast ? const Color(0xFF0F172A) : AarogyaTokens.textSecondary;
    final minTouch = seniorMode ? const Size(54, 54) : const Size(48, 48);
    final double bodyFont = seniorMode ? 18.0 : 14.5;
    final double smallFont = seniorMode ? 16.0 : 12.5;

    final colorScheme = ColorScheme.fromSeed(
      seedColor: semantic.brandDark,
      brightness: Brightness.light,
      primary: semantic.brandDark,
      onPrimary: Colors.white,
      secondary: semantic.blue,
      onSecondary: Colors.white,
      error: semantic.dangerDark,
      onError: Colors.white,
      surface: canvas,
      onSurface: textPrimary,
    );

    return ThemeData(
      useMaterial3: true,
      materialTapTargetSize: MaterialTapTargetSize.padded,
      colorScheme: colorScheme,
      scaffoldBackgroundColor: canvas,
      extensions: <ThemeExtension<dynamic>>[semantic],
      cardTheme: CardThemeData(
        color: cardBg,
        elevation: 0,
        margin: EdgeInsets.zero,
        clipBehavior: Clip.antiAlias,
        shape: RoundedRectangleBorder(
          borderRadius: BorderRadius.circular(22),
          side: BorderSide(
            color: semantic.border,
            width: highContrast ? 2 : 1,
          ),
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: cardBg,
        foregroundColor: textPrimary,
        elevation: 0,
        scrolledUnderElevation: 1,
        centerTitle: false,
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: Colors.white,
        indicatorColor: semantic.brandSoft,
        elevation: 8,
        height: seniorMode ? 76 : 68,
        labelTextStyle: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return TextStyle(
            fontSize: seniorMode ? 14 : 12,
            fontWeight: selected ? FontWeight.w800 : FontWeight.w600,
            color: selected ? semantic.brandDark : textSecondary,
          );
        }),
        iconTheme: WidgetStateProperty.resolveWith((states) {
          final selected = states.contains(WidgetState.selected);
          return IconThemeData(
            color: selected ? semantic.brandDark : textSecondary,
          );
        }),
      ),
      navigationRailTheme: NavigationRailThemeData(
        backgroundColor: Colors.white,
        indicatorColor: semantic.brandSoft,
        selectedIconTheme: IconThemeData(color: semantic.brandDark),
        unselectedIconTheme: IconThemeData(color: textSecondary),
        selectedLabelTextStyle: TextStyle(
          fontSize: smallFont,
          fontWeight: FontWeight.w800,
          color: semantic.brandDark,
        ),
        unselectedLabelTextStyle: TextStyle(
          fontSize: smallFont,
          fontWeight: FontWeight.w600,
          color: textSecondary,
        ),
      ),
      listTileTheme: ListTileThemeData(
        minTileHeight: seniorMode ? 54 : 48,
      ),
      textTheme: TextTheme(
        headlineMedium: TextStyle(
          fontSize: seniorMode ? 26 : 22,
          fontWeight: FontWeight.w800,
          color: textPrimary,
          letterSpacing: -0.4,
        ),
        titleLarge: TextStyle(
          fontSize: seniorMode ? 22 : 18,
          fontWeight: FontWeight.w800,
          color: textPrimary,
          letterSpacing: -0.2,
        ),
        titleMedium: TextStyle(
          fontSize: seniorMode ? 20 : 16,
          fontWeight: FontWeight.w700,
          color: textPrimary,
        ),
        bodyMedium: TextStyle(
          fontSize: bodyFont,
          color: textPrimary,
          height: 1.4,
        ),
        bodySmall: TextStyle(
          fontSize: smallFont,
          color: textSecondary,
          height: 1.35,
        ),
      ),
      elevatedButtonTheme: ElevatedButtonThemeData(
        style: ElevatedButton.styleFrom(
          minimumSize: minTouch,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: minTouch,
          backgroundColor: semantic.brandDark,
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: minTouch,
          foregroundColor: textPrimary,
          side: BorderSide(color: semantic.borderStrong, width: highContrast ? 2 : 1.3),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(16)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: minTouch,
          foregroundColor: semantic.brandDark,
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: minTouch),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: highContrast ? Colors.white : const Color(0xFFF8FAFC),
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: semantic.borderStrong),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: semantic.borderStrong, width: highContrast ? 1.8 : 1.2),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(16),
          borderSide: BorderSide(color: semantic.brandDark, width: 2.2),
        ),
      ),
      chipTheme: ChipThemeData(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
        backgroundColor: Colors.white,
        selectedColor: semantic.brandSoft,
        side: BorderSide(color: semantic.borderStrong, width: highContrast ? 1.6 : 1),
        padding: EdgeInsets.symmetric(
          horizontal: 12,
          vertical: seniorMode ? 12 : 10,
        ),
        labelStyle: TextStyle(
          fontSize: smallFont,
          fontWeight: FontWeight.w700,
          color: textPrimary,
        ),
      ),
      dividerColor: semantic.border,
    );
  }
}
