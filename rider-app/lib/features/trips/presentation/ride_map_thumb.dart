import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../data/trip_providers.dart';

/// A small picture of where a ride went, or a route icon when it has none or it can't load.
class RideMapThumb extends ConsumerWidget {
  const RideMapThumb(this.id, {super.key});
  final String id;

  static const double size = 72;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final png = ref.watch(rideMapProvider((id: id, dark: c.isDark))).value;
    final none = Icon(Icons.route_rounded, color: c.caption);
    return ExcludeSemantics(
      child: Container(
        width: size,
        height: size,
        clipBehavior: Clip.antiAlias,
        decoration: BoxDecoration(color: c.stone, borderRadius: BorderRadius.circular(12)),
        child: png == null ? none : Image.memory(png, fit: BoxFit.cover, gaplessPlayback: true, errorBuilder: (_, _, _) => none),
      ),
    );
  }
}
