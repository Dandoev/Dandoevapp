import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/features/bike/application/bike_providers.dart';
import 'package:dandoev_rider/features/bike/data/bike_models.dart';
import 'package:dandoev_rider/features/hazards/presentation/hazard_map.dart';
import 'package:dandoev_rider/features/hazards/presentation/report_screen.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
}

/// The sample backend, keeping what the screen sent.
class _Api extends ApiClient {
  _Api(super.session) : super(mock: true);
  final sent = <Map<String, dynamic>>[];
  @override
  Future<Map<String, dynamic>> post(String path, Object? body, {String? idempotencyKey}) async {
    sent.add(body! as Map<String, dynamic>);
    return {'id': 'RPT-1', 'status': 'in_review'};
  }
}

// Phone location has no plugin in tests, so the screen falls back to the bike's position.
void main() {
  late _Api api;
  HazardSpot? pin;
  late ValueChanged<HazardSpot> move;

  Future<void> show(WidgetTester t, {HazardSpot? bikeAt}) async {
    SharedPreferences.setMockInitialValues({});
    final prefs = await SharedPreferences.getInstance();
    api = _Api(_Session());
    HazardMap.debugOverride = (at, onMoved) {
      pin = at;
      move = onMoved;
      return const SizedBox.expand();
    };
    addTearDown(() => HazardMap.debugOverride = null);
    // Answer the location plugin (one channel per platform): with no answer the screen waits for ever.
    for (final name in ['flutter.baseflow.com/geolocator', 'flutter.baseflow.com/geolocator_android', 'flutter.baseflow.com/geolocator_apple']) {
      final channel = MethodChannel(name);
      t.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, (_) async => throw MissingPluginException());
      addTearDown(() => t.binding.defaultBinaryMessenger.setMockMethodCallHandler(channel, null));
    }
    t.view.physicalSize = const Size(390, 844);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    final bike = BikeStatus.fromJson({
      'model': 'DandoEv X2',
      'chassis': 'DEV1',
      'lastSeenAt': DateTime.now().toUtc().toIso8601String(),
      if (bikeAt != null) 'position': {'lat': bikeAt.lat, 'lng': bikeAt.lng},
    });
    final c = ProviderContainer(overrides: [
      draftsProvider.overrideWithValue(Drafts(prefs)),
      apiClientProvider.overrideWithValue(api),
      bikeStatusProvider.overrideWith((ref) async => bike),
    ]);
    addTearDown(c.dispose);
    c.listen(bikeStatusProvider, (_, _) {});
    await c.read(bikeStatusProvider.future);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: MaterialApp(theme: AppTheme.light(), home: const ReportScreen())));
    await t.pumpAndSettle();
  }

  testWidgets('the pin starts at the known place, and the moved pin is what gets sent', (t) async {
    await show(t, bikeAt: (lat: 6.51, lng: 3.37));
    expect(pin, (lat: 6.51, lng: 3.37));
    move((lat: 6.52, lng: 3.38));
    await t.pump();
    expect(pin, (lat: 6.52, lng: 3.38));

    await t.tap(find.text('Flooding'));
    await t.pump();
    await t.tap(find.text('Send report'));
    await t.pumpAndSettle();
    expect(api.sent.single, containsPair('lat', 6.52));
    expect(api.sent.single, containsPair('lng', 3.38));
    expect(find.text('Thanks, report sent'), findsOneWidget);
  });

  testWidgets('with no known place nothing is sent until the rider taps the map', (t) async {
    await show(t);
    expect(pin, isNull);
    await t.tap(find.text('Crash'));
    await t.pump();
    await t.tap(find.text('Send report'));
    await t.pumpAndSettle();
    expect(api.sent, isEmpty);
    expect(find.text('Tap the map to show where the hazard is.', skipOffstage: false), findsOneWidget);

    move((lat: 6.6, lng: 3.4));
    await t.pump();
    await t.tap(find.text('Send report'));
    await t.pumpAndSettle();
    expect(api.sent.single, containsPair('lat', 6.6));
  });
}
