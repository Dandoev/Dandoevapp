// Store screenshots of every main screen, for iPhone and Android, light and dark.
// Rendered by Flutter's engine against the built-in sample backend (no server, no device).
//
//   flutter test --run-skipped --tags screenshots test/screenshots
//
// Output: screenshots/ios/*.png (1290×2796, App Store 6.7"/6.9") and
//         screenshots/android/*.png (1080×2160, Google Play phone).
// The Google map is a native view, so the Map screen draws a stand-in street map.
@Tags(['screenshots'])
library;

import 'dart:async';
import 'dart:io';
import 'dart:math' as math;
import 'dart:ui' as ui;

import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/network/mock_backend.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/auth/application/auth_controller.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_3d.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_photo.dart';
import 'package:dandoev_rider/features/hazards/presentation/hazard_map.dart';
import 'package:dandoev_rider/features/map/presentation/map_screen.dart';
import 'package:dandoev_rider/features/swap/application/swap_controller.dart';
import 'package:dandoev_rider/features/trips/data/trip_models.dart';
import 'package:dandoev_rider/features/trips/presentation/route_map.dart';
import 'package:google_maps_flutter/google_maps_flutter.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/rendering.dart' show RenderRepaintBoundary;
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class MemorySession extends SessionStore {
  MemorySession([this._t]);
  String? _t;
  @override
  Future<String?> token() async => _t;
  @override
  Future<void> save(String token) async => _t = token;
  @override
  Future<void> clear() async => _t = null;
}

class Device {
  const Device(this.folder, this.platform, this.size, this.ratio);
  final String folder;
  final TargetPlatform platform;
  final Size size; // logical pixels
  final double ratio;
}

const devices = [
  Device('ios', TargetPlatform.iOS, Size(430, 932), 3), // 1290 × 2796
  Device('android', TargetPlatform.android, Size(360, 720), 3), // 1080 × 2160
];

Future<void> loadFonts() async {
  final inter = FontLoader('InterTight');
  for (final w in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
    inter.addFont(rootBundle.load('assets/fonts/InterTight-$w.ttf'));
  }
  await inter.load();
  final root = Platform.environment['FLUTTER_ROOT'];
  final iconFile = File('$root/bin/cache/artifacts/material_fonts/MaterialIcons-Regular.otf');
  if (root != null && iconFile.existsSync()) {
    final bytes = iconFile.readAsBytesSync();
    for (final family in ['MaterialIcons', 'packages/material_ui/MaterialIcons']) {
      await (FontLoader(family)..addFont(Future.value(ByteData.sublistView(bytes)))).load();
    }
  }
}

/// Stand-in for the native Google map: a street grid with pins at the real
/// marker positions (zoom ~14 around the centre).
Widget fakeMap(LatLng centre, Set<Marker> markers, bool dark) =>
    CustomPaint(painter: _FakeMapPainter(centre, markers, dark), size: Size.infinite);

class _FakeMapPainter extends CustomPainter {
  _FakeMapPainter(this.centre, this.markers, this.dark);
  final LatLng centre;
  final Set<Marker> markers;
  final bool dark;

