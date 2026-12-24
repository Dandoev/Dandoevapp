import 'dart:math' as math;

import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../security/presentation/lock_slider.dart';
import '../data/bike_models.dart';

/// The dashboard laid out like the display on a bike: speedometer, warning lights, battery,
/// distances and the lock. Dark in both themes. A reading the bike hasn't sent shows as a
/// dash, never 0. Tapping the speedometer opens the live ride, which refreshes faster.
class BikeDisplay extends StatelessWidget {
  const BikeDisplay(this.b, {super.key, this.todayKm, this.cutOff = false});
  final BikeStatus b;

  /// Used when the server is too old to send [BikeStatus.todayKm].
  final double? todayKm;

  /// The last refresh failed, so these are old readings: the display says so and drops the speed.
  final bool cutOff;

  @override
  Widget build(BuildContext context) {
    final onDark = Theme.of(context).extension<AppColors>()!.isDark;
    const c = AppColors.display;
    final today = b.todayKm ?? todayKm;
    final speed = b.offline || cutOff ? null : b.speedKmh;
    return Theme(
      data: Theme.of(context).copyWith(extensions: const [c]),
      child: DefaultTextStyle.merge(
        style: TextStyle(color: c.ink),
        child: Container(
          padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
          decoration: BoxDecoration(
            color: c.surface,
            borderRadius: BorderRadius.circular(AppRadius.hero),
            border: onDark ? Border.all(color: c.line) : null,
          ),
          child: Column(children: [
            _TopRow(b, cutOff),
            const SizedBox(height: 8),
            Semantics(
              button: true,
              label: speed == null ? 'Speed unavailable. Open live ride' : 'Speed $speed kilometres an hour. Open live ride',
              excludeSemantics: true,
              onTap: () => context.push('/live'),
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => context.push('/live'),
                child: _Speedometer(speed: speed, max: _scale(b)),
              ),
            ),
            if (b.modeName case final mode?)
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
                decoration: BoxDecoration(color: c.stone, borderRadius: BorderRadius.circular(12)),
                child: Text(
                  b.speedLimitKmh == null ? '$mode mode' : '$mode mode · up to ${b.speedLimitKmh} km/h',
                  textAlign: TextAlign.center,
                  style: AppText.caption.copyWith(height: 1.2, fontWeight: FontWeight.w600, color: c.ink),
                ),
              ),
            const SizedBox(height: 14),
            _Battery(b),
            const SizedBox(height: 14),
            Divider(color: c.line),
            const SizedBox(height: 12),
            Row(crossAxisAlignment: CrossAxisAlignment.start, spacing: 10, children: [
              _Reading('Total distance', b.odometerKm == null ? '—' : Fmt.km(b.odometerKm!)),
              _Reading('Today', today == null ? '—' : '$today km'),
              _Reading('Voltage', b.batteryVolts == null ? '—' : '${b.batteryVolts!.toStringAsFixed(1)} V'),
            ]),
            const SizedBox(height: 14),
            LockSlider(b),
          ]),
        ),
      ),
    );
  }

  /// The end of the dial: the next ten above what this bike can do, or 50 when that's not known.
  static int _scale(BikeStatus b) {
    final top = math.max(b.specs?.topSpeedKmh ?? 45, math.max(b.speedLimitKmh ?? 0, b.speedKmh ?? 0));
    return math.max(30, (top / 10).ceil() * 10);
  }
}

/// Whether the bike is online and how old its readings are, then the warning lights.
class _TopRow extends StatelessWidget {
  const _TopRow(this.b, this.cutOff);
  final BikeStatus b;
  final bool cutOff;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (text, color) = switch (b.connection) {
      _ when cutOff => ('Can’t update · from ${Fmt.ago(b.lastSeenAt)}', c.warn),
      Connection.live => ('Online · ${Fmt.ago(b.lastSeenAt)}', c.pos),
      Connection.stale => ('Waiting for update · ${Fmt.ago(b.lastSeenAt)}', c.warn),
      Connection.offline => ('Offline · last seen ${Fmt.dayTime(b.lastSeenAt)}', c.caption),
    };
    final charging = b.charging && !b.offline;
    return Row(children: [
      Container(width: 8, height: 8, decoration: BoxDecoration(color: color, shape: BoxShape.circle)),
      const SizedBox(width: 8),
      Expanded(child: Text(text, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: color))),
      const SizedBox(width: 8),
      _Lamp(Icons.lock_outline_rounded, b.locked, c.ink, b.locked ? 'Locked' : 'Not locked'),
      _Lamp(Icons.bolt_rounded, charging, c.pos, charging ? 'Charging' : 'Not charging'),
      _Lamp(Icons.warning_amber_rounded, b.lowCharge, c.warn, b.lowCharge ? 'Low charge' : 'Charge is not low'),
    ]);
  }
}

class _Lamp extends StatelessWidget {
  const _Lamp(this.icon, this.on, this.color, this.label);
  final IconData icon;
  final bool on;
  final Color color;
  final String label;

  @override
  Widget build(BuildContext context) => Container(
        width: 32,
        height: 32,
        margin: const EdgeInsets.only(left: 4),
        decoration: BoxDecoration(color: on ? context.colors.stone : null, borderRadius: BorderRadius.circular(10)),
        child: Icon(icon, size: 19, color: on ? color : const Color(0xFF5C5E82), semanticLabel: label),
      );
}

