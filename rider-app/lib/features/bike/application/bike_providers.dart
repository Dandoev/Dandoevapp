import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/bike_models.dart';

/// The rider's bike, refreshed every 60 s while a screen shows it.
/// The bike reports every 10 s while unlocked; a minute is fresh enough for riders
/// and kind to their data plan.
final bikeStatusProvider = FutureProvider.autoDispose<BikeStatus>((ref) async {
  final timer = Timer(const Duration(seconds: 60), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/bike');
  return BikeStatus.fromJson(j);
});
