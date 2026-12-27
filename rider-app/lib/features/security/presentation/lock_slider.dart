import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../bike/data/bike_models.dart';
import '../data/bike_control.dart';

/// Slide right to lock, back to unlock: a tap in a pocket can't do it. The knob stays where
/// the rider left it while the bike answers, and goes back if the bike doesn't do it.
/// When the lock can't be used it says why, and tapping gives the full reason.
class LockSlider extends ConsumerStatefulWidget {
  const LockSlider(this.b, {super.key});
  final BikeStatus b;
  @override
  ConsumerState<LockSlider> createState() => _LockSliderState();
}

class _LockSliderState extends ConsumerState<LockSlider> {
  static const _knob = 54.0, _gap = 5.0;

  /// Where the finger has the knob, 0 (unlocked) to 1 (locked); null when it isn't held.
  double? _held;

  BikeStatus get b => widget.b;

  /// What to say when the lock can't be used: headline, short reason, full reason.
  (String, String, String)? get _blocked {
    final state = b.locked ? 'Locked' : 'Unlocked';
    if (!b.canControl) return (state, 'Locking isn’t available yet', "Locking isn't available yet. Please try again later.");
    final k = b.lockBlock;
    return switch (k?.code) {
      null => null,
      'moving' => ('Stop the bike to lock it', 'Riding now', k!.message),
      'staff_hold' => ('Locked by DandoEv', 'You can’t unlock it here', k!.message),
      'lost' => ('Reported stolen', 'Call DandoEv to unlock it', k!.message),
      'offline' => (state, 'Your bike isn’t online', k!.message),
      'no_device' => ('No tracker fitted', 'It can’t be locked from the app', k!.message),
      _ => (state, 'Can’t be changed right now', k!.message),
    };
  }

  void _explain(String why) => ScaffoldMessenger.of(context)
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(why)));

  void _toggle() {
    HapticFeedback.selectionClick();
    toggleLock(context, ref, locked: b.locked);
  }

  void _release() {
    final at = _held;
    setState(() => _held = null);
    if (at != null && (b.locked ? at < 0.35 : at > 0.65)) _toggle();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final busy = ref.watch(bikeControlProvider)['lock'];
    final blocked = busy == null ? _blocked : null;
    final on = busy != null ? busy.kind == 'lock' : b.locked;
    final canSlide = busy == null && blocked == null;
    final filled = on && blocked == null;
    final (title, sub) = switch (busy) {
      final k? => (k.kind == 'lock' ? 'Locking…' : 'Unlocking…', k.message ?? 'Waiting for your bike'),
      null when blocked != null => (blocked.$1, blocked.$2),
      null when b.locked => (
          'Slide to unlock',
          switch (b.lockedBy) { 'staff' => 'Locked by DandoEv', 'rider' => 'Locked by you', 'auto' => 'Locked itself while parked', _ => 'Locked' },
        ),
      null => ('Slide to lock', 'Unlocked, ready to ride'),
    };
    final move = _held != null || AppMotion.reduced(context) ? Duration.zero : AppMotion.state;

    final slider = LayoutBuilder(builder: (context, box) {
      final travel = box.maxWidth - _knob - _gap * 2;
      final at = canSlide ? (_held ?? (on ? 1.0 : 0.0)) : (on ? 1.0 : 0.0);
      return Semantics(
        button: true,
        liveRegion: true,
        label: canSlide ? (b.locked ? 'Unlock your bike' : 'Lock your bike') : title,
        value: sub,
        onTap: canSlide ? _toggle : blocked == null ? null : () => _explain(blocked.$3),
        excludeSemantics: true,
        child: GestureDetector(
          behavior: HitTestBehavior.opaque,
          onTap: blocked == null ? null : () => _explain(blocked.$3),
          onHorizontalDragStart: canSlide ? (_) => setState(() => _held = b.locked ? 1 : 0) : null,
          onHorizontalDragUpdate: canSlide ? (d) => setState(() => _held = ((_held ?? (b.locked ? 1 : 0)) + d.delta.dx / travel).clamp(0.0, 1.0)) : null,
          onHorizontalDragEnd: canSlide ? (_) => _release() : null,
          onHorizontalDragCancel: canSlide ? () => setState(() => _held = null) : null,
          child: AnimatedContainer(
            duration: AppMotion.reduced(context) ? Duration.zero : AppMotion.state,
            width: double.infinity,
            constraints: const BoxConstraints(minHeight: _knob + _gap * 2),
            decoration: BoxDecoration(color: filled ? c.primaryButton : c.stone, borderRadius: BorderRadius.circular(AppRadius.card)),
            child: Stack(alignment: Alignment.center, children: [
              Padding(
                // Clear of the knob, on whichever side it rests.
                padding: EdgeInsets.fromLTRB(on ? 12 : _knob + 12, 8, on ? _knob + 12 : 12, 8),
                child: Column(mainAxisSize: MainAxisSize.min, children: [
                  Text(title, textAlign: TextAlign.center, style: AppText.body.copyWith(fontSize: 17, height: 1.3, fontWeight: FontWeight.w600, color: filled ? Colors.white : c.ink)),
                  Text(sub, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, height: 1.35, color: filled ? Colors.white.withValues(alpha: 0.88) : c.ink2)),
                ]),
              ),
              AnimatedPositioned(
                duration: move,
                curve: Curves.easeOut,
                left: _gap + at * travel,
                top: _gap,
                bottom: _gap,
                width: _knob,
                child: DecoratedBox(
                  decoration: BoxDecoration(
                    color: filled ? Colors.white : blocked != null ? c.surface : c.primaryButton,
                    borderRadius: BorderRadius.circular(AppRadius.button),
                  ),
                  child: Icon(on ? Icons.lock_outline_rounded : Icons.lock_open_rounded, size: 24, color: filled ? (c.isDark ? c.primaryButton : c.brand) : blocked != null ? c.ink2 : Colors.white),
                ),
              ),
            ]),
          ),
        ),
      );
    });

    final code = b.lockBlock?.code;
    if (code != 'staff_hold' && code != 'lost') return slider;
    return Column(children: [
      slider,
      const SizedBox(height: 8),
      AppButton('Call support', kind: AppButtonKind.secondary, icon: Icons.call_outlined, onPressed: () => callSupport(context, ref)),
    ]);
  }
}
