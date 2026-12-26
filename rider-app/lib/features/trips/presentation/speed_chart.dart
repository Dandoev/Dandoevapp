import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../data/trip_models.dart';

/// Speed, or battery charge, over a ride. Drag along it to read any moment.
class SpeedChart extends StatefulWidget {
  const SpeedChart(this.points, {super.key}) : battery = false;
  const SpeedChart.battery(this.points, {super.key}) : battery = true;
  final List<RoutePoint> points; // every point has the reading, at least two of them
  final bool battery;
  @override
  State<SpeedChart> createState() => _SpeedChartState();
}

class _SpeedChartState extends State<SpeedChart> {
  int? _at;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = widget.points, battery = widget.battery;
    double valueOf(RoutePoint x) => battery ? x.charge! : x.speedKmh!;
    final unit = battery ? '%' : ' km/h';
    final start = p.first.at, span = math.max(1, p.last.at.difference(start).inMilliseconds);
    final top = battery ? 100 : math.max(10, (p.map(valueOf).reduce(math.max) / 10).ceil() * 10);
    double xOf(RoutePoint x) => x.at.difference(start).inMilliseconds / span;
    void pick(double dx, double width) {
      final t = (dx / width).clamp(0.0, 1.0);
      var best = 0;
      for (var i = 1; i < p.length; i++) {
        if ((xOf(p[i]) - t).abs() < (xOf(p[best]) - t).abs()) best = i;
      }
      setState(() => _at = best);
    }

    final label = AppText.caption.copyWith(fontSize: 12, color: c.caption);
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text(_at == null ? 'Drag along the line to read it' : '${valueOf(p[_at!]).round()}$unit at ${Fmt.time(p[_at!].at)}', style: _at == null ? label : AppText.row.copyWith(fontWeight: FontWeight.w600)),
      const SizedBox(height: 10),
      Row(children: [Expanded(child: Text('$top$unit', style: label))]),
      const SizedBox(height: 2),
      LayoutBuilder(
        builder: (context, box) => GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTapDown: (d) => pick(d.localPosition.dx, box.maxWidth),
          onHorizontalDragUpdate: (d) => pick(d.localPosition.dx, box.maxWidth),
          child: Semantics(
            label: battery ? 'Battery over the ride, from ${valueOf(p.first).round()} to ${valueOf(p.last).round()} percent' : 'Speed over the ride, up to ${p.map(valueOf).reduce(math.max).round()} kilometres an hour',
            child: CustomPaint(
              size: Size(box.maxWidth, 110),
              painter: _SpeedPainter([for (final x in p) Offset(xOf(x), valueOf(x) / top)], _at, c.brandOnSurface, c.line, c.surface),
            ),
          ),
        ),
      ),
      const SizedBox(height: 6),
      Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [Text(Fmt.time(p.first.at), style: label), Text(Fmt.time(p.last.at), style: label)]),
    ]);
  }
}

class _SpeedPainter extends CustomPainter {
  _SpeedPainter(this.values, this.at, this.color, this.grid, this.surface);
  final List<Offset> values; // 0–1 both ways
  final int? at;
  final Color color, grid, surface;

  @override
  void paint(Canvas canvas, Size size) {
    Offset px(Offset v) => Offset(v.dx * size.width, size.height * (1 - v.dy));
    final hair = Paint()..color = grid;
    for (final y in [0.0, size.height / 2, size.height]) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y), hair);
    }
    final line = Path()..moveTo(px(values.first).dx, px(values.first).dy);
    for (final v in values.skip(1)) {
      line.lineTo(px(v).dx, px(v).dy);
    }
    canvas.drawPath(
      Path.from(line)
        ..lineTo(size.width, size.height)
        ..lineTo(0, size.height)
        ..close(),
      Paint()..color = color.withValues(alpha: 0.1),
    );
    canvas.drawPath(
      line,
      Paint()
        ..color = color
        ..style = PaintingStyle.stroke
        ..strokeWidth = 2
        ..strokeJoin = StrokeJoin.round
        ..strokeCap = StrokeCap.round,
    );
    if (at != null) {
      final o = px(values[at!]);
      canvas.drawLine(Offset(o.dx, 0), Offset(o.dx, size.height), Paint()..color = grid);
      canvas.drawCircle(o, 7, Paint()..color = surface);
      canvas.drawCircle(o, 5, Paint()..color = color);
    }
  }

  @override
  bool shouldRepaint(_SpeedPainter old) => old.at != at || old.values != values || old.color != color;
}