class _Speedometer extends StatelessWidget {
  const _Speedometer({required this.speed, required this.max});
  final int? speed;
  final int max;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 300),
        // Drawn at 300 wide and scaled as one, so the figures always sit inside the dial.
        child: FittedBox(
          child: MediaQuery.withNoTextScaling(
            child: SizedBox(
              width: 300,
              height: 212,
              child: TweenAnimationBuilder<double>(
                tween: Tween(begin: 0, end: (speed ?? 0).toDouble()),
                duration: AppMotion.reduced(context) ? Duration.zero : AppMotion.enter,
                curve: AppMotion.curve,
                builder: (_, v, child) => CustomPaint(painter: _Dial(v, max, c), child: child),
                child: Padding(
                  padding: const EdgeInsets.only(top: 92),
                  child: Column(children: [
                    Text(speed?.toString() ?? '—', style: AppText.figure.copyWith(fontSize: 76, letterSpacing: -3, color: speed == null ? c.caption : c.ink)),
                    Text('km/h', style: AppText.caption.copyWith(fontSize: 14, color: c.caption)),
                  ]),
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Dial extends CustomPainter {
  _Dial(this.value, this.max, this.c);
  final double value;
  final int max;
  final AppColors c;

  static const _centre = Offset(150, 140), _from = 150 * math.pi / 180, _sweep = 240 * math.pi / 180;

  @override
  void paint(Canvas canvas, Size size) {
    final ring = Rect.fromCircle(center: _centre, radius: 126);
    final line = Paint()
      ..style = PaintingStyle.stroke
      ..strokeWidth = 14
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(ring, _from, _sweep, false, line..color = c.stone);
    if (value > 0) canvas.drawArc(ring, _from, _sweep * math.min(1, value / max), false, line..color = c.brandOnSurface);

    final labelEvery = max > 60 ? 20 : 10;
    for (var v = 0; v <= max; v += labelEvery ~/ 2) {
      final major = v % labelEvery == 0;
      final way = Offset.fromDirection(_from + _sweep * v / max);
      canvas.drawLine(
        _centre + way * (major ? 100 : 104),
        _centre + way * 110,
        Paint()
          ..color = major ? c.ink : const Color(0xFF7C7EA3)
          ..strokeWidth = major ? 2.5 : 1.5
          ..strokeCap = StrokeCap.round,
      );
      if (!major) continue;
      final text = TextPainter(
        text: TextSpan(text: '$v', style: AppText.caption.copyWith(height: 1, fontWeight: FontWeight.w500, color: c.caption)),
        textDirection: TextDirection.ltr,
      )..layout();
      text.paint(canvas, _centre + way * 85 - text.size.center(Offset.zero));
      text.dispose();
    }
  }

  @override
  bool shouldRepaint(_Dial old) => old.value != value || old.max != max;
}

/// Charge, a ten-bar battery and the range. Red under 20%, amber under 35%, grey when offline.
class _Battery extends StatelessWidget {
  const _Battery(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = b.chargePercent?.clamp(0, 100);
    final lit = p == null || p == 0 ? 0 : (p / 10).round().clamp(1, 10); // any charge at all lights one
    final fill = b.offline ? c.caption : (p ?? 100) < 20 ? c.crit : (p ?? 100) < 35 ? c.warn : c.pos;
    final noRange = b.offline || b.rangeKm == null;
    const shell = Color(0xFF7C7EA3);

    final charge = Text(
      p == null ? '—' : '$p%',
      style: AppText.number.copyWith(fontSize: 26, height: 1, color: b.offline || p == null ? c.caption : p < 20 ? c.crit : c.ink),
    );
    final gauge = Semantics(
      label: p == null ? 'Battery charge unavailable' : 'Battery charge $p percent',
      child: Row(children: [
        Expanded(
          child: Container(
            padding: const EdgeInsets.all(3),
            decoration: BoxDecoration(border: Border.all(color: shell, width: 2), borderRadius: BorderRadius.circular(8)),
            child: Row(spacing: 2, children: [
              for (var i = 0; i < 10; i++)
                Expanded(child: Container(height: 16, decoration: BoxDecoration(color: i < lit ? fill : c.stone, borderRadius: BorderRadius.circular(2)))),
            ]),
          ),
        ),
        const SizedBox(width: 3),
        Container(width: 4, height: 12, decoration: const BoxDecoration(color: shell, borderRadius: BorderRadius.horizontal(right: Radius.circular(3)))),
      ]),
    );
    final range = noRange
        ? Text('Range unavailable', style: AppText.caption.copyWith(color: c.caption))
        : Text.rich(
            TextSpan(children: [
              TextSpan(text: Fmt.km(b.rangeKm!)),
              TextSpan(text: ' left', style: AppText.caption.copyWith(color: c.caption)),
            ]),
            style: AppText.heading.copyWith(fontSize: 16, color: c.ink),
          );
    return LayoutBuilder(builder: (context, box) {
      // Side by side when it fits; the range drops below on a small phone or with large text.
      final wide = !noRange && box.maxWidth / MediaQuery.textScalerOf(context).scale(1) >= 270;
      if (wide) return Row(children: [charge, const SizedBox(width: 10), Expanded(child: gauge), const SizedBox(width: 10), range]);
      return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [charge, const SizedBox(width: 12), Expanded(child: gauge)]),
        const SizedBox(height: 6),
        range,
      ]);
    });
  }
}

class _Reading extends StatelessWidget {
  const _Reading(this.label, this.value);
  final String label, value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: AppText.caption.copyWith(fontSize: 12, color: context.colors.caption)),
          Text(value, style: AppText.row.copyWith(fontSize: 16, fontWeight: FontWeight.w600, color: context.colors.ink)),
        ]),
      );
}
