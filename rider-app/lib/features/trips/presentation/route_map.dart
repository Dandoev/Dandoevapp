import 'dart:math' as math;

import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../map/presentation/map_screen.dart';
import '../data/trip_models.dart';

/// The ride drawn on the map, from where it started (hollow) to where it ended (solid).
class RouteMap extends StatelessWidget {
  const RouteMap(this.points, {super.key, this.onTap});
  final List<RoutePoint> points; // two or more
  final VoidCallback? onTap;

  /// Test-only: the native map can't draw outside a real device.
  @visibleForTesting
  static Widget Function(List<RoutePoint> points)? debugOverride;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    if (debugOverride != null) return debugOverride!(points);
    final path = [for (final p in points) LatLng(p.lat, p.lng)];
    final bounds = LatLngBounds(
      southwest: LatLng(points.map((p) => p.lat).reduce(math.min), points.map((p) => p.lng).reduce(math.min)),
      northeast: LatLng(points.map((p) => p.lat).reduce(math.max), points.map((p) => p.lng).reduce(math.max)),
    );
    CircleMarker end(String id, LatLng at, Color fill) => CircleMarker(circleId: id, at: at, fill: fill, stroke: c.brandOnSurface);
    return GoogleMap(
      initialCameraPosition: CameraPosition(target: path[path.length ~/ 2], zoom: 13),
      polylines: {Polyline(polylineId: const PolylineId('ride'), points: path, color: c.brandOnSurface, width: 5, jointType: JointType.round, startCap: Cap.roundCap, endCap: Cap.roundCap)},
      circles: {end('start', path.first, Colors.white).circle, end('end', path.last, c.brandOnSurface).circle},
      // The bounds only fit once the map has a size.
      onMapCreated: (m) => Future<void>.delayed(const Duration(milliseconds: 200), () => m.moveCamera(CameraUpdate.newLatLngBounds(bounds, 36))).catchError((_) {}),
      onTap: onTap == null ? null : (_) => onTap!(),
      myLocationButtonEnabled: false,
      zoomControlsEnabled: false,
      mapToolbarEnabled: false,
      rotateGesturesEnabled: false,
      tiltGesturesEnabled: false,
      style: c.isDark ? MapScreen.darkMapStyle : null,
    );
  }
}

/// A round marker at one end of the ride.
class CircleMarker {
  CircleMarker({required String circleId, required LatLng at, required Color fill, required Color stroke})
      : circle = Circle(circleId: CircleId(circleId), center: at, radius: 45, fillColor: fill, strokeColor: stroke, strokeWidth: 4, zIndex: 2);
  final Circle circle;
}
