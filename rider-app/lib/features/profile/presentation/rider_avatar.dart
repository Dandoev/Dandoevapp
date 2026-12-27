import 'package:cached_network_image/cached_network_image.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';

/// The rider's own photo in a circle, or a person icon when they have none, or it can't load.
class RiderAvatar extends StatelessWidget {
  const RiderAvatar(this.url, {super.key, required this.size});
  final String? url;
  final double size;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final none = Icon(Icons.person_outline_rounded, size: size * 0.54, color: c.ink);
    final u = url;
    return Container(
      width: size,
      height: size,
      clipBehavior: Clip.antiAlias,
      decoration: BoxDecoration(color: c.surface, shape: BoxShape.circle),
      foregroundDecoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: c.line)),
      child: u == null
          ? none
          : CachedNetworkImage(
              imageUrl: u,
              // The link is signed again every hour; the picture behind it is the same file.
              cacheKey: u.split('?').first,
              fit: BoxFit.cover,
              memCacheWidth: (size * MediaQuery.devicePixelRatioOf(context)).round(),
              fadeInDuration: const Duration(milliseconds: 220),
              placeholder: (_, _) => none,
              errorWidget: (_, _, _) => none,
            ),
    );
  }
}