  @override
  void paint(Canvas canvas, Size size) {
    final land = dark ? const Color(0xFF1D1F33) : const Color(0xFFEDEBE6);
    final road = dark ? const Color(0xFF2C2F48) : const Color(0xFFFFFFFF);
    final major = dark ? const Color(0xFF3A3E5C) : const Color(0xFFF6D98B);
    final water = dark ? const Color(0xFF14263A) : const Color(0xFFB9D3EE);
    final park = dark ? const Color(0xFF1C2B27) : const Color(0xFFCFE5C8);
    canvas.drawRect(Offset.zero & size, Paint()..color = land);
    // Lagoon along the right edge, a couple of parks.
    canvas.drawPath(
      Path()
        ..moveTo(size.width * 0.78, 0)
        ..quadraticBezierTo(size.width * 0.62, size.height * 0.45, size.width * 0.84, size.height)
        ..lineTo(size.width, size.height)
        ..lineTo(size.width, 0)
        ..close(),
      Paint()..color = water,
    );
    final parkPaint = Paint()..color = park;
    canvas.drawRRect(RRect.fromLTRBR(size.width * 0.08, size.height * 0.52, size.width * 0.3, size.height * 0.62, const Radius.circular(6)), parkPaint);
    canvas.drawRRect(RRect.fromLTRBR(size.width * 0.42, size.height * 0.2, size.width * 0.56, size.height * 0.27, const Radius.circular(6)), parkPaint);
    // Minor streets, slightly skewed so it doesn't look like graph paper.
    final minor = Paint()..color = road..strokeWidth = 5;
    for (var x = -size.height * 0.1; x < size.width; x += 46) {
      canvas.drawLine(Offset(x, 0), Offset(x + size.height * 0.1, size.height), minor);
    }
    for (var y = 0.0; y < size.height; y += 52) {
      canvas.drawLine(Offset(0, y), Offset(size.width, y - 18), minor);
    }
    // Two main roads.
    final big = Paint()..color = major..strokeWidth = 11;
    canvas.drawLine(Offset(0, size.height * 0.38), Offset(size.width, size.height * 0.33), big);
    canvas.drawLine(Offset(size.width * 0.34, 0), Offset(size.width * 0.44, size.height), big);

    // Pins. At zoom 14, one degree is ~23,000 logical px on screen.
    const scale = 23000.0;
    final mid = Offset(size.width / 2, size.height * 0.48);
    for (final m in markers) {
      final p = mid + Offset((m.position.longitude - centre.longitude) * scale, -(m.position.latitude - centre.latitude) * scale);
      if (!(Offset.zero & size).contains(p)) continue;
      final isBike = m.markerId.value == 'bike';
      final colour = isBike ? const Color(0xFF3DDC97) : const Color(0xFF2E3192);
      canvas.drawCircle(p + const Offset(0, 2), isBike ? 13 : 11, Paint()..color = Colors.black26);
      canvas.drawCircle(p, isBike ? 13 : 11, Paint()..color = Colors.white);
      canvas.drawCircle(p, isBike ? 9 : 7, Paint()..color = colour);
    }
  }

  @override
  bool shouldRepaint(covariant _FakeMapPainter old) => false;
}

/// The ride's line over the stand-in map.
class _FakeRoutePainter extends CustomPainter {
  _FakeRoutePainter(this.points);
  final List<RoutePoint> points;

  @override
  void paint(Canvas canvas, Size size) {
    double span(Iterable<double> v) => v.reduce(math.max) - v.reduce(math.min);
    final lats = points.map((p) => p.lat), lngs = points.map((p) => p.lng);
    final scale = math.min((size.width - 90) / span(lngs), (size.height - 70) / span(lats));
    final mid = Offset(lngs.reduce(math.min) + span(lngs) / 2, lats.reduce(math.min) + span(lats) / 2);
    Offset at(RoutePoint p) => size.center(Offset.zero) + Offset((p.lng - mid.dx) * scale, (mid.dy - p.lat) * scale);
    const brand = Color(0xFF2E3192);
    canvas.drawPath(
      Path()..addPolygon([for (final p in points) at(p)], false),
      Paint()
        ..color = brand
        ..style = PaintingStyle.stroke
        ..strokeWidth = 5
        ..strokeJoin = StrokeJoin.round,
    );
    for (final (p, fill) in [(points.first, Colors.white), (points.last, brand)]) {
      canvas.drawCircle(at(p), 9, Paint()..color = brand);
      canvas.drawCircle(at(p), 5.5, Paint()..color = fill);
    }
  }

  @override
  bool shouldRepaint(covariant _FakeRoutePainter old) => false;
}

