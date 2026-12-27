import 'package:material_ui/material_ui.dart';

/// The DandoEv palette (same as the finance app and the design file), light and dark.
/// Read it in widgets with `context.colors`.
@immutable
class AppColors extends ThemeExtension<AppColors> {
  const AppColors({
    required this.paper,
    required this.surface,
    required this.stone,
    required this.line,
    required this.lineSoft,
    required this.ink,
    required this.ink2,
    required this.caption,
    required this.brand,
    required this.brandOnSurface,
    required this.primaryButton,
    required this.tint,
    required this.charging,
    required this.pos,
    required this.posTint,
    required this.warn,
    required this.warnTint,
    required this.crit,
    required this.critTint,
    required this.scan,
    required this.isDark,
  });

  final Color paper; // screen background
  final Color surface; // cards, sheets, inputs
  final Color stone; // neutral chips, empty meter steps
  final Color line; // card borders
  final Color lineSoft; // rows inside cards
  final Color ink; // main text
  final Color ink2; // secondary text
  final Color caption; // small labels
  final Color brand; // logo, brand marks
  final Color brandOnSurface; // links and icons in brand colour
  final Color primaryButton;
  final Color tint; // icon tiles, selected rows
  final Color charging; // packs charging in a cabinet
  final Color pos, posTint; // good: online, ready
  final Color warn, warnTint; // attention: waiting, stale, low-ish charge
  final Color crit, critTint; // critical: low charge, faults
  final Color scan; // the camera screen during a swap
  final bool isDark;

  static const light = AppColors(
    paper: Color(0xFFF6F5F2),
    surface: Color(0xFFFFFFFF),
    stone: Color(0xFFECEAE5),
    line: Color(0xFFE4E2DC),
    lineSoft: Color(0xFFEFEDE8),
    ink: Color(0xFF15162B),
    ink2: Color(0xFF5E5E6E),
    caption: Color(0xFF6E6E7C),
    brand: Color(0xFF2E3192),
    brandOnSurface: Color(0xFF2E3192),
    primaryButton: Color(0xFF2E3192),
    tint: Color(0xFFEEEEFA),
    charging: Color(0xFFC7C8EC),
    pos: Color(0xFF1E8E5E),
    posTint: Color(0xFFE5F3EB),
    warn: Color(0xFFA86A12),
    warnTint: Color(0xFFFBF0DA),
    crit: Color(0xFFC2412D),
    critTint: Color(0xFFFBE8E4),
    scan: Color(0xFF15162B),
    isDark: false,
  );

  static const dark = AppColors(
    paper: Color(0xFF121214),
    surface: Color(0xFF1C1C1F),
    stone: Color(0xFF26262A),
    line: Color(0xFF2E2E33),
    lineSoft: Color(0xFF2A2A2F),
    ink: Color(0xFFF3F3F7),
    ink2: Color(0xFFA6A6AE),
    caption: Color(0xFF8E8E99),
    brand: Color(0xFF5458E0),
    brandOnSurface: Color(0xFF9A9DF7),
    primaryButton: Color(0xFF5458E0),
    tint: Color(0xFF23264F),
    charging: Color(0xFF3B3E7A),
    pos: Color(0xFF4CC38A),
    posTint: Color(0xFF14301F),
    warn: Color(0xFFE3A64C),
    warnTint: Color(0xFF372A12),
    crit: Color(0xFFF07866),
    critTint: Color(0xFF3A1C18),
    scan: Color(0xFF0B0B0D),
    isDark: true,
  );

  /// My bike, and the bike panels on Bike information: deep navy with a bright blue light, in both themes.
  static const display = AppColors(
    paper: Color(0xFF011230),
    surface: Color(0xFF021A45),
    stone: Color(0xFF02215A),
    line: Color(0xFF0E2C63),
    lineSoft: Color(0xFF0E2C63),
    ink: Color(0xFFFFFFFF),
    ink2: Color(0xFFD3DDF2),
    caption: Color(0xFFA9B8D6),
    brand: Color(0xFF0057FE),
    brandOnSurface: Color(0xFF9CC6FF),
    primaryButton: Color(0xFF0057FE),
    tint: Color(0xFF0139B4),
    charging: Color(0xFF1C4FB0),
    pos: Color(0xFF08E36D),
    posTint: Color(0xFF05361F),
    warn: Color(0xFFFFB400),
    warnTint: Color(0xFF483001),
    crit: Color(0xFFFE7B72),
    critTint: Color(0xFF560A0E),
    scan: Color(0xFF0B0B0D),
    isDark: true,
  );

  /// The light behind the bike and the empty part of its charge ring, on [display].
  static const glow = Color(0xFF004CEC), ringTrack = Color(0xFF0B58E1);

  @override
  AppColors copyWith() => this;

  @override
  AppColors lerp(ThemeExtension<AppColors>? other, double t) {
    if (other is! AppColors) return this;
    Color l(Color a, Color b) => Color.lerp(a, b, t)!;
    return AppColors(
      paper: l(paper, other.paper),
      surface: l(surface, other.surface),
      stone: l(stone, other.stone),
      line: l(line, other.line),
      lineSoft: l(lineSoft, other.lineSoft),
      ink: l(ink, other.ink),
      ink2: l(ink2, other.ink2),
      caption: l(caption, other.caption),
      brand: l(brand, other.brand),
      brandOnSurface: l(brandOnSurface, other.brandOnSurface),
      primaryButton: l(primaryButton, other.primaryButton),
      tint: l(tint, other.tint),
      charging: l(charging, other.charging),
      pos: l(pos, other.pos),
      posTint: l(posTint, other.posTint),
      warn: l(warn, other.warn),
      warnTint: l(warnTint, other.warnTint),
      crit: l(crit, other.crit),
      critTint: l(critTint, other.critTint),
      scan: l(scan, other.scan),
      isDark: t < 0.5 ? isDark : other.isDark,
    );
  }
}

extension AppColorsX on BuildContext {
  AppColors get colors => Theme.of(this).extension<AppColors>()!;
}
