import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../bike/data/bike_models.dart';

class SignInStart {
  SignInStart({required this.requestId, required this.maskedPhone});
  final String requestId, maskedPhone;
}

class SignInResult {
  SignInResult({required this.token, required this.bike, this.lockedOut});
  final String token;
  /// Why the rider is locked out for missed payments, or null.
  final String? lockedOut;
  final BikeStatus bike;
}

/// Sign-in with the chassis number + a code to the phone DandoEv already has (BRD REG-01–04).
/// The backend checks assignment, binding and eligibility, and never reveals another rider.
class AuthApi {
  AuthApi(this._api);
  final ApiClient _api;

  Future<SignInStart> start(String chassis) => _start({'chassis': chassis.trim().toUpperCase()});

  /// The server never says whether a number is a rider's: a wrong one just gets no text.
  Future<SignInStart> startWithPhone(String phone) => _start({'phone': phone.trim()});

  Future<SignInStart> _start(Map<String, String> who) async {
    final j = await _api.post('/api/rider/auth/start', who);
    return SignInStart(requestId: j['requestId'] as String, maskedPhone: j['maskedPhone'] as String);
  }

  Future<SignInResult> verify(String requestId, String code) async {
    final j = await _api.post('/api/rider/auth/verify', {'requestId': requestId, 'code': code});
    return SignInResult(token: j['token'] as String, bike: BikeStatus.fromJson(j['bike'] as Map<String, dynamic>), lockedOut: j['lockedOut'] as String?);
  }

  /// Ends this phone's session on the server too.
  Future<void> signOut() => _api.post('/api/rider/auth/sign-out', const {});
}

final authApiProvider = Provider<AuthApi>((ref) => AuthApi(ref.watch(apiClientProvider)));
