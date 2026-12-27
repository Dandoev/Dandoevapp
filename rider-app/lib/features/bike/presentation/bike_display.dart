import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../security/presentation/lock_slider.dart';
import '../data/bike_models.dart';
import 'bike_stage.dart';

/// The top of the dashboard: the rider's bike inside its charge ring, one big figure and the lock.
/// Dark in both themes and edge to edge. The figure is the charge, or the speed while riding.
/// A reading the bike hasn't sent shows as a dash, never 0.
class BikeDisplay extends StatelessWidget {
  const BikeDisplay(this.b, {super.key, required this.header, this.urgent, this.notices = const [], this.todayKm, this.cutOff = false});
  final BikeStatus b;

  /// Greeting, bike name, SOS and account.
  final Widget header;

  /// Shown above the bike: an open call for help.
  final Widget? urgent;

  /// Shown under the lock, such as low charge.
  final List<Widget> notices;

  /// Used when the server is too old to send [BikeStatus.todayKm].
  final double? todayKm;

  /// The last refresh failed, so these are old readings: the display says so and drops the speed.
  final bool cutOff;

  @override
  Widget build(BuildContext context) {
    const c = AppColors.display;
    final theme = Theme.of(context);
    final old = b.offline || cutOff;
    final speed = old ? null : b.speedKmh;
    final riding = (speed ?? 0) > 0;
    return Theme(
      data: theme.copyWith(extensions: const [c], textTheme: theme.textTheme.apply(bodyColor: c.ink, displayColor: c.ink)),
      child: DefaultTextStyle.merge(
        style: TextStyle(color: c.ink),
        child: Container(
          padding: const EdgeInsets.only(bottom: 18),
          decoration: const BoxDecoration(
            gradient: RadialGradient(center: Alignment(0, -0.08), radius: 0.95, colors: [Color(0xFF40447E), Color(0xFF15162B)]),
            color: Color(0xFF15162B),
            borderRadius: BorderRadius.vertical(bottom: Radius.circular(32)),
          ),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Padding(padding: const EdgeInsets.fromLTRB(20, 16, 20, 0), child: header),
            Padding(padding: const EdgeInsets.fromLTRB(20, 4, 20, 0), child: _Status(b, cutOff: cutOff, riding: riding)),
            if (urgent case final u?) Padding(padding: const EdgeInsets.fromLTRB(20, 12, 20, 0), child: u),
            BikeStage(b, riding: riding, old: old),
            // Tucked up under the front of the ring.
            Transform.translate(
              offset: const Offset(0, -14),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 20),
                child: riding ? _Speed(b, speed!) : _Charge(b, old: old, todayKm: b.todayKm ?? todayKm),
              ),
            ),
            Padding(padding: const EdgeInsets.symmetric(horizontal: 20), child: LockSlider(b)),
            for (final n in notices) Padding(padding: const EdgeInsets.fromLTRB(20, 12, 20, 0), child: n),
          ]),
        ),
      ),
    );
  }
}

/// Whether the bike is online, how old its readings are, and what it is doing.
class _Status extends StatelessWidget {
  const _Status(this.b, {required this.cutOff, required this.riding});
  final BikeStatus b;
  final bool cutOff, riding;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (text, color) = switch (b.connection) {
      _ when cutOff => ('Can’t update · from ${Fmt.ago(b.lastSeenAt)}', c.warn),
      Connection.live => ('Online · ${Fmt.ago(b.lastSeenAt)}', c.pos),
      Connection.stale => ('Waiting for update · ${Fmt.ago(b.lastSeenAt)}', c.warn),
      Connection.offline => ('Offline · last seen ${Fmt.dayTime(b.lastSeenAt)}', c.caption),
    };
    final doing = b.offline || cutOff
        ? null
        : riding
            ? 'Riding now'
            : b.charging
                ? 'Charging'
                : b.locked
                    ? 'Locked'
                    : 'Unlocked';
    return Row(children: [
      Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
      const SizedBox(width: 8),
      Expanded(
        child: Text.rich(
          TextSpan(children: [
            TextSpan(text: text, style: TextStyle(fontWeight: FontWeight.w600, color: color)),
            if (doing != null) TextSpan(text: '   $doing', style: TextStyle(fontWeight: FontWeight.w500, color: b.charging && !riding ? c.pos : c.ink)),
          ]),
          style: AppText.caption.copyWith(fontSize: 15),
        ),
      ),
    ]);
  }
}

/// The one big figure, with a line or two under it. Tapping opens the screen with the rest.
class _Figure extends StatelessWidget {
  const _Figure({required this.value, required this.unit, required this.lines, required this.color, required this.label, required this.open});
  final String value, unit, label, open;
  final List<String> lines;
  final Color color;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: true,
      label: label,
      excludeSemantics: true,
      onTap: () => context.push(open),
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        onTap: () => context.push(open),
        child: Column(children: [
          FittedBox(
            fit: BoxFit.scaleDown,
            child: Row(crossAxisAlignment: CrossAxisAlignment.baseline, textBaseline: TextBaseline.alphabetic, children: [
              Text(value, style: AppText.figure.copyWith(fontSize: 64, height: 1, letterSpacing: -2, fontWeight: FontWeight.w700, fontFeatures: const [], color: color)),
              const SizedBox(width: 3),
              Text(unit, style: AppText.number.copyWith(fontSize: 32, height: 1, color: color)),
            ]),
          ),
          const SizedBox(height: 4),
          for (final (i, l) in lines.indexed)
            Text(
              l,
              textAlign: TextAlign.center,
              style: i == 0 ? AppText.heading.copyWith(fontSize: 19, color: c.ink) : AppText.row.copyWith(fontSize: 16, fontWeight: FontWeight.w400, color: c.ink2),
            ),
        ]),
      ),
    );
  }
}

class _Charge extends StatelessWidget {
  const _Charge(this.b, {required this.old, this.todayKm});
  final BikeStatus b;
  final bool old;
  final double? todayKm;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = b.chargePercent?.clamp(0, 100);
    final range = b.offline || b.rangeKm == null ? 'Range unavailable' : '${Fmt.km(b.rangeKm!)} left';
    final lines = [range, if (todayKm != null) '$todayKm km ridden today'];
    return _Figure(
      value: p?.toString() ?? '—',
      unit: p == null ? '' : '%',
      color: old || p == null ? c.caption : p < 20 ? c.crit : c.ink,
      lines: lines,
      label: '${p == null ? 'Battery charge unavailable' : 'Battery charge $p percent'}. ${lines.join(', ')}. Open details',
      open: '/bike-info',
    );
  }
}

class _Speed extends StatelessWidget {
  const _Speed(this.b, this.speed);
  final BikeStatus b;
  final int speed;

  @override
  Widget build(BuildContext context) {
    final charge = [
      b.chargePercent == null ? 'Charge unavailable' : '${b.chargePercent}% charge',
      if (b.rangeKm != null) '${Fmt.km(b.rangeKm!)} left',
    ].join(', ');
    final mode = b.modeName == null ? null : '${b.modeName} mode${b.speedLimitKmh == null ? '' : ', up to ${b.speedLimitKmh} km/h'}';
    return _Figure(
      value: '$speed',
      unit: 'km/h',
      color: context.colors.ink,
      lines: [charge, ?mode],
      label: 'Speed $speed kilometres an hour. $charge. Open live ride',
      open: '/live',
    );
  }
}
