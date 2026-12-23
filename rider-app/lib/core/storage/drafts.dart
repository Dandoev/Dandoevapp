import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// What the rider was typing, kept if the phone closes the app in the background
/// (e.g. while they're at the cabinet with the camera open). Never used for codes or secrets.
/// Drafts expire after a day.
class Drafts {
  Drafts(this._prefs);
  final SharedPreferences _prefs;
  static const _maxAge = Duration(hours: 24);

  String? read(String key) {
    final raw = _prefs.getString('draft:$key');
    if (raw == null) return null;
    final m = jsonDecode(raw) as Map<String, dynamic>;
    final at = DateTime.fromMillisecondsSinceEpoch(m['at'] as int);
    if (DateTime.now().difference(at) > _maxAge) {
      _prefs.remove('draft:$key');
      return null;
    }
    return m['v'] as String?;
  }

  Future<void> write(String key, String value) =>
      _prefs.setString('draft:$key', jsonEncode({'at': DateTime.now().millisecondsSinceEpoch, 'v': value}));

  Future<void> clear(String key) => _prefs.remove('draft:$key');

  /// Whether this phone has seen the first-run walkthrough. Not a draft: kept after sign-out.
  bool get introSeen => _prefs.getBool('intro_seen') ?? false;
  Future<void> markIntroSeen() => _prefs.setBool('intro_seen', true);

  /// On sign-out nothing from the session stays on the phone.
  Future<void> clearAll() async {
    for (final k in _prefs.getKeys().where((k) => k.startsWith('draft:'))) {
      await _prefs.remove(k);
    }
  }
}

/// Overridden in main() once SharedPreferences has loaded.
final draftsProvider = Provider<Drafts>((ref) => throw UnimplementedError('draftsProvider is set in main()'));
