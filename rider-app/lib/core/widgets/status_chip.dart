import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

enum ChipTone { good, attention, critical, neutral, brand }

/// Small rounded status label. Always carries a word, never colour alone.
class StatusChip extends StatelessWidget {
  const StatusChip(this.label, {super.key, this.tone = ChipTone.neutral, this.dot = false});
  final String label;
  final ChipTone tone;
  final bool dot;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (bg, fg) = switch (tone) {
      ChipTone.good => (c.posTint, c.pos),
      ChipTone.attention => (c.warnTint, c.warn),
      ChipTone.critical => (c.critTint, c.crit),
      ChipTone.neutral => (c.stone, c.ink2),
      ChipTone.brand => (c.tint, c.brandOnSurface),
    };
    return Container(
      height: 28,
      padding: const EdgeInsets.symmetric(horizontal: 10),
      decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(14)),
      child: Row(mainAxisSize: MainAxisSize.min, children: [
        if (dot) ...[
          Container(width: 6, height: 6, decoration: BoxDecoration(color: fg, shape: BoxShape.circle)),
          const SizedBox(width: 6),
        ],
        Flexible(child: Text(label, maxLines: 1, overflow: TextOverflow.ellipsis, style: AppText.caption.copyWith(fontSize: 12, fontWeight: FontWeight.w600, color: fg))),
      ]),
    );
  }
}
