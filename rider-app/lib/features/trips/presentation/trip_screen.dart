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
    final charges = t.points.where((p) => p.charge != null).toList();
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.hero),
        child: SizedBox(
          height: t.points.length > 1 ? 280 : null,
          child: t.points.length > 1 ? _RoutePreview(t) : ColoredBox(color: c.stone, child: const StateMessage(icon: Icons.route_rounded, title: 'No route for this ride', body: 'The bike had no clear view of the sky.')),
        ),
      ),
      const SizedBox(height: 16),
      Text('${t.from} to ${t.to}', style: AppText.title.copyWith(fontSize: 24)),
      if (t.endedAt != null) ...[
        const SizedBox(height: 4),
        Text('${Fmt.time(t.startedAt)} to ${Fmt.time(t.endedAt!)}', style: AppText.row.copyWith(fontWeight: FontWeight.w400, color: c.ink2)),
      ],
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
            if ((t.co2Kg ?? 0) > 0) KeyValueRow('CO₂ saved', 'About ${t.co2Kg} kg'),
          ]),
        ),
      ),
      if ((t.co2Kg ?? 0) > 0) ...[
        const SizedBox(height: 8),
        Text('Compared with riding a petrol motorbike the same distance.', style: AppText.caption.copyWith(color: c.caption)),
      ],
      if (t.areas.length > 1) ...[
        const SizedBox(height: 24),
        Text('Where you went', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(padding: const EdgeInsets.all(18), child: _Areas(t.areas)),
      ],
      if (t.chargeUsed != null) ...[
        const SizedBox(height: 24),
        Text('Battery', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
          child: Column(children: [
            KeyValueRow('Used on this ride', t.battery!, first: true),
            if (t.startCharge != null) KeyValueRow('When you set off', '${t.startCharge}%'),
            if (t.endCharge != null) KeyValueRow('When you arrived', '${t.endCharge}%'),
            if (t.whPerKm != null) KeyValueRow('Per kilometre', '${t.whPerKm} Wh'),
          ]),
        ),
        if (charges.length > 1) ...[
          const SizedBox(height: 10),
          InfoCard(padding: const EdgeInsets.all(18), child: SpeedChart.battery(charges)),
        ],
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

/// The route on the ride's page: tapping it, or its button, fills the screen with it.
class _RoutePreview extends StatelessWidget {
  const _RoutePreview(this.t);
  final TripDetail t;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    void expand() => Navigator.of(context, rootNavigator: true).push(MaterialPageRoute<void>(fullscreenDialog: true, builder: (_) => FullRouteScreen(t)));
    return Stack(fit: StackFit.expand, children: [
      RouteMap(t.points, onTap: expand),
      Positioned(
        top: 12,
        right: 12,
        child: IconButton(
          tooltip: 'See the full map',
          style: IconButton.styleFrom(backgroundColor: c.surface, foregroundColor: c.ink, minimumSize: const Size(48, 48)),
          icon: const Icon(Icons.open_in_full_rounded, size: 20),
          onPressed: expand,
        ),
      ),
    ]);
  }
}

/// The route on the whole screen, to zoom and move about.
class FullRouteScreen extends StatelessWidget {
  const FullRouteScreen(this.t, {super.key});
  final TripDetail t;

  @override
  Widget build(BuildContext context) => Scaffold(
        appBar: AppBar(title: Text('${t.from} to ${t.to}')), // opened as a dialog, so it has a close button
        body: RouteMap(t.points),
      );
}

/// Each area in order: when the rider got there, then the time, distance and battery it took.
class _Areas extends StatelessWidget {
  const _Areas(this.areas);
  final List<AreaStop> areas;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final small = AppText.caption.copyWith(color: c.caption);
    return Column(children: [
      for (final (i, a) in areas.indexed)
        IntrinsicHeight(
          child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Column(children: [
              const SizedBox(height: 4),
              Container(
                width: 12,
                height: 12,
                decoration: BoxDecoration(
                  shape: BoxShape.circle,
                  color: i == areas.length - 1 ? c.brandOnSurface : c.surface,
                  border: Border.all(color: c.brandOnSurface, width: 2.5),
                ),
              ),
              if (i < areas.length - 1) Expanded(child: Container(width: 2, margin: const EdgeInsets.only(top: 4), color: c.charging)),
            ]),
            const SizedBox(width: 14),
            Expanded(
              child: Padding(
                padding: EdgeInsets.only(bottom: i == areas.length - 1 ? 0 : 18),
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Expanded(child: Text(a.area, style: AppText.row.copyWith(fontWeight: FontWeight.w600))),
                    const SizedBox(width: 12),
                    Text(Fmt.time(a.at), style: AppText.row.copyWith(color: c.ink2)),
                  ]),
                  const SizedBox(height: 2),
                  Text(
                    [Fmt.duration(a.minutes), '${a.km} km', if (a.wh != null) '${a.wh} Wh' else if (a.chargeUsed != null) '${a.chargeUsed}% battery'].join(' · '),
                    style: small,
                  ),
                ]),
              ),
            ),
          ]),
        ),
    ]);
  }
}
