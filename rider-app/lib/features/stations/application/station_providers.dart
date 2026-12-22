import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/station_models.dart';

/// Nearby stations, nearest first. Refreshed every 2 minutes while shown.
final stationsProvider = FutureProvider.autoDispose<List<Station>>((ref) async {
  final timer = Timer(const Duration(minutes: 2), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/stations');
  return (j['stations'] as List).map((s) => Station.fromJson(s as Map<String, dynamic>)).toList();
});

/// One station with its doors and the price for this rider's current charge.
final stationProvider = FutureProvider.autoDispose.family<Station, String>((ref, id) async {
  final timer = Timer(const Duration(seconds: 30), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/stations/$id');
  return Station.fromJson(j);
});
