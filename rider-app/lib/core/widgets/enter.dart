import 'package:material_ui/material_ui.dart';

import '../theme/app_theme.dart';

/// The app's one entrance animation: fade in and rise 8 px over 420 ms.
/// [order] staggers siblings by 80 ms. Does nothing under reduced motion.
class Enter extends StatelessWidget {
  const Enter({super.key, required this.child, this.order = 0});
  final Widget child;
  final int order;

  @override
  Widget build(BuildContext context) {
    if (AppMotion.reduced(context)) return child;
    final delay = order * 80;
    final total = AppMotion.enter.inMilliseconds + delay;
    return TweenAnimationBuilder<double>(
      tween: Tween(begin: 0, end: 1),
      duration: Duration(milliseconds: total),
      builder: (context, v, child) {
        final t = AppMotion.curve.transform(((v * total - delay) / AppMotion.enter.inMilliseconds).clamp(0.0, 1.0));
        return Opacity(opacity: t, child: Transform.translate(offset: Offset(0, 8 * (1 - t)), child: child));
      },
      child: child,
    );
  }
}
