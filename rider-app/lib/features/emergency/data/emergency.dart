import 'dart:convert';

import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';

import '../../../core/network/api_client.dart';
import '../../../core/settings/app_prefs.dart';
import '../../bike/application/bike_providers.dart';

class OpenEmergency {
  OpenEmergency.fromJson(Map<String, dynamic> j)
      : source = j['source'] as String,
        status = j['status'] as String,
        at = DateTime.parse(j['at'] as String),
        contactTold = j['contactTold'] == true,
        teamTold = j['teamTold'] == true;
  final String source; // sos | fall
  final String status; // asking | active
  final DateTime at;
  final bool contactTold;

  /// The DandoEv admins were texted. Without it the request is still logged for them.
  final bool teamTold;

  /// The bike fell and we're waiting for the rider to say they're OK.
  bool get asking => status == 'asking';
}

class EmergencyInfo {
  const EmergencyInfo({this.contactName, this.contactPhone, this.tellOnFall = true, this.open});
  factory EmergencyInfo.fromJson(Map<String, dynamic> j) => EmergencyInfo(
        contactName: (j['contact'] as Map?)?['name'] as String?,
        contactPhone: (j['contact'] as Map?)?['phone'] as String?,
        tellOnFall: j['tellOnFall'] != false,
        open: j['open'] == null ? null : OpenEmergency.fromJson(j['open'] as Map<String, dynamic>),
      );
  final String? contactName, contactPhone;
  final bool tellOnFall;
  final OpenEmergency? open;

  bool get hasContact => contactPhone != null;
}

/// Kept on the phone so the contact can still be called or texted with no internet.
/// Removed at sign-out (see AuthController).
const emergencyContactKey = 'emergency_contact';

class EmergencyController extends AsyncNotifier<EmergencyInfo> {
  @override
  Future<EmergencyInfo> build() async {
    final api = ref.watch(apiClientProvider);
    try {
      return _keep(await api.get('/api/rider/emergency'));
    } on ApiException {
      final saved = ref.read(appPrefsProvider)?.getString(emergencyContactKey);
      return saved == null ? const EmergencyInfo() : EmergencyInfo.fromJson(jsonDecode(saved) as Map<String, dynamic>);
    }
  }

  EmergencyInfo _keep(Map<String, dynamic> j) {
    ref.read(appPrefsProvider)?.setString(emergencyContactKey, jsonEncode({'contact': j['contact'], 'tellOnFall': j['tellOnFall']}));
    return EmergencyInfo.fromJson(j);
  }

  Future<void> _do(Future<Map<String, dynamic>> request) async {
    final j = await request;
    if (!ref.mounted) return;
    state = AsyncData(_keep(j));
    ref.invalidate(bikeStatusProvider);
  }

  Future<void> sendForHelp(({double lat, double lng})? at) => _do(ref.read(apiClientProvider).post('/api/rider/emergency', {'lat': ?at?.lat, 'lng': ?at?.lng}));
  Future<void> imOk() => _do(ref.read(apiClientProvider).post('/api/rider/emergency/safe', const {}));
  Future<void> saveContact(String name, String phone, {required bool tellOnFall}) =>
      _do(ref.read(apiClientProvider).post('/api/rider/emergency/contact', {'name': name, 'phone': phone, 'tellOnFall': tellOnFall}));
  Future<void> removeContact() => _do(ref.read(apiClientProvider).delete('/api/rider/emergency/contact'));
}

final emergencyProvider = AsyncNotifierProvider.autoDispose<EmergencyController, EmergencyInfo>(EmergencyController.new);

/// Where the phone is, quickly: help matters more than a perfect fix. Null when it can't say
/// (the server then uses the bike's position). Never holds up a call for help: an unanswered
/// permission question counts as "can't say".
Future<({double lat, double lng})?> phonePosition() => _position().timeout(const Duration(seconds: 8), onTimeout: () => null);

Future<({double lat, double lng})?> _position() async {
  try {
    var perm = await Geolocator.checkPermission();
    if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
    if (perm != LocationPermission.always && perm != LocationPermission.whileInUse) return null;
    try {
      final p = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(timeLimit: Duration(seconds: 6)));
      return (lat: p.latitude, lng: p.longitude);
    } catch (_) {
      final p = await Geolocator.getLastKnownPosition();
      if (p == null || DateTime.now().difference(p.timestamp).inMinutes > 5) return null;
      return (lat: p.latitude, lng: p.longitude);
    }
  } catch (_) {
    return null;
  }
}
