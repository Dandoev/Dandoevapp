// The map: bike, stations, service centres and road hazards, and its filters. Sample backend, stand-in map.
import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/settings/app_prefs.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/hazards/data/road_hazards.dart';
import 'package:dandoev_rider/features/map/presentation/map_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
  @override
  Future<void> save(String token) async {}
  @override
  Future<void> clear() async {}
}

void main() {
  late ProviderContainer c;
  var pins = <String>{};
  setUp(() => MapScreen.debugMapOverride = (_, markers, _) {
        pins = {for (final m in markers) m.markerId.value};
        return const SizedBox.expand();
      });
  tearDown(() => MapScreen.debugMapOverride = null);

  Future<void> settle(WidgetTester t) async {
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
  }

  Future<void> run(WidgetTester t, Future<void> Function() body, {Future<List<RoadHazard>> Function()? hazards, double text = 1, Size size = const Size(390, 2400)}) async {
    SharedPreferences.setMockInitialValues({'intro_seen': true});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = text;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    c = ProviderContainer(retry: (_, _) => null, overrides: [
      sessionStoreProvider.overrideWithValue(_Session()),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
      draftsProvider.overrideWithValue(Drafts(prefs)),
      appPrefsProvider.overrideWithValue(prefs),
      if (hazards != null) roadHazardsProvider.overrideWith((ref) => hazards()),
    ]);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await settle(t);
    c.read(routerProvider).go('/map');
    await settle(t);
    await body();
    await t.pumpWidget(const SizedBox());
    c.dispose();
    await t.pump(const Duration(minutes: 5));
  }

  testWidgets('everything is pinned, and each filter keeps its own (the bike always shows)', (t) => run(t, () async {
        expect(pins, {'bike', 'station-yaba', 'station-surulere', 'station-ebute-metta', 'centre-c1', 'centre-c2', 'hazard-h1'});
        expect(find.text('Flooding'), findsOneWidget);
        await t.tap(find.text('Service'));
        await settle(t);
        expect(pins, {'bike', 'centre-c1', 'centre-c2'});
        expect(find.text('Yaba station'), findsNothing);
        await t.tap(find.text('DandoEv Service, Yaba'));
        await settle(t);
        expect(find.text('Directions'), findsOneWidget);
        await t.tapAt(const Offset(200, 20));
        await settle(t);
        await t.tap(find.text('Hazards'));
        await settle(t);
        expect(pins, {'bike', 'hazard-h1'});
        await t.tap(find.text('Flooding')); // no map to move here: must not fail
        await settle(t);
        expect(t.takeException(), isNull);
      }));

  testWidgets('no hazards says so', (t) => run(t, () async {
        await t.tap(find.text('Hazards'));
        await settle(t);
        expect(find.text('No hazards reported right now'), findsOneWidget);
      }, hazards: () async => []));

  testWidgets('hazards that can’t load never read as "none"; the rest still shows', (t) => run(t, () async {
        expect(find.text('Yaba station'), findsOneWidget);
        await t.tap(find.text('Hazards'));
        await settle(t);
        expect(find.text("Couldn't load the map"), findsOneWidget);
        expect(find.text('No hazards reported right now'), findsNothing);
      }, hazards: () async => throw ApiException('offline')));

  testWidgets('fits a small phone with large text', (t) => run(t, () async => expect(t.takeException(), isNull), text: 1.6, size: const Size(320, 640)));
}
