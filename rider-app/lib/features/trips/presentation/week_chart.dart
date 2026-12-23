import 'dart:math' as math;

import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../data/trip_models.dart';

/// Kilometres ridden each day. Tap a day to read it; today is read out to start with.
class WeekChart extends StatefulWidget {
  const WeekChart(this.days, {super.key});
  final List<DayKm> days;
  @override
  State<WeekChart> createState() => _WeekChartState();
}

class _WeekChartState extends State<WeekChart> {
  int? _picked;
  static const _height = 96.0;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final days = widget.days;
    final i = (_picked ?? days.length - 1).clamp(0, days.length - 1);
    final top = math.max(1.0, days.map((d) => d.km).reduce(math.max));
    return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
      Text(i == days.length - 1 ? 'Today' : DateFormat('EEEE d MMM').format(days[i].date), style: AppText.caption.copyWith(color: c.caption)),
      Text('${days[i].km} km', style: AppText.number.copyWith(fontSize: 22)),
      const SizedBox(height: 14),
      Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
        for (final (n, d) in days.indexed)
          Expanded(
            child: Semantics(
              button: true,
              selected: n == i,
              label: '${DateFormat('EEEE').format(d.date)}, ${d.km} kilometres',
              excludeSemantics: true,
              child: GestureDetector(
                behavior: HitTestBehavior.opaque,
                onTap: () => setState(() => _picked = n),
                child: Column(children: [
                  Container(
                    height: _height,
                    alignment: Alignment.bottomCenter,
                    decoration: BoxDecoration(border: Border(bottom: BorderSide(color: c.line))),
                    child: TweenAnimationBuilder<double>(
                      tween: Tween(begin: 0, end: d.km / top),
                      duration: AppMotion.reduced(context) ? Duration.zero : AppMotion.enter,
                      curve: AppMotion.curve,
                      builder: (_, v, _) => Container(
                        width: 20,
                        height: d.km == 0 ? 0 : math.max(3, v * _height),
                        decoration: BoxDecoration(color: n == i ? c.brandOnSurface : c.charging, borderRadius: const BorderRadius.vertical(top: Radius.circular(4))),
                      ),
                    ),
                  ),
                  const SizedBox(height: 6),
                  Text(DateFormat('EEEEE').format(d.date), style: AppText.caption.copyWith(fontSize: 12, fontWeight: n == i ? FontWeight.w600 : FontWeight.w400, color: n == i ? c.ink : c.caption)),
                ]),
              ),
            ),
          ),
      ]),
    ]);
  }
}
