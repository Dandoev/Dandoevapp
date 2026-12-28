import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

/// A road hazard DandoEv has checked and that is still live. Never says who reported it.
class RoadHazard {
  RoadHazard.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        title = j['title'] as String,
        note = j['note'] as String?,
        lat = (j['lat'] as num).toDouble(),
        lng = (j['lng'] as num).toDouble(),
        radiusM = (j['radiusM'] as num?)?.toDouble(),
        at = DateTime.parse(j['at'] as String);
  final String id, title;
  final String? note;
  final double lat, lng;
  final double? radiusM; // the area to avoid
  final DateTime at;
}

/// Read again every minute while shown: hazards clear quickly.
final roadHazardsProvider = FutureProvider.autoDispose<List<RoadHazard>>((ref) async {
  final timer = Timer(const Duration(minutes: 1), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/hazards');
  return (j['hazards'] as List).map((h) => RoadHazard.fromJson(h as Map<String, dynamic>)).toList();
});
