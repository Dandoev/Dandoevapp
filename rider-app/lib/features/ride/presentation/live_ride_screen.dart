import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/battery_meter.dart';
import '../../../core/widgets/cards.dart';
import '../../security/data/bike_control.dart';
import '../data/live_ride.dart';

/// The ride under way: speed first and big, for a glance from a phone mount.
class LiveRideScreen extends ConsumerWidget {
  const LiveRideScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final live = ref.watch(liveRideProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Live'), actions: [
        IconButton(tooltip: 'Emergency', onPressed: () => context.push('/emergency'), icon: Icon(Icons.sos_rounded, color: context.colors.crit)),
      ]),
      body: switch (live) {
        _ when live.hasValue => _Body(live.requireValue),
        AsyncError(:final error) => StateMessage(title: "Couldn't reach your bike", body: '$error', onRetry: () => ref.invalidate(liveRideProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body(this.r);
  final LiveRide r;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final speed = r.speedKmh;
    final state = speed == null
        ? (r.lastSeenAt == null ? 'No reading yet' : 'Last heard ${Fmt.ago(r.lastSeenAt!)}')
        : speed > 0 ? 'Riding' : r.locked ? 'Locked' : 'Standing still';
    final changing = ref.watch(bikeControlProvider)['mode'];
    final canChange = r.online && !r.locked && (speed ?? 0) == 0 && changing == null;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 32), children: [
      const SizedBox(height: 12),
      Semantics(
        label: speed == null ? 'Speed unavailable' : 'Speed $speed kilometres an hour',
        excludeSemantics: true,
        child: Column(children: [
          SizedBox(
            height: 128,
            child: FittedBox(child: Text(speed?.toString() ?? '—', style: AppText.figure.copyWith(fontSize: 128, letterSpacing: -6, color: speed == null ? c.caption : c.ink))),
          ),
          Text('km/h', style: AppText.heading.copyWith(color: c.ink2)),
        ]),
      ),
      const SizedBox(height: 4),
      Text(state, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, color: c.caption)),
      const SizedBox(height: 24),
      InfoCard(
        child: Column(children: [
          Row(children: [
            _Stat('Charge', r.chargePercent == null ? '—' : '${r.chargePercent}%'),
            _Stat('Range, estimated', r.rangeKm == null || !r.online ? 'Unavailable' : 'About ${r.rangeKm} km'),
          ]),
          const SizedBox(height: 14),
          BatteryMeter(percent: r.chargePercent, offline: !r.online),
        ]),
      ),
      const SizedBox(height: 12),
      InfoCard(
        padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 16),
        child: r.riding
            ? Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                _Stat('Distance', r.km == null ? '—' : '${r.km} km'),
                _Stat('Time', r.minutes == null ? '—' : Fmt.duration(r.minutes!)),
                _Stat('Top speed', r.maxKmh == null ? '—' : '${r.maxKmh} km/h'),
              ])
            : Text('Your ride shows here once you set off.', style: AppText.row.copyWith(color: c.ink2, fontWeight: FontWeight.w400)),
      ),
      const SizedBox(height: 24),
      Text('Riding mode', style: AppText.heading),
      const SizedBox(height: 10),
      Row(children: [
        for (final (i, m) in r.modes.indexed) ...[
          if (i > 0) const SizedBox(width: 8),
          Expanded(
            child: _ModeTile(
              m,
              selected: (changing?.value ?? r.mode) == m.id,
              busy: changing?.value == m.id,
              onTap: canChange && r.mode != m.id ? () => commandBike(context, ref, 'mode', value: m.id, done: '${m.name} mode is on.') : null,
            ),
          ),
        ],
      ]),
      const SizedBox(height: 10),
      Text(
        !r.online ? 'Your bike has to be online to change this.' : r.locked ? 'Unlock your bike to change its mode.' : (speed ?? 0) > 0 ? 'Stop to change the mode here, or use the button on the bike.' : 'Your bike goes back to its usual mode the next time it is unlocked.',
        style: AppText.caption.copyWith(color: c.caption),
      ),
    ]);
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value);
  final String label, value;
  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: AppText.caption.copyWith(fontSize: 12, color: context.colors.caption)),
          const SizedBox(height: 2),
          Text(value, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
        ]),
      );
}

class _ModeTile extends StatelessWidget {
  const _ModeTile(this.m, {required this.selected, required this.busy, this.onTap});
  final RideMode m;
  final bool selected, busy;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? c.tint : c.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.button), side: BorderSide(color: selected ? c.brandOnSurface : c.line, width: selected ? 1.5 : 1)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 14, horizontal: 8),
            child: Column(children: [
              Text(m.name, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: selected ? c.brandOnSurface : c.ink)),
              Text(busy ? 'Changing…' : m.limitKmh == null ? ' ' : 'to ${m.limitKmh} km/h', textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
            ]),
          ),
        ),
      ),
    );
  }
}