void main() {
  setUpAll(loadFonts);
  MapScreen.debugMapOverride = fakeMap;
  HazardMap.debugOverride = (at, _) => fakeMap(at == null ? const LatLng(6.5095, 3.3711) : LatLng(at.lat, at.lng), {if (at != null) Marker(markerId: const MarkerId('hazard'), position: LatLng(at.lat, at.lng))}, false);
  RouteMap.debugOverride = (points) => CustomPaint(foregroundPainter: _FakeRoutePainter(points), child: fakeMap(LatLng(points.first.lat, points.first.lng), const {}, false));
  // Tests can't download, so the bike photo is a file from the catalogue photos.
  final photo = MemoryImage(File(Platform.environment['BIKE_PHOTO'] ?? '../public/bikes/DandoEv_X5_Lite-removebg-preview.png').readAsBytesSync());
  BikePhoto.debugImage = photo;

  for (final d in devices) {
    Future<void> shot(
      WidgetTester tester,
      String name, {
      String? route,
      bool signedIn = true,
      bool dark = false,
      int? introPage, // 0–3: the first-run walkthrough instead of sign-in
      Future<void> Function(ProviderContainer c)? before,
      Future<void> Function(ProviderContainer c)? after,
    }) async {
      debugDefaultTargetPlatformOverride = d.platform;
      tester.view.physicalSize = d.size * d.ratio;
      tester.view.devicePixelRatio = d.ratio;
      tester.platformDispatcher.platformBrightnessTestValue = dark ? Brightness.dark : Brightness.light;
      SharedPreferences.setMockInitialValues(introPage == null ? {'intro_seen': true} : {});
      final prefs = await SharedPreferences.getInstance();
      final session = MemorySession(signedIn ? 'sample-token' : null);
      final c = ProviderContainer(overrides: [
        sessionStoreProvider.overrideWithValue(session),
        apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
        draftsProvider.overrideWithValue(Drafts(prefs)),
      ]);
      if (before != null) await before(c);
      await tester.pumpWidget(UncontrolledProviderScope(
        container: c,
        child: const RepaintBoundary(key: ValueKey('screen'), child: RiderApp()),
      ));
      await tester.runAsync(() => precacheImage(photo, tester.element(find.byType(RiderApp))));
      // The 3D bike needs a real phone; its still picture stands in, and must be loaded before the shot.
      for (final m in Bike3DModel.values) {
        for (final lit in [false, true]) {
          await tester.runAsync(() => precacheImage(AssetImage(m.still(dark: lit)), tester.element(find.byType(RiderApp))));
        }
      }
      for (var i = 0; i < 6; i++) {
        await tester.pump(const Duration(milliseconds: 300));
      }
      for (var i = 0; i < (introPage ?? 0); i++) {
        await tester.tap(find.text('Next'));
        for (var j = 0; j < 3; j++) {
          await tester.pump(const Duration(milliseconds: 300));
        }
      }
      if (route != null) {
        c.read(routerProvider).go(route);
        for (var i = 0; i < 8; i++) {
          await tester.pump(const Duration(milliseconds: 300));
        }
      }
      if (after != null) {
        await after(c);
        for (var i = 0; i < 8; i++) {
          await tester.pump(const Duration(milliseconds: 300));
        }
      }
      await tester.pump(const Duration(seconds: 2)); // let entry animations finish
      // Capture at the phone's real pixel density (goldens are 1x, too small for the stores).
      final boundary = tester.renderObject<RenderRepaintBoundary>(find.byKey(const ValueKey('screen')));
      final png = await tester.runAsync(() async {
        final image = await boundary.toImage(pixelRatio: d.ratio);
        final data = await image.toByteData(format: ui.ImageByteFormat.png);
        image.dispose();
        return data!.buffer.asUint8List();
      });
      final out = File('screenshots/${d.folder}/$name.png')..parent.createSync(recursive: true);
      out.writeAsBytesSync(png!);
      expect(tester.takeException(), isNull);

      // Tear down cleanly: unmount, end timers, reset the fake device.
      await tester.pumpWidget(const SizedBox());
      c.dispose();
      await tester.pump(const Duration(minutes: 5));
      debugDefaultTargetPlatformOverride = null;
      tester.view.reset();
      tester.platformDispatcher.clearPlatformBrightnessTestValue();
    }

    group(d.folder, () {
      testWidgets('01 sign in', (t) => shot(t, '01-sign-in', signedIn: false));
      testWidgets('02 code', (t) => shot(t, '02-code', signedIn: false, after: (c) async {
            // Not awaited: the mock backend's delay runs on the test's fake clock,
            // which only moves when the helper pumps.
            unawaited(c.read(authProvider.notifier).start('DEV24A0018732'));
          }));
      testWidgets('03 your bike linked', (t) => shot(t, '03-bike-linked', signedIn: false, after: (c) async {
            final auth = c.read(authProvider.notifier);
            unawaited(auth.start('DEV24A0018732').then((_) => auth.verify('482613')));
          }));
      testWidgets('04 my bike', (t) => shot(t, '04-my-bike', route: '/bike'));
      testWidgets('05 stations map', (t) => shot(t, '05-stations-map', route: '/map'));
      testWidgets('06 station', (t) => shot(t, '06-station', route: '/station/yaba'));
      testWidgets('07 swap start', (t) => shot(t, '07-swap-scan', route: '/swap/yaba'));
      testWidgets('29 swap', (t) => shot(t, '29-swap', route: '/swap'));
      testWidgets('30 swap dark', (t) => shot(t, '30-swap-dark', route: '/swap', dark: true));
      for (final (name, age, dark) in [('31-swap-return', 5, false), ('32-swap-checking', 11, false), ('33-swap-collect', 15, false), ('34-swap-collect-dark', 15, true), ('35-swap-receipt', 30, false)]) {
        testWidgets(name, (t) {
          MockBackend.debugSwapAge = Duration(seconds: age);
          addTearDown(() => MockBackend.debugSwapAge = Duration.zero);
          return shot(t, name, route: '/swap/yaba', dark: dark, after: (c) async => unawaited(c.read(swapControllerProvider('yaba').notifier).start()));
        });
      }
      testWidgets('08 trips', (t) => shot(t, '08-trips', route: '/trips'));
      testWidgets('09 alerts', (t) => shot(t, '09-alerts', route: '/alerts'));
      testWidgets('10 report', (t) => shot(t, '10-report-hazard', route: '/report'));
      testWidgets('11 account', (t) => shot(t, '11-account', route: '/account'));
      testWidgets('12 my bike dark', (t) => shot(t, '12-my-bike-dark', route: '/bike', dark: true));
      testWidgets('13 station dark', (t) => shot(t, '13-station-dark', route: '/station/yaba', dark: true));
      testWidgets('14 sign in dark', (t) => shot(t, '14-sign-in-dark', signedIn: false, dark: true));
      testWidgets('15 delete account', (t) => shot(t, '15-delete-account', route: '/account/delete'));
      testWidgets('16 bike information', (t) => shot(t, '16-bike-information', route: '/bike-info'));
      testWidgets('17 security', (t) => shot(t, '17-security', route: '/security'));
      testWidgets('18 live', (t) => shot(t, '18-live', route: '/live'));
      testWidgets('19b ride history', (t) => shot(t, '19b-ride-history', route: '/trips/history'));
      testWidgets('19 ride', (t) => shot(t, '19-ride', route: '/trips/t1'));
      testWidgets('20 bike health', (t) => shot(t, '20-bike-health', route: '/service'));
      testWidgets('21 book a service', (t) => shot(t, '21-book-service', route: '/service/book'));
      testWidgets('36 report a fault', (t) => shot(t, '36-report-fault', route: '/service/fault', after: (_) async {
            await t.tap(find.text('Mechanical'));
            await t.pump();
            await t.tap(find.text('Brakes'));
          }));
      testWidgets('37 service centres', (t) => shot(t, '37-service-centres', route: '/service/centres'));
      testWidgets('38 service centres dark', (t) => shot(t, '38-service-centres-dark', route: '/service/centres', dark: true));
      testWidgets('22 check my bike', (t) => shot(t, '22-check-bike', route: '/service/check'));
      testWidgets('23 battery swaps', (t) => shot(t, '23-battery-swaps', route: '/swaps'));
      testWidgets('24 trips dark', (t) => shot(t, '24-trips-dark', route: '/trips', dark: true));
      testWidgets('25 security dark', (t) => shot(t, '25-security-dark', route: '/security', dark: true));
      testWidgets('26 my plan', (t) => shot(t, '26-my-plan', route: '/plan'));
      testWidgets('27 emergency', (t) => shot(t, '27-emergency', route: '/emergency'));
      testWidgets('28 emergency contact', (t) => shot(t, '28-emergency-contact', route: '/emergency/contact'));
      for (var p = 0; p < 4; p++) {
        testWidgets('00 walkthrough ${p + 1}', (t) => shot(t, '00-walkthrough-${p + 1}', signedIn: false, introPage: p));
      }
    });
  }
}
