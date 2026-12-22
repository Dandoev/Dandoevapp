import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

enum DoorState { ready, charging, empty, out, open }

DoorState doorStateFrom(String s) => switch (s) {
      'ready' => DoorState.ready,
      'charging' => DoorState.charging,
      'empty' => DoorState.empty,
      'open' => DoorState.open,
      _ => DoorState.out,
    };

/// The cabinet's doors, three across. The door the rider should use pulses slowly
/// (1.8 s), the only repeating animation in the app; still under reduced motion.
class DoorGrid extends StatefulWidget {
  const DoorGrid({super.key, required this.states, this.numbered = false, this.cellHeight = 36});
  final List<DoorState> states;
  final bool numbered;
  final double cellHeight;

  @override
  State<DoorGrid> createState() => _DoorGridState();
}

class _DoorGridState extends State<DoorGrid> with SingleTickerProviderStateMixin {
  late final AnimationController _pulse = AnimationController(vsync: this, duration: AppMotion.pulse);

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (AppMotion.reduced(context)) {
      _pulse.stop();
    } else if (!_pulse.isAnimating) {
      _pulse.repeat();
    }
  }

  @override
  void dispose() {
    _pulse.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      label: _describe(),
      child: LayoutBuilder(builder: (context, box) => GridView.count(
        crossAxisCount: 3,
        shrinkWrap: true,
        padding: EdgeInsets.zero,
        physics: const NeverScrollableScrollPhysics(),
        mainAxisSpacing: 6,
        crossAxisSpacing: 6,
        childAspectRatio: ((box.maxWidth - 12) / 3) / widget.cellHeight,
        children: [
          for (var i = 0; i < widget.states.length; i++)
            AnimatedBuilder(
              animation: _pulse,
              builder: (context, child) {
                final s = widget.states[i];
                final ring = s == DoorState.open ? (1 - (2 * _pulse.value - 1).abs()) : 0.0;
                final (bg, fg, border) = switch (s) {
                  DoorState.open => (c.brand, Colors.white, null),
                  DoorState.ready => (widget.numbered ? c.stone : c.brand, widget.numbered ? c.caption : Colors.white, null),
                  DoorState.charging => (c.charging, c.brandOnSurface, null),
                  DoorState.empty => (Colors.transparent, c.caption, c.caption),
                  DoorState.out => (c.line, c.caption, null),
                };
                return Container(
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: bg,
                    borderRadius: BorderRadius.circular(7),
                    border: border != null ? Border.all(color: border, width: 1.5) : null,
                    boxShadow: ring > 0 ? [BoxShadow(color: c.brand.withValues(alpha: 0.35 * ring), blurRadius: 0, spreadRadius: 7 * ring)] : null,
                  ),
                  child: widget.numbered
                      ? Text((i + 1).toString().padLeft(2, '0'), style: AppText.caption.copyWith(fontSize: 11, fontWeight: FontWeight.w600, color: fg))
                      : null,
                );
              },
            ),
        ],
      )),
    );
  }

  String _describe() {
    final open = widget.states.indexWhere((s) => s == DoorState.open);
    if (open >= 0) return 'Cabinet with door ${open + 1} open';
    final ready = widget.states.where((s) => s == DoorState.ready).length;
    return 'Cabinet: $ready of ${widget.states.length} doors ready';
  }
}
