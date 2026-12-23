import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

class RideMode {
  RideMode.fromJson(Map<String, dynamic> j) : id = j['id'] as int, name = j['name'] as String, limitKmh = (j['limitKmh'] as num?)?.round();
  final int id;
  final String name;
  final int? limitKmh;
}

class LiveRide {
  LiveRide.fromJson(Map<String, dynamic> j)
      : online = j['connection'] == 'live',
        lastSeenAt = j['lastSeenAt'] == null ? null : DateTime.parse(j['lastSeenAt'] as String),
        speedKmh = (j['speedKmh'] as num?)?.round(),
        chargePercent = j['chargePercent'] as int?,
        rangeKm = (j['rangeKm'] as num?)?.round(),
        locked = (j['locked'] as bool?) ?? false,
        mode = j['mode'] as int?,
        modes = ((j['modes'] as List?) ?? const []).map((m) => RideMode.fromJson(m as Map<String, dynamic>)).toList(),
        riding = j['trip'] != null,
        minutes = (j['trip'] as Map?)?['minutes'] as int?,
        km = ((j['trip'] as Map?)?['km'] as num?)?.toDouble(),
        maxKmh = ((j['trip'] as Map?)?['maxKmh'] as num?)?.round();
  final bool online, locked, riding;
  final DateTime? lastSeenAt;
  final int? speedKmh, chargePercent, rangeKm, mode, minutes, maxKmh;
  final double? km;
  final List<RideMode> modes;
}

/// Read every 5 s while the live screen is open; the bike itself reports about every 10 s.
final liveRideProvider = FutureProvider.autoDispose<LiveRide>((ref) async {
  final timer = Timer(const Duration(seconds: 5), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return LiveRide.fromJson(await ref.watch(apiClientProvider).get('/api/rider/live'));
});
