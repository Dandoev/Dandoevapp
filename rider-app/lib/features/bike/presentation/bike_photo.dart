import 'package:cached_network_image/cached_network_image.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';

/// The photo on a white card: catalogue photos can have a white background.
class BikePhotoCard extends StatelessWidget {
  const BikePhotoCard(this.url, {super.key, required this.height, this.width});
  final String url;
  final double height;
  final double? width;

  @override
  Widget build(BuildContext context) => Container(
        width: width,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(color: Colors.white, borderRadius: BorderRadius.circular(AppRadius.card)),
        child: BikePhoto(url, height: height - 24),
      );
}

/// The photo of the rider's own bike model, set by staff in the catalogue. Kept on the
/// phone after the first load. With no photo, or offline before the first load, a plain
/// bike icon stands in: never a picture of some other bike.
class BikePhoto extends StatelessWidget {
  const BikePhoto(this.url, {super.key, required this.height});
  final String? url;
  final double height;

  /// Test-only: stands in for the download (used by the screenshot test).
  @visibleForTesting
  static ImageProvider? debugImage;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final none = Center(child: Icon(Icons.pedal_bike_rounded, size: height * 0.4, color: c.caption.withValues(alpha: 0.5)));
    final u = url;
    return Semantics(
      label: 'Photo of your bike',
      image: true,
      child: SizedBox(
        height: height,
        width: double.infinity,
        child: debugImage != null
            ? Image(image: debugImage!, fit: BoxFit.contain)
            : u == null
                ? none
                : CachedNetworkImage(
                    imageUrl: u,
                    fit: BoxFit.contain,
                    memCacheHeight: (height * MediaQuery.devicePixelRatioOf(context)).round(),
                    fadeInDuration: const Duration(milliseconds: 220),
                    placeholder: (_, _) => const SizedBox.shrink(),
                    errorWidget: (_, _, _) => none,
                  ),
      ),
    );
  }
}
