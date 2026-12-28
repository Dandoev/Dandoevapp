import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../bike/application/bike_providers.dart';
import '../../hazards/data/road_hazards.dart';
import '../../service/data/repair_models.dart';
import '../../service/presentation/service_centres_screen.dart' show CentreCard;
import '../../stations/application/station_providers.dart';
import '../../stations/data/station_models.dart';

enum MapFilter { all, stations, service, hazards }

final mapFilterProvider = NotifierProvider<_Filter, MapFilter>(_Filter.new);

class _Filter extends Notifier<MapFilter> {
  @override
  MapFilter build() => MapFilter.all;
  void set(MapFilter f) => state = f;
}

/// Screen 5: the bike (red), stations with ready counts (blue), service centres (green) and
/// approved road hazards (orange, with the area to avoid) (BRD GPS-01, SWAP-02, ROAD-03).
class MapScreen extends ConsumerStatefulWidget {
  const MapScreen({super.key});

  static const _lagos = LatLng(6.5095, 3.3711);

  /// Test-only: draws something in place of the native Google map, which can't
  /// render outside a real device (used by the store-screenshot test).
  @visibleForTesting
  static Widget Function(LatLng centre, Set<Marker> markers, bool dark)? debugMapOverride;

  static const darkMapStyle = _darkMapStyle;

  @override
  ConsumerState<MapScreen> createState() => _MapScreenState();
}

class _MapScreenState extends ConsumerState<MapScreen> {
  GoogleMapController? _map;

  /// Brings a pin into view and opens its label.
  Future<void> _show(String marker, double lat, double lng) async {
    try {
      await _map?.animateCamera(CameraUpdate.newLatLngZoom(LatLng(lat, lng), 15));
      await _map?.showMarkerInfoWindow(MarkerId(marker));
    } catch (_) {} // the map was closed, or the pin has just cleared
  }

  void _openCentre(ServiceCentre s) => showModalBottomSheet<void>(
        context: context,
        isScrollControlled: true,
        backgroundColor: context.colors.paper,
        builder: (_) => SafeArea(child: SingleChildScrollView(padding: const EdgeInsets.all(20), child: CentreCard(s, s.fromBikeKm))),
      );

  @override
  Widget build(BuildContext context) {
    final debugMapOverride = MapScreen.debugMapOverride;
    const lagos = MapScreen._lagos;
    final c = context.colors;
    final filter = ref.watch(mapFilterProvider);
    final bike = ref.watch(bikeStatusProvider).value;
    final stationList = ref.watch(stationsProvider), centreList = ref.watch(serviceCentresProvider), hazardList = ref.watch(roadHazardsProvider);
    bool on(MapFilter f) => filter == MapFilter.all || filter == f;
    final stations = on(MapFilter.stations) ? stationList.value ?? const <Station>[] : const <Station>[];
    final centres = on(MapFilter.service) ? centreList.value ?? const <ServiceCentre>[] : const <ServiceCentre>[];
    final hazards = on(MapFilter.hazards) ? hazardList.value ?? const <RoadHazard>[] : const <RoadHazard>[];
    final bikePos = bike?.lat != null ? LatLng(bike!.lat!, bike.lng!) : null;

    final markers = <Marker>{
      if (bikePos != null)
        Marker(
          markerId: const MarkerId('bike'),
          position: bikePos,
          infoWindow: const InfoWindow(title: 'Your bike'),
          zIndexInt: 2,
        ),
      for (final s in stations)
        Marker(
          markerId: MarkerId('station-${s.id}'),
          position: LatLng(s.lat, s.lng),
          icon: BitmapDescriptor.defaultMarkerWithHue(s.open ? BitmapDescriptor.hueBlue : BitmapDescriptor.hueAzure),
          infoWindow: InfoWindow(title: s.name, snippet: s.open ? '${s.ready} ready' : 'Closed', onTap: () => context.push('/station/${s.id}')),
        ),
      for (final s in centres)
        Marker(
          markerId: MarkerId('centre-${s.id}'),
          position: LatLng(s.lat, s.lng),
          icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueGreen),
          infoWindow: InfoWindow(title: s.name, snippet: 'Service centre, ${s.open ? 'open now' : 'closed now'}', onTap: () => _openCentre(s)),
        ),
      for (final h in hazards)
        Marker(
          markerId: MarkerId('hazard-${h.id}'),
          position: LatLng(h.lat, h.lng),
          icon: BitmapDescriptor.defaultMarkerWithHue(BitmapDescriptor.hueOrange),
          infoWindow: InfoWindow(title: h.title, snippet: h.note ?? 'Reported ${Fmt.ago(h.at)}'),
          zIndexInt: 1,
        ),
    };
    final lists = [
      if (on(MapFilter.hazards)) hazardList,
      if (on(MapFilter.stations)) stationList,
      if (on(MapFilter.service)) centreList,
    ];
    final empty = stations.isEmpty && centres.isEmpty && hazards.isEmpty;

