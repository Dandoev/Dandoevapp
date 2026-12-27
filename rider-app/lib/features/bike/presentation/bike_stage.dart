import 'dart:math' as math;

import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../data/bike_models.dart';
import 'bike_3d.dart';
import 'bike_photo.dart';

/// Bright blue in the middle, fading to nothing at the edge.
RadialGradient bikeGlow([double radius = 0.5]) => RadialGradient(
  radius: radius,
  colors: [for (final a in const [1.0, 0.92, 0.78, 0.55, 0.32, 0.14, 0.0]) AppColors.glow.withValues(alpha: a)],
  stops: const [0, 0.3, 0.48, 0.62, 0.76, 0.88, 1],
);

/// The rider's bike standing inside a ring on the floor. The ring is the battery: full circle is
/// 100%, red under 20%, amber under 35%, green while charging, grey when the reading is old.
class BikeStage extends StatelessWidget {
  const BikeStage(this.b, {super.key, required this.riding, required this.old});
  final BikeStatus b;
  final bool riding;

  /// The charge is from a while ago (offline, or the last refresh failed).
  final bool old;

  static Color chargeColor(BikeStatus b, AppColors c, {required bool old}) {
    final p = b.chargePercent;
    if (old || p == null) return c.caption;
    if (b.charging) return c.pos;
    return p < 20 ? c.crit : p < 35 ? c.warn : c.brandOnSurface;
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final model = Bike3DModel.of(b.model);
    final color = chargeColor(b, c, old: old);
    return LayoutBuilder(builder: (context, box) {
      final glow = math.min(440.0, box.maxWidth * 1.02);
      final height = math.min(340.0, box.maxWidth * 0.98); // the ring just fits the width
      // The top of the picture is always empty (the handlebar never reaches it), so it takes no room.
      return SizedBox(
        height: height * 0.87,
        child: OverflowBox(
          alignment: Alignment.bottomCenter,
          minHeight: height,
          maxHeight: height,
          child: Stack(fit: StackFit.expand, clipBehavior: Clip.none, children: [
            // The light behind the bike, as wide as the screen. It only lightens, so the text above it stays white.
            Center(
              child: OverflowBox(
                maxWidth: glow,
                maxHeight: glow,
                child: DecoratedBox(decoration: BoxDecoration(gradient: bikeGlow(), backgroundBlendMode: BlendMode.lighten), child: const SizedBox.expand()),
              ),
            ),
            TweenAnimationBuilder<double>(
              tween: Tween(begin: 0, end: (b.chargePercent ?? 0).clamp(0, 100) / 100),
              duration: AppMotion.reduced(context) ? Duration.zero : const Duration(milliseconds: 900),
              curve: AppMotion.curve,
              builder: (_, v, _) => CustomPaint(painter: RingPainter(v, color, AppColors.ringTrack)),
            ),
            if (model != null)
              Bike3DView(model, key: ValueKey(model), riding: riding)
            else
              Align(
                alignment: const Alignment(0, -0.1),
                child: b.photoUrl == null
                    ? BikePhoto(null, height: height * 0.6)
                    : BikePhotoCard(b.photoUrl!, width: height * 0.68, height: height * 0.55),
              ),
          ]),
        ),
      );
    });
  }
}

/// The camera the 3D bike is drawn with. Keep the same as FOV, DIST, PITCH and LOOK_Y in assets/bike3d/viewer.js.
abstract final class StageCamera {
  static const _fov = 24 * math.pi / 180, _dist = 6.45, _pitch = 0.36, _lookY = 0.46;

  /// Where a point on the floor lands on the screen. +z is towards the viewer.
  static Offset floor(double x, double z, Size s) {
    final sin = math.sin(_pitch), cos = math.cos(_pitch);
    final y = -_lookY - _dist * sin, dz = z - _dist * cos; // from the camera
    final depth = -y * sin - dz * cos, up = y * cos - dz * sin;
    final f = s.height / 2 / math.tan(_fov / 2);
    return Offset(s.width / 2 + f * x / depth, s.height / 2 - f * up / depth);
  }
}

class RingPainter extends CustomPainter {
  RingPainter(this.value, this.color, this.track);

  /// 0 to 1, clockwise from the front.
  final double value;
  final Color color, track;
  static const _inner = 1.2, _outer = 1.265;

  @override
  void paint(Canvas canvas, Size size) {
    Offset at(double r, double a) => StageCamera.floor(-math.sin(a) * r, math.cos(a) * r, size);
    List<Offset> arc(double r, double from, double to) {
      final n = math.max(2, ((to - from).abs() / (2 * math.pi) * 160).ceil());
      return [for (var i = 0; i <= n; i++) at(r, from + (to - from) * i / n)];
    }

    const full = 2 * math.pi;
    canvas.drawPath(
      Path()
        ..fillType = PathFillType.evenOdd
        ..addPolygon(arc(_outer, 0, full), true)
        ..addPolygon(arc(_inner, 0, full), true),
      Paint()..color = track,
    );
    if (value <= 0) return;
    final end = full * math.min(1, value);
    // Round ends: half circles lying on the floor.
    const mid = (_inner + _outer) / 2, half = (_outer - _inner) / 2;
    List<Offset> cap(double a, double way) => [
          for (var i = 1; i < 10; i++)
            () {
              final t = math.pi * i / 10, r = mid + math.cos(t) * half * way, along = math.sin(t) * half * way / mid;
              return at(r, a + along);
            }(),
        ];
    canvas.drawPath(
      Path()..addPolygon([...arc(_outer, 0, end), ...cap(end, 1), ...arc(_inner, end, 0), ...cap(0, -1)], true),
      Paint()..color = color,
    );
  }

  @override
  bool shouldRepaint(RingPainter old) => old.value != value || old.color != color || old.track != track;
}
