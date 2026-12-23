import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// This phone's own choices, kept after sign-out. Set in main() so the first frame is right;
/// without it (tests) choices last until the app closes.
final appPrefsProvider = Provider<SharedPreferences?>((ref) => null);

/// Light, dark, or the same as the phone.
class ThemeChoice extends Notifier<ThemeMode> {
  @override
  ThemeMode build() => ThemeMode.values.asNameMap()[ref.watch(appPrefsProvider)?.getString('theme')] ?? ThemeMode.system;

  void set(ThemeMode m) {
    state = m;
    ref.read(appPrefsProvider)?.setString('theme', m.name);
  }
}

final themeChoiceProvider = NotifierProvider<ThemeChoice, ThemeMode>(ThemeChoice.new);

/// Hides wallet amounts from people looking over the rider's shoulder.
class HideBalance extends Notifier<bool> {
  @override
  bool build() => ref.watch(appPrefsProvider)?.getBool('hide_balance') ?? false;

  void toggle() {
    state = !state;
    ref.read(appPrefsProvider)?.setBool('hide_balance', state);
  }
}

final hideBalanceProvider = NotifierProvider<HideBalance, bool>(HideBalance.new);
