import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../bike/application/bike_providers.dart';
import '../../stations/application/station_providers.dart';
import '../../stations/data/station_models.dart';

enum MapFilter { all, stations, incidents }

final mapFilterProvider = NotifierProvider<_Filter, MapFilter>(_Filter.new);

class _Filter extends Notifier<MapFilter> {
  @override
  MapFilter build() => MapFilter.all;
  void set(MapFilter f) => state = f;
}

/// Screen 5: the bike, stations with ready counts, and approved road incidents
/// (BRD GPS-01, SWAP-02, ROAD-03). Road incidents arrive with the alerts feed.
class MapScreen extends ConsumerWidget {
  const MapScreen({super.key});

  static const _lagos = LatLng(6.5095, 3.3711);

  /// Test-only: draws something in place of the native Google map, which can't
  /// render outside a real device (used by the store-screenshot test).
  @visibleForTesting
  static Widget Function(LatLng centre, Set<Marker> markers, bool dark)? debugMapOverride;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final filter = ref.watch(mapFilterProvider);
    final bike = ref.watch(bikeStatusProvider).value;
    final stations = ref.watch(stationsProvider).value ?? const <Station>[];
    final bikePos = bike?.lat != null ? LatLng(bike!.lat!, bike.lng!) : null;

    final markers = <Marker>{
      if (bikePos != null)
        Marker(
          markerId: const MarkerId('bike'),
          position: bikePos,
          infoWindow: const InfoWindow(title: 'Your bike'),
          zIndexInt: 2,
        ),
      if (filter != MapFilter.incidents)
        for (final s in stations)
          Marker(
            markerId: MarkerId(s.id),
            position: LatLng(s.lat, s.lng),
            icon: BitmapDescriptor.defaultMarkerWithHue(s.open ? BitmapDescriptor.hueBlue : BitmapDescriptor.hueAzure),
            infoWindow: InfoWindow(title: s.name, snippet: s.open ? '${s.ready} ready' : 'Closed', onTap: () => context.push('/station/${s.id}')),
          ),
    };

    return Scaffold(
      body: Stack(
        children: [
          if (debugMapOverride != null)
            debugMapOverride!(bikePos ?? _lagos, markers, c.isDark)
          else
            GoogleMap(
              initialCameraPosition: CameraPosition(target: bikePos ?? _lagos, zoom: 14),
              markers: markers,
              myLocationButtonEnabled: false,
              zoomControlsEnabled: false,
              mapToolbarEnabled: false,
              style: c.isDark ? _darkMapStyle : null,
            ),
          SafeArea(
            child: Padding(
              padding: const EdgeInsets.all(16),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.end,
                children: [
                  Row(
                    children: [
                      Expanded(
                        child: Container(
                          height: 44,
                          padding: const EdgeInsets.all(4),
                          decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(14), boxShadow: _shadow),
                          child: Row(
                            children: [
                              for (final f in MapFilter.values)
                                Expanded(
                                  child: GestureDetector(
                                    onTap: () => ref.read(mapFilterProvider.notifier).set(f),
                                    child: AnimatedContainer(
                                      duration: AppMotion.state,
                                      alignment: Alignment.center,
                                      decoration: BoxDecoration(color: filter == f ? c.ink : Colors.transparent, borderRadius: BorderRadius.circular(10)),
                                      child: Text(switch (f) {
                                        MapFilter.all => 'All',
                                        MapFilter.stations => 'Stations',
                                        MapFilter.incidents => 'Incidents',
                                      }, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: filter == f ? c.paper : c.ink2)),
                                    ),
                                  ),
                                ),
                            ],
                          ),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(height: 12),
                  FilledButton.icon(
                    onPressed: () => context.push('/report'),
                    icon: const Icon(Icons.add_rounded, size: 18),
                    label: const Text('Report hazard'),
                    style: FilledButton.styleFrom(
                      backgroundColor: c.ink,
                      foregroundColor: c.paper,
                      minimumSize: const Size(0, 44),
                      textStyle: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600),
                    ),
                  ),
                ],
              ),
            ),
          ),
          DraggableScrollableSheet(
            initialChildSize: 0.3,
            minChildSize: 0.12,
            maxChildSize: 0.7,
            builder: (context, scroll) => DecoratedBox(
              decoration: const BoxDecoration(
                borderRadius: BorderRadius.vertical(top: Radius.circular(24)),
                boxShadow: _shadow,
              ),
              // The sheet's colour lives on a Material so station rows show their tap ripple.
              child: Material(
                color: c.surface,
                borderRadius: const BorderRadius.vertical(top: Radius.circular(24)),
                clipBehavior: Clip.antiAlias,
                child: ListView(
                  controller: scroll,
                  padding: EdgeInsets.zero,
                  children: [
                    Center(
                      child: Container(
                        margin: const EdgeInsets.symmetric(vertical: 10),
                        width: 36,
                        height: 4,
                        decoration: BoxDecoration(color: c.line, borderRadius: BorderRadius.circular(2)),
                      ),
                    ),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(20, 0, 20, 6),
                      child: Row(
                        children: [
                          Expanded(child: Text('Near you', style: AppText.heading)),
                          if (bike != null) Text('Bike seen ${Fmt.ago(bike.lastSeenAt)}', style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
                        ],
                      ),
                    ),
                    for (final s in stations)
                      ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                        onTap: () => context.push('/station/${s.id}'),
                        title: Text(s.name, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                        subtitle: Text('${s.distanceKm} km · ${s.open ? s.hours : 'Closed now'}', style: AppText.caption.copyWith(color: c.caption)),
                        trailing: Column(
                          mainAxisAlignment: MainAxisAlignment.center,
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Text('${s.ready}', style: AppText.number.copyWith(fontSize: 18, color: s.open ? c.brandOnSurface : c.caption)),
                            Text('ready', style: AppText.caption.copyWith(fontSize: 11, color: c.caption)),
                          ],
                        ),
                      ),
                    if (stations.isEmpty) const StateMessage(title: 'Looking for stations…', icon: Icons.bolt_rounded),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  static const _shadow = [BoxShadow(color: Color(0x14151622), blurRadius: 24, offset: Offset(0, 8))];

  static const _darkMapStyle =
      '[{"elementType":"geometry","stylers":[{"color":"#1a1a1e"}]},'
      '{"elementType":"labels.text.fill","stylers":[{"color":"#8e8e99"}]},'
      '{"elementType":"labels.text.stroke","stylers":[{"color":"#121214"}]},'
      '{"featureType":"road","elementType":"geometry","stylers":[{"color":"#2a2a30"}]},'
      '{"featureType":"water","elementType":"geometry","stylers":[{"color":"#1b2633"}]},'
      '{"featureType":"poi","stylers":[{"visibility":"off"}]}]';
}
