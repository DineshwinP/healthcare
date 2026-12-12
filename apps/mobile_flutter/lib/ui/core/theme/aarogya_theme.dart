import 'package:material_ui/material_ui.dart';

class AarogyaTokens {
  AarogyaTokens._();

  static const Color bgStudio = Color(0xFFEEF3F7);
  static const Color bgCanvas = Color(0xFFF6F9FC);
  static const Color bgCard = Color(0xFFFFFFFF);
  static const Color bgSubtle = Color(0xFFEFF4F8);

  static const Color textPrimary = Color(0xFF0F172A);
  static const Color textSecondary = Color(0xFF475569);
  static const Color textMuted = Color(0xFF475569);

  static const Color brand = Color(0xFF0B6E6E);
  static const Color brandDark = Color(0xFF075353);
  static const Color brandSoft = Color(0xFFE6F4F4);

  static const Color blue = Color(0xFF1D4ED8);
  static const Color blueSoft = Color(0xFFEFF6FF);

  static const Color success = Color(0xFF047857);
  static const Color successSoft = Color(0xFFECFDF5);

  static const Color amber = Color(0xFF92400E);
  static const Color amberSoft = Color(0xFFFFFBEB);
  static const Color amberBorder = Color(0xFFB45309);

  static const Color danger = Color(0xFFB91C1C);
  static const Color dangerDark = Color(0xFF991B1B);
  static const Color dangerSoft = Color(0xFFFEF2F2);

  static const Color purple = Color(0xFF6D28D9);
  static const Color purpleSoft = Color(0xFFF5F3FF);

  // >=3:1 non-text contrast against #FFFFFF and #EFF4F8
  static const Color border = Color(0xFF64748B);
  static const Color borderStrong = Color(0xFF334155);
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
    required this.successSoft,
    required this.amber,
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
  final Color successSoft;
  final Color amber;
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
    successSoft: AarogyaTokens.successSoft,
    amber: AarogyaTokens.amber,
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
    success: Color(0xFF064E3B),
    successSoft: Color(0xFFD1FAE5),
    amber: Color(0xFF78350F),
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
    Color? successSoft,
    Color? amber,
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
      successSoft: successSoft ?? this.successSoft,
      amber: amber ?? this.amber,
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
      successSoft: Color.lerp(successSoft, other.successSoft, t) ?? successSoft,
      amber: Color.lerp(amber, other.amber, t) ?? amber,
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
      seedColor: semantic.brand,
      brightness: Brightness.light,
      primary: semantic.brand,
      onPrimary: Colors.white,
      secondary: semantic.blue,
      onSecondary: Colors.white,
      error: semantic.danger,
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
          borderRadius: BorderRadius.circular(20),
          side: BorderSide(color: semantic.border, width: highContrast ? 2 : 1),
        ),
      ),
      appBarTheme: AppBarTheme(
        backgroundColor: cardBg,
        foregroundColor: textPrimary,
        elevation: 0,
        scrolledUnderElevation: 1,
        centerTitle: false,
      ),
      listTileTheme: ListTileThemeData(
        minTileHeight: seniorMode ? 54 : 48,
      ),
      textTheme: TextTheme(
        headlineMedium: TextStyle(
          fontSize: seniorMode ? 26 : 22,
          fontWeight: FontWeight.w800,
          color: textPrimary,
          letterSpacing: -0.3,
        ),
        titleLarge: TextStyle(
          fontSize: seniorMode ? 22 : 18,
          fontWeight: FontWeight.w800,
          color: textPrimary,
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
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      filledButtonTheme: FilledButtonThemeData(
        style: FilledButton.styleFrom(
          minimumSize: minTouch,
          backgroundColor: semantic.brand,
          foregroundColor: Colors.white,
          padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      outlinedButtonTheme: OutlinedButtonThemeData(
        style: OutlinedButton.styleFrom(
          minimumSize: minTouch,
          foregroundColor: textPrimary,
          side: BorderSide(color: semantic.borderStrong, width: highContrast ? 2 : 1.3),
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 12),
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      textButtonTheme: TextButtonThemeData(
        style: TextButton.styleFrom(
          minimumSize: minTouch,
          textStyle: TextStyle(fontWeight: FontWeight.w700, fontSize: bodyFont),
        ),
      ),
      iconButtonTheme: IconButtonThemeData(
        style: IconButton.styleFrom(minimumSize: minTouch),
      ),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: highContrast ? Colors.white : semantic.bgSubtle,
        contentPadding: const EdgeInsets.symmetric(horizontal: 14, vertical: 14),
        border: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.borderStrong),
        ),
        enabledBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.border, width: highContrast ? 1.8 : 1.2),
        ),
        focusedBorder: OutlineInputBorder(
          borderRadius: BorderRadius.circular(14),
          borderSide: BorderSide(color: semantic.brand, width: 2.2),
        ),
      ),
      chipTheme: ChipThemeData(
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
        side: BorderSide(color: semantic.border, width: highContrast ? 1.6 : 1),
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
