import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';

/// The rider's session token, kept in the Keychain / Android Keystore.
/// The chassis number is never stored here: after sign-in the token alone identifies the bike.
class SessionStore {
  SessionStore([FlutterSecureStorage? storage]) : _s = storage ?? const FlutterSecureStorage();
  final FlutterSecureStorage _s;

  static const _tokenKey = 'rider_session_token';
  String? _cached;

  Future<String?> token() async => _cached ??= await _s.read(key: _tokenKey);

  Future<void> save(String token) async {
    _cached = token;
    await _s.write(key: _tokenKey, value: token);
  }

  Future<void> clear() async {
    _cached = null;
    await _s.delete(key: _tokenKey);
  }
}

final sessionStoreProvider = Provider<SessionStore>((ref) => SessionStore());
