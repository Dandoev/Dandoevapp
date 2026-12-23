import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:share_plus/share_plus.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../data/trip_models.dart';
import '../data/trip_providers.dart';
import 'route_map.dart';
import 'speed_chart.dart';

/// What the rider shares: how far, how long, how fast. Never where: that stays theirs.
String shareText(TripDetail t) => [
      'I rode ${t.km} km on my DandoEv electric bike in ${Fmt.duration(t.minutes)}.',
      if (t.avgKmh != null) 'Average ${t.avgKmh!.round()} km/h.',
      if ((t.co2Kg ?? 0) > 0) 'About ${t.co2Kg} kg of CO₂ saved against a petrol motorbike.',
    ].join(' ');

/// One ride: the route, the numbers and the speed along the way.
class TripScreen extends ConsumerWidget {
  const TripScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final t = ref.watch(tripProvider(id));
    return Scaffold(
      appBar: AppBar(
        title: Text(t.hasValue ? Fmt.dayTime(t.requireValue.startedAt) : 'Ride'),
        actions: [
          if (t.hasValue)
            Builder(
              builder: (button) => IconButton(
                tooltip: 'Share',
                icon: const Icon(Icons.ios_share_rounded),
                onPressed: () {
                  final box = button.findRenderObject() as RenderBox?; // iPads anchor the sheet here
                  SharePlus.instance.share(ShareParams(text: shareText(t.requireValue), sharePositionOrigin: box == null ? null : box.localToGlobal(Offset.zero) & box.size));
                },
              ),
            ),
        ],
      ),
      body: switch (t) {
        _ when t.hasValue => _Body(t.requireValue),
        AsyncError(:final error) => StateMessage(title: "Couldn't load this ride", body: '$error', onRetry: () => ref.invalidate(tripProvider(id))),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends StatelessWidget {
  const _Body(this.t);
  final TripDetail t;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final speeds = t.points.where((p) => p.speedKmh != null).toList();
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.hero),
        child: SizedBox(
          height: t.points.length > 1 ? 280 : null,
          child: t.points.length > 1 ? RouteMap(t.points) : ColoredBox(color: c.stone, child: const StateMessage(icon: Icons.route_rounded, title: 'No route for this ride', body: 'The bike had no clear view of the sky.')),
        ),
      ),
      const SizedBox(height: 16),
      Text('${t.from} to ${t.to}', style: AppText.title.copyWith(fontSize: 24)),
      const SizedBox(height: 14),
      Enter(
        order: 1,
        child: InfoCard(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
          child: Column(children: [
            KeyValueRow('Distance', '${t.km} km', first: true),
            KeyValueRow('Time', Fmt.duration(t.minutes)),
            KeyValueRow('Average speed', t.avgKmh == null ? '—' : '${t.avgKmh!.round()} km/h'),
            KeyValueRow('Top speed', t.maxKmh == null ? '—' : '${t.maxKmh} km/h'),
            if (t.chargeUsed != null) KeyValueRow('Battery used', '${t.chargeUsed}%'),
            if ((t.co2Kg ?? 0) > 0) KeyValueRow('CO₂ saved', 'About ${t.co2Kg} kg'),
          ]),
        ),
      ),
      if ((t.co2Kg ?? 0) > 0) ...[
        const SizedBox(height: 8),
        Text('Compared with riding a petrol motorbike the same distance.', style: AppText.caption.copyWith(color: c.caption)),
      ],
      if (speeds.length > 1) ...[
        const SizedBox(height: 24),
        Text('Speed', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(padding: const EdgeInsets.all(18), child: SpeedChart(speeds)),
      ],
    ]);
  }
}
