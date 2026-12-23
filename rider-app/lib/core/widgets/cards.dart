import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

/// White (or dark surface) card with the hairline border used everywhere.
class InfoCard extends StatelessWidget {
  const InfoCard({super.key, required this.child, this.padding = const EdgeInsets.all(20), this.radius = AppRadius.card, this.onTap});
  final Widget child;
  final EdgeInsets padding;
  final double radius;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Material(
      color: c.surface,
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(radius), side: BorderSide(color: c.line)),
      clipBehavior: Clip.antiAlias,
      child: InkWell(onTap: onTap, child: Padding(padding: padding, child: child)),
    );
  }
}

/// "Label ........ value" row inside a card.
class KeyValueRow extends StatelessWidget {
  const KeyValueRow(this.label, this.value, {super.key, this.first = false, this.valueColor});
  final String label;
  final String value;
  final bool first;
  final Color? valueColor;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.symmetric(vertical: 14),
      decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: c.lineSoft))),
      child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Flexible(child: Text(label, style: AppText.row.copyWith(color: c.ink2, fontWeight: FontWeight.w400))),
        const SizedBox(width: 12),
        Flexible(child: Text(value, textAlign: TextAlign.end, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: valueColor ?? c.ink))),
      ]),
    );
  }
}

/// A list row with an icon tile, title, subtitle and optional chevron.
class IconRow extends StatelessWidget {
  const IconRow({super.key, required this.icon, required this.title, this.subtitle, this.tileColor, this.iconColor, this.onTap, this.divider = false});
  final IconData icon;
  final String title;
  final String? subtitle;
  final Color? tileColor;
  final Color? iconColor;
  final VoidCallback? onTap;
  final bool divider;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InkWell(
      onTap: onTap,
      child: Container(
        padding: const EdgeInsets.all(16),
        decoration: BoxDecoration(border: divider ? Border(top: BorderSide(color: c.lineSoft)) : null),
        child: Row(children: [
          Container(
            width: 40,
            height: 40,
            decoration: BoxDecoration(color: tileColor ?? c.stone, borderRadius: BorderRadius.circular(12)),
            child: Icon(icon, size: 20, color: iconColor ?? c.ink),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
              if (subtitle != null) ...[
                const SizedBox(height: 2),
                Text(subtitle!, style: AppText.caption.copyWith(color: c.caption)),
              ],
            ]),
          ),
          if (onTap != null) Icon(Icons.chevron_right_rounded, color: c.caption),
        ]),
      ),
    );
  }
}

/// Loading / error / empty states that match the cards.
class StateMessage extends StatelessWidget {
  const StateMessage({super.key, required this.title, this.body, this.onRetry, this.icon = Icons.wifi_off_rounded});
  final String title;
  final String? body;
  final VoidCallback? onRetry;
  final IconData icon;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.all(32),
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        Icon(icon, size: 32, color: c.caption),
        const SizedBox(height: 12),
        Text(title, style: AppText.heading, textAlign: TextAlign.center),
        if (body != null) ...[
          const SizedBox(height: 6),
          Text(body!, style: AppText.caption.copyWith(color: c.ink2), textAlign: TextAlign.center),
        ],
        if (onRetry != null) ...[
          const SizedBox(height: 16),
          TextButton(onPressed: onRetry, child: Text('Try again', style: TextStyle(color: c.brandOnSurface, fontWeight: FontWeight.w600))),
        ],
      ]),
    );
  }
}
