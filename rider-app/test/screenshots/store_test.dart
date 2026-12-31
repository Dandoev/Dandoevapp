// The raw app screens behind the App Store and Google Play pictures, drawn by Flutter at
// each device's real size. tool/store/make.js then adds the captions, status bar and frame.
//
//   flutter test --run-skipped --tags screenshots test/screenshots/store_test.dart
//   node tool/store/make.js
//
// Output: build/store-raw/<device>/*.png. Sample data only, no server and no real rider.
@Tags(['screenshots'])
library;

import 'dart:async';
import 'dart:io';
import 'dart:ui' as ui;

import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/network/mock_backend.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_3d.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_photo.dart';
import 'package:dandoev_rider/features/swap/application/swap_controller.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart' show RenderRepaintBoundary;
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'screenshots_test.dart' show MemorySession, loadFonts;

/// Folder, platform, logical size, pixel ratio, status bar and home bar heights.
const devices = [
  ('iphone-6.3', TargetPlatform.iOS, Size(402, 874), 3.0, 62.0, 34.0),
  ('iphone-6.9', TargetPlatform.iOS, Size(440, 956), 3.0, 62.0, 34.0),
  ('ipad-13', TargetPlatform.iOS, Size(1032, 1376), 2.0, 32.0, 20.0),
  ('android-phone', TargetPlatform.android, Size(412, 824), 3.0, 36.0, 20.0),
  ('android-tablet-7', TargetPlatform.android, Size(600, 960), 2.0, 32.0, 20.0),
  ('android-tablet-10', TargetPlatform.android, Size(800, 1280), 2.0, 32.0, 20.0),
];

/// The sample bike sits at 17%; the first picture shows one with a good charge.
class _ChargedClient extends ApiClient {
  _ChargedClient(super.session) : super(mock: true);

  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async {
    final r = await super.get(path, query: query);
    if (path != '/api/rider/bike') return r;
    final bike = r['bike'];
    final to = bike is Map<String, dynamic> ? bike : r;
    to['chargePercent'] = 78;
    to['rangeKm'] = 47; // 60 km when full
    return r;
  }
}

void main() {
  setUpAll(loadFonts);
  final photo = MemoryImage(File('../public/bikes/DandoEv_X5_Lite-removebg-preview.png').readAsBytesSync());
  BikePhoto.debugImage = photo;

  for (final (folder, platform, size, ratio, top, bottom) in devices) {
    Future<void> shot(WidgetTester t, String name, String route, {bool charged = false, Future<void> Function(ProviderContainer)? after}) async {
      debugDefaultTargetPlatformOverride = platform;
      t.view.physicalSize = size * ratio;
      t.view.devicePixelRatio = ratio;
      t.view.padding = FakeViewPadding(top: top * ratio, bottom: bottom * ratio);
      t.view.viewPadding = FakeViewPadding(top: top * ratio, bottom: bottom * ratio);
      SharedPreferences.setMockInitialValues({'intro_seen': true});
      final prefs = await SharedPreferences.getInstance();
      final c = ProviderContainer(overrides: [
        sessionStoreProvider.overrideWithValue(MemorySession('sample-token')),
        apiClientProvider.overrideWith((ref) => charged ? _ChargedClient(ref.watch(sessionStoreProvider)) : ApiClient(ref.watch(sessionStoreProvider), mock: true)),
        draftsProvider.overrideWithValue(Drafts(prefs)),
      ]);
      Future<void> settle(int n) async {
        for (var i = 0; i < n; i++) {
          await t.pump(const Duration(milliseconds: 300));
        }
      }

      await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RepaintBoundary(key: ValueKey('screen'), child: RiderApp())));
      final app = t.element(find.byType(RiderApp));
      await t.runAsync(() => precacheImage(photo, app));
      for (final m in Bike3DModel.values) {
        for (final lit in [false, true]) {
          await t.runAsync(() => precacheImage(AssetImage(m.still(dark: lit)), app));
        }
      }
      await settle(6);
      c.read(routerProvider).go(route);
      await settle(8);
      if (after != null) {
        await after(c);
        await settle(8);
      }
      await t.pump(const Duration(seconds: 2));
      final box = t.renderObject<RenderRepaintBoundary>(find.byKey(const ValueKey('screen')));
      final png = await t.runAsync(() async {
        final image = await box.toImage(pixelRatio: ratio);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();
        return data!.buffer.asUint8List();
      });
      File('build/store-raw/$folder/$name.png')
        ..parent.createSync(recursive: true)
        ..writeAsBytesSync(png!);
      expect(t.takeException(), isNull);

      await t.pumpWidget(const SizedBox());
      c.dispose();
      await t.pump(const Duration(minutes: 5));
      debugDefaultTargetPlatformOverride = null;
      t.view.reset();
    }

    group(folder, () {
      testWidgets('bike', (t) => shot(t, 'bike', '/bike', charged: true));
      testWidgets('station', (t) => shot(t, 'station', '/station/yaba'));
      testWidgets('swap', (t) {
        MockBackend.debugSwapAge = const Duration(seconds: 15); // the new battery's door is open
        addTearDown(() => MockBackend.debugSwapAge = Duration.zero);
        return shot(t, 'swap', '/swap/yaba', after: (c) async => unawaited(c.read(swapControllerProvider('yaba').notifier).start()));
      });
      testWidgets('security', (t) => shot(t, 'security', '/security'));
      testWidgets('trips', (t) => shot(t, 'trips', '/trips'));
      testWidgets('alerts', (t) => shot(t, 'alerts', '/alerts'));
      testWidgets('service', (t) => shot(t, 'service', '/service'));
      testWidgets('emergency', (t) => shot(t, 'emergency', '/emergency'));
    });
  }
}
