import 'package:cupertino_ui/cupertino_ui.dart' show CupertinoPageTransitionsBuilder;
import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';

import 'app_colors.dart';

/// Type scale from the style guide. Numbers use tabular figures so they don't jump.
abstract final class AppText {
  static const family = 'InterTight';
  static const _tabular = [FontFeature.tabularFigures()];

  /// The big charge figure on My bike (72 / 600).
  static const figure = TextStyle(fontFamily: family, fontSize: 72, height: 0.95, fontWeight: FontWeight.w600, letterSpacing: -3.2, fontFeatures: _tabular);
  /// Screen titles (28–32 / 600).
  static const title = TextStyle(fontFamily: family, fontSize: 30, height: 1.12, fontWeight: FontWeight.w600, letterSpacing: -0.7);
  /// Section and card headings (15–20 / 600).
  static const heading = TextStyle(fontFamily: family, fontSize: 17, height: 1.3, fontWeight: FontWeight.w600);
  /// Body text (15–16 / 400).
  static const body = TextStyle(fontFamily: family, fontSize: 16, height: 1.5, fontWeight: FontWeight.w400);
  /// Row labels and values (14–15).
  static const row = TextStyle(fontFamily: family, fontSize: 15, height: 1.35, fontWeight: FontWeight.w500, fontFeatures: _tabular);
  /// Small labels (12–13).
  static const caption = TextStyle(fontFamily: family, fontSize: 13, height: 1.4, fontWeight: FontWeight.w400);
  /// Numbers in stats and prices.
  static const number = TextStyle(fontFamily: family, fontSize: 24, fontWeight: FontWeight.w600, letterSpacing: -0.5, fontFeatures: _tabular);
}

/// Corner radii from the style guide.
abstract final class AppRadius {
  static const small = 10.0;
  static const field = 14.0;
  static const button = 16.0;
  static const card = 20.0;
  static const hero = 24.0;
}

/// Motion from the style guide: quiet, short, and off when the phone asks for reduced motion.
abstract final class AppMotion {
  static const enter = Duration(milliseconds: 420);
  static const state = Duration(milliseconds: 180);
  static const pulse = Duration(milliseconds: 1800);
  static const curve = Cubic(0.2, 0.7, 0.2, 1);

  static bool reduced(BuildContext context) => MediaQuery.of(context).disableAnimations;
}

abstract final class AppTheme {
  static ThemeData light() => _build(AppColors.light, Brightness.light);
  static ThemeData dark() => _build(AppColors.dark, Brightness.dark);

  /// My bike and the tab bar under it: the same in light and dark.
  static final ThemeData display = () {
    const c = AppColors.display;
    final t = _build(c, Brightness.dark);
    return t.copyWith(
      navigationBarTheme: t.navigationBarTheme.copyWith(
        backgroundColor: c.paper,
        labelTextStyle: WidgetStateProperty.resolveWith((s) => AppText.caption.copyWith(fontSize: 12, fontWeight: s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500, color: c.ink)),
        iconTheme: const WidgetStatePropertyAll(IconThemeData(color: Color(0xFFFFFFFF))),
      ),
    );
  }();

  static ThemeData _build(AppColors c, Brightness b) {
    final base = ThemeData(brightness: b, useMaterial3: true, fontFamily: AppText.family);
    return base.copyWith(
      extensions: [c],
      scaffoldBackgroundColor: c.paper,
      colorScheme: ColorScheme.fromSeed(seedColor: c.brand, brightness: b).copyWith(
        primary: c.primaryButton,
        onPrimary: Colors.white,
        surface: c.surface,
        onSurface: c.ink,
        error: c.crit,
      ),
      textTheme: base.textTheme.apply(bodyColor: c.ink, displayColor: c.ink, fontFamily: AppText.family),
      appBarTheme: AppBarTheme(
        backgroundColor: c.paper,
        foregroundColor: c.ink,
        elevation: 0,
        scrolledUnderElevation: 0,
        // Same weight as the rest of the app's headings (Material's default is a thin 22).
        titleTextStyle: AppText.heading.copyWith(fontSize: 20, color: c.ink),
        systemOverlayStyle: c.isDark ? SystemUiOverlayStyle.light : SystemUiOverlayStyle.dark,
      ),
      dividerTheme: DividerThemeData(color: c.lineSoft, thickness: 1, space: 1),
      inputDecorationTheme: InputDecorationTheme(
        filled: true,
        fillColor: c.surface,
        contentPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 16),
        hintStyle: AppText.row.copyWith(color: c.caption, fontWeight: FontWeight.w400),
        enabledBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.field), borderSide: BorderSide(color: c.line)),
        focusedBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.field), borderSide: BorderSide(color: c.brandOnSurface, width: 1.5)),
        errorBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.field), borderSide: BorderSide(color: c.crit)),
        focusedErrorBorder: OutlineInputBorder(borderRadius: BorderRadius.circular(AppRadius.field), borderSide: BorderSide(color: c.crit, width: 1.5)),
      ),
      navigationBarTheme: NavigationBarThemeData(
        backgroundColor: c.surface,
        indicatorColor: c.tint,
        surfaceTintColor: Colors.transparent,
        labelTextStyle: WidgetStateProperty.resolveWith((s) => AppText.caption.copyWith(
              fontSize: 11,
              fontWeight: s.contains(WidgetState.selected) ? FontWeight.w600 : FontWeight.w500,
              color: s.contains(WidgetState.selected) ? c.brandOnSurface : c.caption,
            )),
        iconTheme: WidgetStateProperty.resolveWith((s) => IconThemeData(color: s.contains(WidgetState.selected) ? c.brandOnSurface : c.caption)),
      ),
      pageTransitionsTheme: const PageTransitionsTheme(builders: {
        TargetPlatform.android: FadeForwardsPageTransitionsBuilder(),
        TargetPlatform.iOS: CupertinoPageTransitionsBuilder(),
      }),
    );
  }
}
