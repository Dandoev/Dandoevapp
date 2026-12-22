import 'package:material_ui/material_ui.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

enum AppButtonKind { primary, secondary, quiet }

/// The app's buttons: primary (filled), secondary (outlined) and quiet (text).
/// At least 52 px tall so they're easy to hit with gloves on.
class AppButton extends StatelessWidget {
  const AppButton(this.label, {super.key, this.onPressed, this.kind = AppButtonKind.primary, this.icon, this.loading = false});

  final String label;
  final VoidCallback? onPressed;
  final AppButtonKind kind;
  final IconData? icon;
  final bool loading;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final enabled = onPressed != null && !loading;
    final style = switch (kind) {
      AppButtonKind.primary => FilledButton.styleFrom(
          backgroundColor: c.primaryButton,
          foregroundColor: Colors.white,
          disabledBackgroundColor: c.primaryButton.withValues(alpha: 0.45),
          disabledForegroundColor: Colors.white.withValues(alpha: 0.85),
        ),
      AppButtonKind.secondary => FilledButton.styleFrom(
          backgroundColor: c.surface,
          foregroundColor: c.ink,
          side: BorderSide(color: c.line),
        ),
      AppButtonKind.quiet => FilledButton.styleFrom(backgroundColor: Colors.transparent, foregroundColor: c.brandOnSurface),
    };
    final child = loading
        ? SizedBox(
            width: 20,
            height: 20,
            child: CircularProgressIndicator(strokeWidth: 2, color: kind == AppButtonKind.primary ? Colors.white : c.brandOnSurface),
          )
        : Row(mainAxisSize: MainAxisSize.min, children: [
            if (icon != null) ...[Icon(icon, size: 20), const SizedBox(width: 10)],
            Flexible(child: Text(label, overflow: TextOverflow.ellipsis)),
          ]);
    return SizedBox(
      width: double.infinity,
      height: kind == AppButtonKind.quiet ? 44 : 56,
      child: FilledButton(
        onPressed: enabled ? onPressed : null,
        style: style.copyWith(
          shape: WidgetStatePropertyAll(RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.button))),
          textStyle: WidgetStatePropertyAll(AppText.row.copyWith(fontSize: 16, fontWeight: FontWeight.w600)),
          elevation: const WidgetStatePropertyAll(0),
        ),
        child: AnimatedSwitcher(duration: AppMotion.state, child: child),
      ),
    );
  }
}
