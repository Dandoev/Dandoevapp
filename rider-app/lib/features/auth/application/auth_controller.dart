import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/settings/app_prefs.dart';
import '../../../core/storage/drafts.dart';
import '../../../core/storage/session_store.dart';
import '../../bike/data/bike_models.dart';
import '../../emergency/data/emergency.dart' show emergencyContactKey;
import '../data/auth_api.dart';

enum AuthStatus { restoring, signedOut, codeSent, signedIn }

class AuthState {
  const AuthState(this.status, {this.chassis, this.phone, this.requestId, this.maskedPhone, this.bike});
  final AuthStatus status;
  /// What the rider signed in with: one or the other.
  final String? chassis, phone;
  final String? requestId, maskedPhone;
  /// Set right after sign-in, for the "This is your bike" screen.
  final BikeStatus? bike;
}

/// Who is signed in. The router redirects on [AuthStatus].
class AuthController extends Notifier<AuthState> {
  @override
  AuthState build() {
    _restore();
    return const AuthState(AuthStatus.restoring);
  }

  Future<void> _restore() async {
    final token = await ref.read(sessionStoreProvider).token();
    state = AuthState(token == null ? AuthStatus.signedOut : AuthStatus.signedIn);
  }

  /// Step 1: chassis number → a code is texted to the phone on file.
  Future<void> start(String chassis) async {
    final r = await ref.read(authApiProvider).start(chassis);
    state = AuthState(AuthStatus.codeSent, chassis: chassis, requestId: r.requestId, maskedPhone: r.maskedPhone);
  }

  /// Step 1 with the phone number on the account instead.
  Future<void> startWithPhone(String phone) async {
    final r = await ref.read(authApiProvider).startWithPhone(phone);
    state = AuthState(AuthStatus.codeSent, phone: phone, requestId: r.requestId, maskedPhone: r.maskedPhone);
  }

  /// Step 2: the 6-digit code → session saved, bike bound to this account.
  Future<void> verify(String code) async {
    final requestId = state.requestId;
    if (requestId == null) throw StateError('Start sign-in first');
    final r = await ref.read(authApiProvider).verify(requestId, code);
    await ref.read(sessionStoreProvider).save(r.token);
    await ref.read(draftsProvider).clear('chassis');
    state = AuthState(AuthStatus.signedIn, bike: r.bike);
  }

  /// Back from the code screen to change the chassis number.
  void restart() => state = const AuthState(AuthStatus.signedOut);

  /// [remote] false when the server already ended the session (a 401), so we don't call it again.
  Future<void> signOut({bool remote = true}) async {
    if (remote && state.status == AuthStatus.signedIn) {
      try {
        await ref.read(authApiProvider).signOut().timeout(const Duration(seconds: 5));
      } catch (_) {
        // Offline or already ended: sign out on the phone anyway.
      }
    }
    await ref.read(sessionStoreProvider).clear();
    await ref.read(draftsProvider).clearAll();
    await ref.read(appPrefsProvider)?.remove(emergencyContactKey);
    state = const AuthState(AuthStatus.signedOut);
  }
}

final authProvider = NotifierProvider<AuthController, AuthState>(AuthController.new);
