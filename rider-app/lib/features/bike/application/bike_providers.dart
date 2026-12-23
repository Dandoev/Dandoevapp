import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/bike_models.dart';

/// The rider's bike, refreshed every 60 s while a screen shows it.
/// (every 20 s while the bike is moving, so the speed keeps up). Kind to their data plan.
final bikeStatusProvider = FutureProvider.autoDispose<BikeStatus>((ref) async {
  Timer? timer;
  ref.onDispose(() => timer?.cancel());
  void refreshIn(int seconds) {
    timer?.cancel();
    if (ref.mounted) timer = Timer(Duration(seconds: seconds), ref.invalidateSelf);
  }

  refreshIn(60); // also retries after a failed load
  final j = await ref.watch(apiClientProvider).get('/api/rider/bike');
  final bike = BikeStatus.fromJson(j);
  refreshIn((bike.speedKmh ?? 0) > 0 ? 20 : 60);
  return bike;
});
