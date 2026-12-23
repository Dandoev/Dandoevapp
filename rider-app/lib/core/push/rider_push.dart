import 'dart:async';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../features/alerts/presentation/alerts_screen.dart';
import '../../features/auth/application/auth_controller.dart';
import '../network/api_client.dart';
import '../router/app_router.dart';
import 'firebase_options.dart';

/// Shows in-app messages from outside a screen (a push that arrives while the app is open).
final rootMessengerKey = GlobalKey<ScaffoldMessengerState>();

/// Android only (see MainActivity.kt): posts a notification while the app is open, and
/// calls back "openAlerts" when it's tapped.
const _androidNotify = MethodChannel('com.dandoev.rider/notify');

/// Starts Firebase. Returns false (and push stays off) where there is no Firebase
/// app for the platform, or it can't start (tests, desktop).
Future<bool> initFirebase() async {
  final options = RiderFirebaseOptions.currentPlatform;
  if (options == null) return false;
  try {
    if (Firebase.apps.isEmpty) await Firebase.initializeApp(options: options);
    return true;
  } catch (e) {
    debugPrint('Firebase did not start: $e');
    return false;
  }
}

/// Push notifications for rider alerts (road hazards near the bike, bike moved while
/// parked, swap receipts). The backend sends them; see src/lib/ops/rider-push.ts.
///
/// Android: FCM token. iPhone: the APNs device token, sent straight to Apple by the
/// backend with the Rider app's bundle ID ("apns-sandbox" for debug builds).
class RiderPush {
  RiderPush(this._ref);
  final Ref _ref;
  bool _started = false;
  String? _sentToken;

  bool get _available => Firebase.apps.isNotEmpty;

  /// Call once after [initFirebase]. Registers whenever the rider is signed in.
  Future<void> start() async {
    if (_started || !_available) return;
    _started = true;
    final fm = FirebaseMessaging.instance;

    // iPhone: show the banner even with the app open (Android shows the in-app bar below).
    await fm.setForegroundNotificationPresentationOptions(alert: true, badge: true, sound: true);
    FirebaseMessaging.onMessage.listen(_onForeground);
    if (defaultTargetPlatform == TargetPlatform.android) {
      _androidNotify.setMethodCallHandler((call) async {
        if (call.method == 'openAlerts') _openAlerts();
      });
    }
    FirebaseMessaging.onMessageOpenedApp.listen((_) => _openAlerts());
    // The backend sends with the FCM registration token (HTTP v1 "token"). The newer
    // register()/onRegistered API is for installation-ID sends, off by default; keep tokens.
    // ignore: deprecated_member_use
    fm.onTokenRefresh.listen((_) => _register(force: true));

    _ref.listen<AuthState>(authProvider, (prev, next) {
      if (next.status == AuthStatus.signedIn && prev?.status != AuthStatus.signedIn) unawaited(_register(force: true));
      if (next.status == AuthStatus.signedOut) _sentToken = null;
    }, fireImmediately: true);

    // Opened from a notification while the app was closed.
    final initial = await fm.getInitialMessage();
    if (initial != null) _openAlerts();
  }

  Future<void> _register({bool force = false}) async {
    if (_ref.read(authProvider).status != AuthStatus.signedIn) return;
    try {
      final fm = FirebaseMessaging.instance;
      final perm = await fm.requestPermission(alert: true, badge: true, sound: true);
      if (perm.authorizationStatus == AuthorizationStatus.denied) return;

      String? token;
      final String platform;
      if (defaultTargetPlatform == TargetPlatform.iOS) {
        platform = kDebugMode ? 'apns-sandbox' : 'apns';
        // Apple hands the token over shortly after permission is granted.
        for (var i = 0; i < 10 && token == null; i++) {
          token = await fm.getAPNSToken();
          if (token == null) await Future<void>.delayed(const Duration(seconds: 1));
        }
      } else {
        platform = 'fcm';
        // ignore: deprecated_member_use
        token = await fm.getToken();
      }
      if (token == null || (!force && token == _sentToken)) return;
      await _ref.read(apiClientProvider).post('/api/rider/push-token', {'token': token, 'platform': platform});
      _sentToken = token;
    } catch (e) {
      // No push this time (offline, permission pending); tried again on the next sign-in or token change.
      debugPrint('Push registration skipped: $e');
    }
  }

  /// A push that arrives while the app is open. iPhone shows the banner itself
  /// (setForegroundNotificationPresentationOptions); Android needs the app to post it.
  Future<void> _onForeground(RemoteMessage m) async {
    _ref.invalidate(alertsProvider);
    if (defaultTargetPlatform != TargetPlatform.android) return;
    final title = m.notification?.title ?? 'New alert';
    final body = m.notification?.body;
    try {
      final shown = await _androidNotify.invokeMethod<bool>('show', {'title': title, 'body': body ?? ''});
      if (shown == true) return;
    } catch (_) {
      // Fall back to the in-app bar.
    }
    // Notifications are off for the app: tell the rider inside the app instead.
    rootMessengerKey.currentState?.showSnackBar(SnackBar(
      content: Text(body == null ? title : '$title. $body'),
      duration: const Duration(seconds: 6),
      action: SnackBarAction(label: 'View', onPressed: _openAlerts),
    ));
  }

  void _openAlerts() {
    _ref.invalidate(alertsProvider);
    _ref.read(routerProvider).go('/alerts');
  }
}

final riderPushProvider = Provider<RiderPush>((ref) => RiderPush(ref));
