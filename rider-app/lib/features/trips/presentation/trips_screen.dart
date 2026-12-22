import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';

class Trip {
  Trip.fromJson(Map<String, dynamic> j)
      : from = j['from'] as String,
        to = j['to'] as String,
        startedAt = DateTime.parse(j['startedAt'] as String),
        minutes = j['minutes'] as int,
        km = (j['km'] as num).toDouble();
  final String from, to;
  final DateTime startedAt;
  final int minutes;
  final double km;
}

class TripSummary {
  TripSummary.fromJson(Map<String, dynamic> j)
      : km = (j['weekKm'] as num).toDouble(),
        minutes = j['weekMinutes'] as int,
        swaps = j['weekSwaps'] as int,
        trips = (j['trips'] as List).map((t) => Trip.fromJson(t as Map<String, dynamic>)).toList();
  final double km;
  final int minutes, swaps;
  final List<Trip> trips;
}

final tripsProvider = FutureProvider.autoDispose<TripSummary>((ref) async {
  return TripSummary.fromJson(await ref.watch(apiClientProvider).get('/api/rider/trips'));
});

/// Screen 8: the rider's own trips only (BRD GPS-02).
class TripsScreen extends ConsumerWidget {
  const TripsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final t = ref.watch(tripsProvider);
    return Scaffold(
      appBar: AppBar(title: Text('Trips', style: AppText.title.copyWith(fontSize: 28)), centerTitle: false),
      body: switch (t) {
        AsyncData(:final value) => RefreshIndicator(
            onRefresh: () => ref.refresh(tripsProvider.future),
            child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 24), children: [
              Enter(
                child: Row(children: [
                  _Tile('Distance', Fmt.km(value.km)),
                  const SizedBox(width: 8),
                  _Tile('Riding time', '${value.minutes ~/ 60}h ${value.minutes % 60}m'),
                  const SizedBox(width: 8),
                  _Tile('Swaps', '${value.swaps}'),
                ]),
              ),
              const SizedBox(height: 6),
              Text('This week', style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
              const SizedBox(height: 16),
              Enter(
                order: 1,
                child: InfoCard(
                  padding: EdgeInsets.zero,
                  child: Column(children: [
                    for (final (i, trip) in value.trips.indexed)
                      Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.lineSoft))),
                        child: Row(children: [
                          Expanded(
                            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                              Text(Fmt.dayTime(trip.startedAt), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                              const SizedBox(height: 2),
                              Text('${trip.from} → ${trip.to}', style: AppText.caption.copyWith(color: c.caption)),
                            ]),
                          ),
                          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                            Text('${trip.km} km', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                            Text('${trip.minutes} min', style: AppText.caption.copyWith(color: c.caption)),
                          ]),
                        ]),
                      ),
                  ]),
                ),
              ),
            ]),
          ),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your trips", body: error.toString(), onRetry: () => ref.invalidate(tripsProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile(this.label, this.value);
  final String label, value;
  @override
  Widget build(BuildContext context) => Expanded(
        child: InfoCard(
          padding: const EdgeInsets.all(14),
          radius: 16,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: AppText.caption.copyWith(fontSize: 12, color: context.colors.caption)),
            const SizedBox(height: 4),
            Text(value, style: AppText.number.copyWith(fontSize: 20)),
          ]),
        ),
      );
}
