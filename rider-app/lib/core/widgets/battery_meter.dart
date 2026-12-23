import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

/// The 20-step charge meter from My bike. Steps light up one after another
/// (22 ms apart) when it first appears; static when reduced motion is on.
/// Indigo above 35%, amber 20–34%, red under 20%, grey when the bike is offline.
class BatteryMeter extends StatefulWidget {
  const BatteryMeter({super.key, required this.percent, this.offline = false, this.height = 22});
  final int? percent; // null: no reading yet, all steps unlit
  final bool offline;
  final double height;

  @override
  State<BatteryMeter> createState() => _BatteryMeterState();
}

class _BatteryMeterState extends State<BatteryMeter> with SingleTickerProviderStateMixin {
  static const steps = 20;
  late final AnimationController _a = AnimationController(vsync: this, duration: const Duration(milliseconds: steps * 22 + 320));

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.reduced(context)) {
      _a.value = 1;
    } else if (!_a.isAnimating && _a.value == 0) {
      _a.forward();
    }
  }

  @override
  void dispose() {
    _a.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = (widget.percent ?? 0).clamp(0, 100);
    final lit = p == 0 ? 0 : (p / 5).round().clamp(1, steps); // any charge at all lights one
    final fill = widget.offline ? c.caption.withValues(alpha: 0.55) : p < 20 ? c.crit : p < 35 ? c.warn : c.brandOnSurface;
    return Semantics(
      label: widget.percent == null ? 'Battery charge unavailable' : 'Battery charge $p percent',
      child: AnimatedBuilder(
        animation: _a,
        builder: (context, _) => Row(
          spacing: 3,
          children: List.generate(steps, (i) {
            final start = (i * 22) / (_a.duration!.inMilliseconds);
            final t = ((_a.value - start) / (320 / _a.duration!.inMilliseconds)).clamp(0.0, 1.0);
            return Expanded(
              child: Container(
                height: widget.height,
                decoration: BoxDecoration(
                  color: i < lit ? Color.lerp(c.stone, fill, t) : c.stone,
                  borderRadius: BorderRadius.circular(3),
                ),
              ),
            );
          }),
        ),
      ),
    );
  }
}