    return Scaffold(
      body: Stack(
        children: [
          if (debugMapOverride != null)
            debugMapOverride(bikePos ?? lagos, markers, c.isDark)
          else
            GoogleMap(
              initialCameraPosition: CameraPosition(target: bikePos ?? lagos, zoom: 14),
              onMapCreated: (m) => _map = m,
              padding: EdgeInsets.only(bottom: MediaQuery.sizeOf(context).height * 0.24), // clear of the list
              markers: markers,
              circles: {
                for (final h in hazards)
                  if (h.radiusM != null)
                    Circle(circleId: CircleId(h.id), center: LatLng(h.lat, h.lng), radius: h.radiusM!, strokeWidth: 1, strokeColor: c.warn, fillColor: c.warn.withValues(alpha: 0.16)),
              },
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
                                      padding: const EdgeInsets.symmetric(horizontal: 4),
                                      child: FittedBox(fit: BoxFit.scaleDown, child: Text(switch (f) {
                                        MapFilter.all => 'All',
                                        MapFilter.stations => 'Stations',
                                        MapFilter.service => 'Service',
                                        MapFilter.hazards => 'Hazards',
                                      }, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: filter == f ? c.paper : c.ink2))),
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
                      child: Wrap(
                        alignment: WrapAlignment.spaceBetween,
                        crossAxisAlignment: WrapCrossAlignment.center,
                        spacing: 12,
                        children: [
                          Text('Near you', style: AppText.heading),
                          if (bike != null) Text('Bike seen ${Fmt.ago(bike.lastSeenAt)}', style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
                        ],
                      ),
                    ),
                    for (final h in hazards)
                      ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                        onTap: () => _show('hazard-${h.id}', h.lat, h.lng),
                        title: Text(h.title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                        subtitle: Text([?h.note, 'Reported ${Fmt.ago(h.at)}'].join(' · '), style: AppText.caption.copyWith(color: c.caption)),
                        trailing: Icon(Icons.warning_amber_rounded, color: c.warn, semanticLabel: 'Road hazard'),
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
                    for (final s in centres)
                      ListTile(
                        contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                        onTap: () => _openCentre(s),
                        title: Text(s.name, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                        subtitle: Text([if (s.fromBikeKm != null) '${s.fromBikeKm} km', s.open ? s.hours : 'Closed now'].join(' · '), style: AppText.caption.copyWith(color: c.caption)),
                        trailing: Icon(Icons.build_outlined, size: 20, color: c.pos, semanticLabel: 'Service centre'),
                      ),
                    if (empty)
                      if (lists.any((l) => l.isLoading && !l.hasValue))
                        const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator()))
                      else if (lists.any((l) => l.hasError))
                        StateMessage(
                          title: "Couldn't load the map",
                          body: 'Check your connection and try again.',
                          onRetry: () {
                            ref.invalidate(stationListProvider);
                            ref.invalidate(serviceCentresProvider);
                            ref.invalidate(roadHazardsProvider);
                          },
                        )
                      else
                        StateMessage(
                          icon: filter == MapFilter.hazards ? Icons.check_circle_outline_rounded : Icons.place_outlined,
                          title: switch (filter) {
                            MapFilter.hazards => 'No hazards reported right now',
                            MapFilter.service => 'No service centres listed yet',
                            _ => 'No stations yet',
                          },
                        ),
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
}

const _darkMapStyle =
    '[{"elementType":"geometry","stylers":[{"color":"#1a1a1e"}]},'
    '{"elementType":"labels.text.fill","stylers":[{"color":"#8e8e99"}]},'
    '{"elementType":"labels.text.stroke","stylers":[{"color":"#121214"}]},'
    '{"featureType":"road","elementType":"geometry","stylers":[{"color":"#2a2a30"}]},'
    '{"featureType":"water","elementType":"geometry","stylers":[{"color":"#1b2633"}]},'
    '{"featureType":"poi","stylers":[{"visibility":"off"}]}]';
