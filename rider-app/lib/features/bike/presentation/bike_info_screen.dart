import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../application/bike_providers.dart';
import '../data/bike_models.dart';
import 'bike_photo.dart';

/// Everything DandoEv knows about the rider's own bike: what it is, how the battery
/// and motor are, and what it reports. Rows with nothing recorded are left out;
/// live readings that are missing say so.
class BikeInfoScreen extends ConsumerWidget {
  const BikeInfoScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final bike = ref.watch(bikeStatusProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Bike information')),
      body: switch (bike) {
        _ when bike.hasValue => _Body(bike.requireValue),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your bike", body: error.toString(), onRetry: () => ref.invalidate(bikeStatusProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends StatelessWidget {
  const _Body(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final s = b.specs;
    final h = b.batteryHealth;
    const none = 'Unavailable';
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      Enter(child: BikePhoto(b.photoUrl, height: (MediaQuery.sizeOf(context).width * 0.66).clamp(190.0, 300.0))),
      const SizedBox(height: 12),
      Text(b.displayName, style: AppText.title.copyWith(fontSize: 26)),
      const SizedBox(height: 2),
      Text(
        b.offline ? 'Offline. Last seen ${Fmt.dayTime(b.lastSeenAt)}' : 'Readings from ${Fmt.ago(b.lastSeenAt)}',
        style: AppText.caption.copyWith(fontSize: 14, color: c.caption),
      ),
      _Section('Battery', order: 1, note: h == null ? 'Health is measured at a swap station. It shows here after your next swap.' : null, rows: [
        ('Charge', b.chargePercent == null ? none : '${b.chargePercent}%${b.charging && !b.offline ? ', charging' : ''}'),
        ('Voltage', b.batteryVolts == null ? none : '${b.batteryVolts!.toStringAsFixed(1)} V'),
        if (h != null) ('Health', '${h.percent}%, ${h.label.toLowerCase()}'),
        if (h?.cycles != null) ('Charge cycles', '${h!.cycles}'),
        if (h?.readAt != null) ('Health measured', Fmt.day(h!.readAt!)),
        if (s?.batteryWh != null) ('Capacity', '${s!.batteryWh} Wh'),
      ]),
      _Section('Motor and riding', order: 2, rows: [
        if (s?.motorW != null) ('Motor power, rated', '${s!.motorW} W'),
        if (s?.topSpeedKmh != null) ('Top speed, rated', '${s!.topSpeedKmh} km/h'),
        if (s?.fullRangeKm != null) ('Range on a full battery', 'Up to ${s!.fullRangeKm} km'),
        ('Riding mode', b.modeName ?? none),
        ('Speed limit in this mode', b.speedLimitKmh == null ? none : '${b.speedLimitKmh} km/h'),
        ('Total distance', b.odometerKm == null ? none : Fmt.km(b.odometerKm!)),
      ]),
      _Section('Identity', order: 3, rows: [
        ('Chassis number', b.chassis),
        if (_has(s?.motorNumber)) ('Motor number', s!.motorNumber!),
        if (_has(s?.colour)) ('Colour', s!.colour!),
        if (_has(s?.warranty)) ('Warranty', s!.warranty!),
      ]),
    ]);
  }

  static bool _has(String? v) => v != null && v.trim().isNotEmpty;
}

class _Section extends StatelessWidget {
  const _Section(this.title, {required this.rows, required this.order, this.note});
  final String title;
  final List<(String, String)> rows;
  final int order;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Enter(
      order: order,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        const SizedBox(height: 24),
        Text(title, style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(
          padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
          child: Column(children: [
            for (final (i, (label, value)) in rows.indexed)
              Container(
                padding: const EdgeInsets.symmetric(vertical: 14),
                decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.lineSoft))),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Expanded(child: Text(label, style: AppText.row.copyWith(color: c.ink2, fontWeight: FontWeight.w400))),
                  const SizedBox(width: 16),
                  Expanded(
                    child: Text(value, textAlign: TextAlign.end, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: value == 'Unavailable' ? c.caption : c.ink)),
                  ),
                ]),
              ),
          ]),
        ),
        if (note != null) ...[
          const SizedBox(height: 8),
          Text(note!, style: AppText.caption.copyWith(color: c.caption)),
        ],
      ]),
    );
  }
}
