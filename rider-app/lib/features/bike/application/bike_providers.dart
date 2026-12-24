import 'dart:async';

import 'package:flutter/widgets.dart' show AppLifecycleListener, AppLifecycleState, WidgetsBinding;
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/bike_models.dart';

/// The rider's bike, live from the server: every 10 s while it's unlocked and online (the bike
/// itself reports about that often on the road), every 30 s otherwise. Stops while the app is in
/// the background and reads again the moment it comes back, to be kind to their data plan.
final bikeStatusProvider = FutureProvider.autoDispose<BikeStatus>((ref) async {
  Timer? timer;
  final app = AppLifecycleListener(onResume: ref.invalidateSelf);
  ref.onDispose(() {
    timer?.cancel();
    app.dispose();
  });
  void refreshIn(int seconds) {
    timer?.cancel();
    if (!ref.mounted) return;
    timer = Timer(Duration(seconds: seconds), () {
      final state = WidgetsBinding.instance.lifecycleState;
      if (state == null || state == AppLifecycleState.resumed || state == AppLifecycleState.inactive) ref.invalidateSelf();
    });
  }

  refreshIn(30); // also retries after a failed load
  final j = await ref.watch(apiClientProvider).get('/api/rider/bike');
  final bike = BikeStatus.fromJson(j);
  refreshIn(!bike.locked && bike.connection == Connection.live ? 10 : 30);
  return bike;
});
