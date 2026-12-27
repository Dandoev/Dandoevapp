import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../application/bike_providers.dart';
import '../data/bike_models.dart';
import 'bike_3d.dart';
import 'bike_photo.dart';
import 'bike_stage.dart';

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
    final tiles = <(IconData, String, String)>[
      if (s?.motorW != null) (Icons.bolt_rounded, 'Motor', '${s!.motorW} W'),
      if (s?.battery != null) (Icons.battery_full_rounded, 'Battery', s!.battery!),
      if (s?.fullRangeKm != null) (Icons.route_rounded, 'Max range', '${s!.fullRangeKm} km'),
      if (s?.topSpeedKmh != null) (Icons.speed_rounded, 'Top speed', '${s!.topSpeedKmh} km/h'),
      if (s?.chargingHours != null) (Icons.schedule_rounded, 'Full charge', _hours(s!.chargingHours!)),
      if (s?.weightKg != null) (Icons.scale_rounded, 'Weight', '${s!.weightKg} kg'),
    ];
    final build = [
      if (_has(s?.tyres)) ('Tyres', s!.tyres!),
      if (_has(s?.brakes)) ('Brakes', s!.brakes!),
      if (_has(s?.dashboard)) ('Dashboard', s!.dashboard!),
      if (s?.maxLoadKg != null) ('Maximum load', '${s!.maxLoadKg} kg'),
    ];
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      Enter(child: _Picture(b)),
      const SizedBox(height: 12),
      Text(b.displayName, style: AppText.title.copyWith(fontSize: 26)),
      const SizedBox(height: 2),
      Text(
        b.offline ? 'Offline. Last seen ${Fmt.dayTime(b.lastSeenAt)}' : 'Readings from ${Fmt.ago(b.lastSeenAt)}',
        style: AppText.caption.copyWith(fontSize: 14, color: c.caption),
      ),
      const SizedBox(height: 20),
      Enter(order: 1, child: _BatteryNow(b)),
      if (tiles.isNotEmpty) ...[
        const SizedBox(height: 24),
        Text('What your bike can do', style: AppText.heading),
        const SizedBox(height: 10),
        Enter(order: 2, child: _Tiles(tiles)),
      ],
      _Section('Battery', order: 3, note: h == null ? 'Health is measured at a swap station. It shows here after your next swap.' : null, rows: [
        if (s?.battery != null) ('Battery', s!.battery!),
        if (s?.batteryWh != null) ('Energy stored', '${s!.batteryWh} Wh'),
        if (s?.chargingHours != null) ('Full charge', _hours(s!.chargingHours!)),
        ('Voltage now', b.batteryVolts == null ? none : '${b.batteryVolts!.toStringAsFixed(1)} V'),
        if (h != null) ('Health', '${h.percent}%, ${h.label.toLowerCase()}'),
        if (h?.cycles != null) ('Charge cycles', '${h!.cycles}'),
        if (h?.readAt != null) ('Health measured', Fmt.day(h!.readAt!)),
      ]),
      _Section('Motor and riding', order: 4, rows: [
        if (s?.pedalRangeKm != null) ('Range with assisted pedalling', 'Up to ${s!.pedalRangeKm} km'),
        ('Riding mode', b.modeName ?? none),
        ('Speed limit in this mode', b.speedLimitKmh == null ? none : '${b.speedLimitKmh} km/h'),
        ('Total distance', b.odometerKm == null ? none : Fmt.km(b.odometerKm!)),
      ]),
      if (build.isNotEmpty) _Section('Tyres, brakes and more', order: 5, rows: build),
      if (s != null && s.extras.isNotEmpty) ...[
        const SizedBox(height: 24),
        Text('Also on your bike', style: AppText.heading),
        const SizedBox(height: 10),
        for (final f in s.extras)
          Padding(
            padding: const EdgeInsets.only(bottom: 8),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Icon(Icons.check_rounded, size: 20, color: c.pos),
              const SizedBox(width: 10),
              Expanded(child: Text(f, style: AppText.row.copyWith(fontWeight: FontWeight.w400))),
            ]),
          ),
      ],
      _Section('Identity and cover', order: 6, copy: const {'Chassis number', 'Motor number'}, rows: [
        ('Chassis number', b.chassis),
        if (_has(s?.motorNumber)) ('Motor number', s!.motorNumber!),
        if (_has(s?.colour)) ('Colour', s!.colour!),
        if (_has(s?.warranty)) ('Warranty', s!.warranty!),
      ]),
    ]);
  }

  static String _hours(num h) => h == 1 ? '1 hour' : '$h hours';
  static bool _has(String? v) => v != null && v.trim().isNotEmpty;
}

