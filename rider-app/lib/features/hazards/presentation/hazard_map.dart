import 'package:flutter/foundation.dart';
import 'package:flutter/gestures.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../map/presentation/map_screen.dart';

typedef HazardSpot = ({double lat, double lng});

/// A small map with one pin on the hazard. Tap the map, or hold and drag the pin, to
/// move it. With no [at] yet there is no pin, so a guess is never sent as the place.
class HazardMap extends StatelessWidget {
  const HazardMap({super.key, required this.at, required this.onMoved});
  final HazardSpot? at;
  final ValueChanged<HazardSpot> onMoved;

  static const _lagos = LatLng(6.5095, 3.3711);

  /// Test-only: the native map can't draw outside a real device.
  @visibleForTesting
  static Widget Function(HazardSpot? at, ValueChanged<HazardSpot> onMoved)? debugOverride;

  @override
  Widget build(BuildContext context) {
    if (debugOverride != null) return debugOverride!(at, onMoved);
    final pin = at == null ? null : LatLng(at!.lat, at!.lng);
    void move(LatLng p) => onMoved((lat: p.latitude, lng: p.longitude));
    return GoogleMap(
      initialCameraPosition: CameraPosition(target: pin ?? _lagos, zoom: pin == null ? 11 : 16),
      markers: {if (pin != null) Marker(markerId: const MarkerId('hazard'), position: pin, draggable: true, onDragEnd: move)},
      onTap: move,
      // The map sits in a scrolling page: a drag that starts on it moves the map, not the page.
      gestureRecognizers: {Factory<OneSequenceGestureRecognizer>(EagerGestureRecognizer.new)},
      myLocationButtonEnabled: false,
      zoomControlsEnabled: false,
      mapToolbarEnabled: false,
      rotateGesturesEnabled: false,
      tiltGesturesEnabled: false,
      style: context.colors.isDark ? MapScreen.darkMapStyle : null,
    );
  }
}
