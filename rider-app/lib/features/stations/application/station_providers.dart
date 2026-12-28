import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/station_models.dart';

/// Nearby stations, nearest first, and what a swap costs this rider now.
/// Refreshed every minute while shown.
final stationListProvider = FutureProvider.autoDispose<StationList>((ref) async {
  final timer = Timer(const Duration(minutes: 1), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return StationList.fromJson(await ref.watch(apiClientProvider).get('/api/rider/stations'));
});

/// Just the stations, for the map.
final stationsProvider = FutureProvider.autoDispose<List<Station>>((ref) async => (await ref.watch(stationListProvider.future)).stations);

/// One station with its doors and the price for this rider's current charge.
final stationProvider = FutureProvider.autoDispose.family<Station, String>((ref, id) async {
  final timer = Timer(const Duration(seconds: 30), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/stations/$id');
  return Station.fromJson(j);
});

/// The station whose cabinet has this code on it. Throws an [ApiException] the rider can read.
Future<Station> stationByCode(ApiClient api, String code) async =>
    Station.fromJson(await api.get('/api/rider/stations/by-code', query: {'code': code}));