class _Section extends StatelessWidget {
  const _Section(this.title, {required this.rows, required this.order, this.note, this.copy = const {}});

  /// Rows with a button that copies the value.
  final Set<String> copy;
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
                  if (copy.contains(label))
                    SizedBox(
                      width: 40,
                      height: 22,
                      child: OverflowBox(
                        maxWidth: 44,
                        maxHeight: 44,
                        child: IconButton(
                          tooltip: 'Copy ${label.toLowerCase()}',
                          icon: Icon(Icons.copy_rounded, size: 18, color: c.brandOnSurface),
                          onPressed: () {
                            Clipboard.setData(ClipboardData(text: value));
                            ScaffoldMessenger.of(context)
                              ..hideCurrentSnackBar()
                              ..showSnackBar(SnackBar(content: Text('$label copied')));
                          },
                        ),
                      ),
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

/// The bike turning in 3D on the same blue as My bike. A model with no 3D shows its photo from the server.
class _Picture extends StatelessWidget {
  const _Picture(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final height = (MediaQuery.sizeOf(context).width * 0.7).clamp(200.0, 320.0);
    final model = Bike3DModel.of(b.model);
    if (model == null) return BikePhoto(b.photoUrl, height: height);
    const c = AppColors.display;
    return Theme(
      data: Theme.of(context).copyWith(extensions: const [c]), // the bike is lit for a dark background
      child: ClipRRect(
        borderRadius: BorderRadius.circular(AppRadius.hero),
        child: ColoredBox(
          color: c.paper,
          child: DecoratedBox(
            decoration: BoxDecoration(gradient: bikeGlow(0.72)),
            child: BikeShowcase(model, height: height),
          ),
        ),
      ),
    );
  }
}

/// The battery as last reported, in the same dark panel as the display on My bike.
class _BatteryNow extends StatelessWidget {
  const _BatteryNow(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    const c = AppColors.display;
    final p = b.chargePercent?.clamp(0, 100);
    final fill = b.offline ? c.caption : (p ?? 100) < 20 ? c.crit : (p ?? 100) < 35 ? c.warn : c.pos;
    final label = AppText.caption.copyWith(fontSize: 14, color: c.ink2);
    return Container(
      padding: const EdgeInsets.all(20),
      decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(AppRadius.hero), border: context.colors.isDark ? Border.all(color: c.line) : null),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(b.offline ? 'Battery when last seen' : b.charging ? 'Battery now, charging' : 'Battery now', style: label),
        const SizedBox(height: 6),
        Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.end, spacing: 16, runSpacing: 6, children: [
          Text(p == null ? 'Unavailable' : '$p%', style: p == null ? AppText.number.copyWith(color: c.caption) : AppText.figure.copyWith(fontSize: 48, letterSpacing: -1.6, color: c.ink)),
          if (!b.offline && b.rangeKm != null) Text('About ${Fmt.km(b.rangeKm!)} left', style: AppText.heading.copyWith(color: c.ink)),
        ]),
        const SizedBox(height: 14),
        ExcludeSemantics(
          child: ClipRRect(
            borderRadius: BorderRadius.circular(5),
            child: LinearProgressIndicator(value: (p ?? 0) / 100, minHeight: 10, backgroundColor: c.stone, color: fill),
          ),
        ),
      ]),
    );
  }
}

/// The main figures at a glance: three to a row, two with large text or on a small phone.
class _Tiles extends StatelessWidget {
  const _Tiles(this.tiles);
  final List<(IconData, String, String)> tiles;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return LayoutBuilder(builder: (context, box) {
      final across = box.maxWidth / MediaQuery.textScalerOf(context).scale(1) >= 300 ? 3 : 2;
      final width = (box.maxWidth - 8 * (across - 1)) / across;
      return Wrap(spacing: 8, runSpacing: 8, children: [
        for (final (icon, label, value) in tiles)
          SizedBox(
            width: width.floorToDouble(),
            child: InfoCard(
              padding: const EdgeInsets.all(12),
              radius: AppRadius.button,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(icon, size: 20, color: c.brandOnSurface),
                const SizedBox(height: 6),
                FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(value, maxLines: 1, style: AppText.heading)),
                Text(label, style: AppText.caption.copyWith(color: c.caption)),
              ]),
            ),
          ),
      ]);
    });
  }
}
