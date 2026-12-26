import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../data/trip_models.dart';
import '../data/trip_providers.dart';
import 'trips_screen.dart' show TripRow;

/// The rider's own rides, a month at a time: totals, battery used, the areas they went to and
/// every ride by day. Only rides on this bike by this rider (BRD GPS-02).
class HistoryScreen extends ConsumerStatefulWidget {
  const HistoryScreen({super.key});
  @override
  ConsumerState<HistoryScreen> createState() => _HistoryScreenState();
}

class _HistoryScreenState extends ConsumerState<HistoryScreen> {
  String? _month; // null: this month, as the server sees it
  RideHistory? _last; // keeps the month arrows in place while another month loads

  @override
  Widget build(BuildContext context) {
    final h = ref.watch(rideHistoryProvider(_month));
    if (h.hasValue) _last = h.value;
    final last = _last;
    return Scaffold(
      appBar: AppBar(title: const Text('Ride history')),
      body: Column(children: [
        if (last != null) _MonthBar(month: _month ?? last.thisMonth, first: last.firstMonth, latest: last.thisMonth, onPick: (m) => setState(() => _month = m)),
        Expanded(
          child: switch (h) {
            _ when h.hasValue => RefreshIndicator(onRefresh: () => ref.refresh(rideHistoryProvider(_month).future), child: _Body(h.requireValue)),
            AsyncError(:final error) => StateMessage(title: "Couldn't load your rides", body: '$error', onRetry: () => ref.invalidate(rideHistoryProvider(_month))),
            _ => const Center(child: CircularProgressIndicator()),
          },
        ),
      ]),
    );
  }
}

class _MonthBar extends StatelessWidget {
  const _MonthBar({required this.month, required this.first, required this.latest, required this.onPick});
  final String month, first, latest;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        child: Row(children: [
          IconButton(
            tooltip: 'Month before',
            icon: const Icon(Icons.chevron_left_rounded),
            onPressed: month.compareTo(first) > 0 ? () => onPick(monthAfter(month, -1)) : null,
          ),
          Expanded(child: Text(Fmt.month(month), textAlign: TextAlign.center, style: AppText.heading)),
          IconButton(
            tooltip: 'Month after',
            icon: const Icon(Icons.chevron_right_rounded),
            onPressed: month.compareTo(latest) < 0 ? () => onPick(monthAfter(month, 1)) : null,
          ),
        ]),
      );
}

class _Body extends StatelessWidget {
  const _Body(this.h);
  final RideHistory h;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    if (h.trips.isEmpty) {
      return ListView(children: const [StateMessage(icon: Icons.route_rounded, title: 'No rides this month', body: 'Each ride shows here once you have parked.')]);
    }
    final days = <String, List<Trip>>{};
    for (final t in h.trips) {
      (days[Fmt.weekday(t.startedAt)] ??= []).add(t);
    }
    // Built as they scroll into view: a month can hold hundreds of rides.
    final top = [
      InfoCard(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
        child: Column(children: [
          KeyValueRow('Rides', '${h.rides}', first: true),
          KeyValueRow('Distance', Fmt.km(h.km)),
          KeyValueRow('Riding time', Fmt.duration(h.minutes)),
          KeyValueRow('Swaps', '${h.swaps}'),
        ]),
      ),
      const SizedBox(height: 24),
      Text('Battery used', style: AppText.heading),
      const SizedBox(height: 10),
      InfoCard(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
        child: h.chargeUsed == null
            ? const KeyValueRow('Battery used', 'Unavailable', first: true)
            : Column(children: [
                KeyValueRow('Full batteries', (h.chargeUsed! / 100).toStringAsFixed(1), first: true),
                if (h.wh != null) KeyValueRow('Energy', h.wh! >= 1000 ? '${(h.wh! / 1000).toStringAsFixed(1)} kWh' : '${h.wh} Wh'),
                if (h.whPerKm != null) KeyValueRow('Per kilometre', '${h.whPerKm} Wh'),
              ]),
      ),
      if (h.places.isNotEmpty) ...[
        const SizedBox(height: 24),
        Text('Where you rode', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
          child: Column(children: [
            for (final (i, p) in h.places.indexed) KeyValueRow(p.name, p.visits == 1 ? '1 ride' : '${p.visits} rides', first: i == 0),
          ]),
        ),
      ],
      const SizedBox(height: 24),
      Text('Rides', style: AppText.heading),
    ];
    final rides = days.entries.toList();
    return ListView.builder(
      padding: const EdgeInsets.fromLTRB(20, 8, 20, 32),
      itemCount: rides.length + 1,
      itemBuilder: (_, i) {
        if (i == 0) return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: top);
        final MapEntry(key: day, value: trips) = rides[i - 1];
        return Padding(
          padding: const EdgeInsets.only(top: 12),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(day, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink2)),
            const SizedBox(height: 8),
            InfoCard(padding: EdgeInsets.zero, child: Column(children: [for (final (n, t) in trips.indexed) TripRow(t, first: n == 0, timeOnly: true)])),
          ]),
        );
      },
    );
  }
}
