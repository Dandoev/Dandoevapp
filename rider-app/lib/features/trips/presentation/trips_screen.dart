import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../data/trip_models.dart';
import '../data/trip_providers.dart';
import 'ride_map_thumb.dart';
import 'week_chart.dart';

/// Screen 8: the rider's own trips only (BRD GPS-02): the week at a glance, then each ride.
class TripsScreen extends ConsumerWidget {
  const TripsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tripsProvider);
    return Scaffold(
      appBar: AppBar(title: Text('Trips', style: AppText.title.copyWith(fontSize: 28)), centerTitle: false),
      body: switch (t) {
        _ when t.hasValue => RefreshIndicator(onRefresh: () => ref.refresh(tripsProvider.future), child: _Body(t.requireValue)),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your trips", body: error.toString(), onRetry: () => ref.invalidate(tripsProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends ConsumerStatefulWidget {
  const _Body(this.s);
  final TripSummary s;
  @override
  ConsumerState<_Body> createState() => _BodyState();
}

class _BodyState extends ConsumerState<_Body> {
  bool _loading = false;

  Future<void> _more() async {
    setState(() => _loading = true);
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(tripsProvider.notifier).loadMore();
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final s = widget.s;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 24), children: [
      Text('Last 7 days', style: AppText.heading),
      const SizedBox(height: 10),
      if (s.days.isNotEmpty) ...[Enter(child: InfoCard(child: WeekChart(s.days))), const SizedBox(height: 8)],
      Enter(
        order: 1,
        child: Row(children: [
          _Tile('Distance', Fmt.km(s.km)),
          const SizedBox(width: 8),
          _Tile('Riding time', Fmt.duration(s.minutes)),
          const SizedBox(width: 8),
          _Tile('Swaps', '${s.swaps}', onTap: () => context.push('/swaps')),
        ]),
      ),
      if ((s.co2Kg ?? 0) > 0) ...[
        const SizedBox(height: 10),
        Text('About ${s.co2Kg} kg of CO₂ saved against a petrol motorbike.', style: AppText.caption.copyWith(color: c.caption)),
      ],
      const SizedBox(height: 16),
      Enter(
        order: 2,
        child: InfoCard(
          padding: EdgeInsets.zero,
          child: IconRow(icon: Icons.history_rounded, title: 'Ride history', subtitle: 'Every month: places, time and battery used', onTap: () => context.push('/trips/history')),
        ),
      ),
      const SizedBox(height: 24),
      Text('Rides', style: AppText.heading),
      const SizedBox(height: 10),
      if (s.trips.isEmpty)
        const InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.route_rounded, title: 'No rides yet', subtitle: 'Each ride shows here once you have parked.'))
      else
        Enter(
          order: 2,
          child: InfoCard(
            padding: EdgeInsets.zero,
            child: Column(children: [for (final (i, t) in s.trips.indexed) TripRow(t, first: i == 0)]),
          ),
        ),
      if (s.more) ...[const SizedBox(height: 12), AppButton('Show older rides', kind: AppButtonKind.secondary, loading: _loading, onPressed: _more)],
    ]);
  }
}

/// One ride in a list: when, where from and to, how far, how long and the battery it took.
class TripRow extends StatelessWidget {
  const TripRow(this.t, {super.key, required this.first, this.timeOnly = false});
  final Trip t;
  final bool first;

  /// Under a heading that already gives the day.
  final bool timeOnly;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InkWell(
      onTap: t.id == null ? null : () => context.push('/trips/${t.id}'),
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: c.lineSoft))),
        child: Row(children: [
          if (t.id != null) ...[RideMapThumb(t.id!), const SizedBox(width: 14)],
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(timeOnly ? '${t.from} to ${t.to}' : Fmt.dayTime(t.startedAt), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text(timeOnly ? Fmt.time(t.startedAt) : '${t.from} to ${t.to}', style: AppText.caption.copyWith(color: c.caption)),
              if (t.battery != null) Text('Battery ${t.battery}', style: AppText.caption.copyWith(color: c.caption)),
            ]),
          ),
          const SizedBox(width: 12),
          Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
            Text('${t.km} km', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            Text(Fmt.duration(t.minutes), style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ]),
      ),
    );
  }
}

class _Tile extends StatelessWidget {
  const _Tile(this.label, this.value, {this.onTap});
  final String label, value;
  final VoidCallback? onTap;
  @override
  Widget build(BuildContext context) => Expanded(
        child: InfoCard(
          onTap: onTap,
          padding: const EdgeInsets.all(14),
          radius: 16,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(label, style: AppText.caption.copyWith(fontSize: 12, color: context.colors.caption)),
            const SizedBox(height: 4),
            FittedBox(fit: BoxFit.scaleDown, child: Text(value, maxLines: 1, style: AppText.number.copyWith(fontSize: 18))),
          ]),
        ),
      );
}
