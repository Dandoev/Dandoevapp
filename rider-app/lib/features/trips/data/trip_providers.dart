import 'dart:typed_data';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import 'trip_models.dart';

/// The week so far and the rider's rides, newest first; older ones load on request.
class TripsController extends AsyncNotifier<TripSummary> {
  @override
  Future<TripSummary> build() async => TripSummary.fromJson(await ref.watch(apiClientProvider).get('/api/rider/trips'));

  Future<void> loadMore() async {
    final now = state.value;
    if (now == null || !now.more || now.trips.isEmpty) return;
    final j = await ref.read(apiClientProvider).get('/api/rider/trips', query: {'before': now.trips.last.startedAt.toUtc().toIso8601String()});
    final next = TripSummary.fromJson(j);
    if (ref.mounted) state = AsyncData(now.withOlder(next));
  }
}

final tripsProvider = AsyncNotifierProvider.autoDispose<TripsController, TripSummary>(TripsController.new);

final tripProvider = FutureProvider.autoDispose.family<TripDetail, String>((ref, id) async => TripDetail.fromJson(await ref.watch(apiClientProvider).get('/api/rider/trips/$id')));

/// The small map of a ride. A finished ride never changes, so once fetched it's kept while the app is open.
final rideMapProvider = FutureProvider.autoDispose.family<Uint8List?, ({String id, bool dark})>((ref, ride) async {
  final png = await ref.watch(apiClientProvider).picture('/api/rider/trips/${ride.id}/map', query: {if (ride.dark) 'dark': '1'});
  if (png != null && ref.mounted) ref.keepAlive();
  return png;
});

/// A month of rides; null is the current month.
final rideHistoryProvider = FutureProvider.autoDispose.family<RideHistory, String?>((ref, month) async =>
    RideHistory.fromJson(await ref.watch(apiClientProvider).get('/api/rider/trips/history', query: {'month': ?month})));
