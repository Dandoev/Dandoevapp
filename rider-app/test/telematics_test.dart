// Security, live ride, trips, service and phone sign-in, against the sample backend.
import 'dart:convert';
import 'dart:typed_data';

import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/settings/app_prefs.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/core/utils/format.dart';
import 'package:dandoev_rider/features/auth/application/auth_controller.dart';
import 'package:dandoev_rider/features/bike/application/bike_providers.dart';
import 'package:dandoev_rider/features/bike/data/bike_models.dart';
import 'package:dandoev_rider/features/map/presentation/map_screen.dart';
import 'package:dandoev_rider/features/security/presentation/lock_slider.dart';
import 'package:dandoev_rider/features/plan/data/plan_models.dart';
import 'package:dandoev_rider/features/trips/data/trip_models.dart';
import 'package:dandoev_rider/features/trips/data/trip_providers.dart';
import 'package:dandoev_rider/features/trips/presentation/ride_map_thumb.dart';
import 'package:dandoev_rider/features/trips/presentation/route_map.dart';
import 'package:dandoev_rider/features/trips/presentation/trip_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  _Session(this._t);
  String? _t;
  @override
  Future<String?> token() async => _t;
  @override
  Future<void> save(String token) async => _t = token;
  @override
  Future<void> clear() async => _t = null;
}

Future<void> settle(WidgetTester t, [int n = 8]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(const Duration(milliseconds: 300));
  }
}

void main() {
  MapScreen.debugMapOverride = (_, _, _) => const SizedBox.expand();
  RouteMap.debugOverride = (_) => const SizedBox.expand(key: ValueKey('route'));
  late ProviderContainer c;

  Future<void> open(WidgetTester t, String route, {Size size = const Size(390, 2600), double text = 1, bool signedIn = true, BikeStatus? bike}) async {
    SharedPreferences.setMockInitialValues({'intro_seen': true});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = text;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    c = ProviderContainer(overrides: [
      sessionStoreProvider.overrideWithValue(_Session(signedIn ? 'sample-token' : null)),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
      draftsProvider.overrideWithValue(Drafts(prefs)),
      appPrefsProvider.overrideWithValue(prefs),
      if (bike != null) bikeStatusProvider.overrideWith((ref) async => bike),
    ]);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await settle(t);
    if (signedIn) c.read(routerProvider).go(route);
    await settle(t);
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    c.dispose();
    await t.pump(const Duration(minutes: 5));
  }

  testWidgets('dashboard: the lock changes only when the bike confirms', (t) async {
    await open(t, '/bike');
    await t.tap(find.text('Slide to lock')); // a tap must not lock it
    await t.drag(find.byType(LockSlider), const Offset(100, 0)); // nor a short slide
    await settle(t, 2);
    expect(find.text('Slide to lock'), findsOneWidget);
    await t.drag(find.byType(LockSlider), const Offset(300, 0));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('Locking…'), findsOneWidget);
    expect(find.text('Slide to unlock'), findsNothing);
    await settle(t, 14);
    expect(find.text('Slide to unlock'), findsOneWidget);
    expect(find.text('Your bike is locked.'), findsOneWidget);
    expect(find.text('Locked by you'), findsOneWidget);
    await t.drag(find.byType(LockSlider), const Offset(-300, 0));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('Unlocking…'), findsOneWidget);
    await settle(t, 14);
    expect(find.text('Slide to lock'), findsOneWidget);
    await close(t);
  });

  testWidgets('dashboard: a staff lock says why it stays locked', (t) async {
    await open(t, '/bike', bike: BikeStatus.fromJson({
      'model': 'X2', 'chassis': 'DEV24A0018732', 'connection': 'live', 'lastSeenAt': DateTime.now().toUtc().toIso8601String(), 'chargePercent': 60,
      'locked': true, 'lockedBy': 'staff', 'lockBlock': {'code': 'staff_hold', 'message': 'DandoEv locked this bike.'},
    }));
    expect(find.text('Call support'), findsOneWidget);
    await t.drag(find.byType(LockSlider), const Offset(-300, 0));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('Unlocking…'), findsNothing);
    await t.tap(find.text('Locked by DandoEv'));
    await t.pump(const Duration(milliseconds: 100));
    expect(find.text('DandoEv locked this bike.'), findsOneWidget);
    expect(find.text('Unlocking…'), findsNothing);
    await close(t);
  });

  testWidgets('security: auto-lock, alarm and "it was me"', (t) async {
    await open(t, '/security');
    await t.tap(find.text('Lock itself when parked'));
    await settle(t);
    await t.tap(find.text('After 5 minutes parked'));
    await settle(t);
    expect(find.text('After 5 minutes parked'), findsOneWidget);
    await t.tap(find.text('It was me'));
    await settle(t);
    expect(find.text('It was me'), findsNothing);
    await t.tap(find.text('Alarm sound'));
    await settle(t, 14);
    expect(t.widget<Switch>(find.byType(Switch)).value, isFalse);
    await close(t);
  });

  testWidgets('trips: a day can be read, and a ride opens with its route', (t) async {
    await open(t, '/trips');
    expect(find.text('24.9 km'), findsWidgets);
    await t.tap(find.bySemanticsLabel(RegExp('31.4 kilometres')));
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('31.4 km'), findsOneWidget);
    await t.tap(find.textContaining('Ojuelegba to').first);
    await settle(t);
    expect(find.byKey(const ValueKey('route')), findsOneWidget);
    expect(find.text('17 km/h'), findsOneWidget);
    await t.tap(find.byTooltip('See the full map'));
    await settle(t);
    expect(find.byType(FullRouteScreen), findsOneWidget);
    await t.tap(find.byType(CloseButton));
    await settle(t);
    expect(find.byType(FullRouteScreen), findsNothing);
    await close(t);
  });

  testWidgets('each ride in the list has its small map, or an icon when there is none', (t) async {
    // Any picture will do: this one is a single dot.
    final png = base64Decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');
    Future<void> show(Uint8List? picture) async {
      await t.pumpWidget(ProviderScope(
        key: UniqueKey(),
        overrides: [rideMapProvider.overrideWith((ref, ride) => picture)],
        child: MaterialApp(theme: AppTheme.light(), home: const Scaffold(body: RideMapThumb('t1'))),
      ));
      await t.pump();
    }

    await show(png);
    expect(find.byType(Image), findsOneWidget);
    await show(null);
    expect(find.byType(Image), findsNothing);
    expect(find.byIcon(Icons.route_rounded), findsOneWidget);
  });

  testWidgets('a ride says where it went and the battery each area took', (t) async {
    await open(t, '/trips/t1');
    expect(find.text('Where you went'), findsOneWidget);
    expect(find.text('14 min · 4.2 km · 50 Wh'), findsOneWidget);
    expect(find.text('16% · 115 Wh'), findsOneWidget);
    await close(t);
  });

  testWidgets('ride history: a month of rides, places and battery, then the month before', (t) async {
    await open(t, '/bike');
    await t.tap(find.text('Ride history'));
    await settle(t);
    expect(find.text('547 Wh'), findsOneWidget);
    expect(find.text('3 rides'), findsOneWidget);
    expect(find.text('Ojuelegba to Yaba station'), findsOneWidget);
    await t.tap(find.byTooltip('Month before'));
    await settle(t);
    expect(find.text('No rides this month'), findsOneWidget);
    await close(t);
  });

  testWidgets('the bike name opens bike information, with every spec', (t) async {
    await open(t, '/bike');
    await t.tap(find.bySemanticsLabel(RegExp('Open bike information')));
    await settle(t);
    for (final v in ['48V 15Ah', '720 Wh', '5 hours', '55 kg', '29 inch all-terrain', 'Front and rear disc', 'Anti-theft motion alerts', 'DEV24A0018732']) {
      expect(find.text(v), findsWidgets, reason: v);
    }
    await t.tap(find.byTooltip('Copy chassis number'));
    await t.pump(const Duration(milliseconds: 400));
    expect(find.text('Chassis number copied'), findsOneWidget);
    await close(t);
  });

  testWidgets('service: check, then book, then cancel', (t) async {
    await open(t, '/service');
    expect(find.text('Problem'), findsOneWidget);
    await t.tap(find.text('Start bike inspection'));
    await settle(t);
    for (var i = 0; i < 4; i++) {
      await t.tap(find.text('Good').at(i));
      await t.pump();
    }
    await t.tap(find.text('Save check'));
    await settle(t);
    expect(find.text('Problem'), findsNothing);
    await t.tap(find.text('Book a service'));
    await settle(t);
    await t.tap(find.text('Brakes'));
    await t.tap(find.text('Send request'));
    await settle(t);
    expect(find.text('Service requested'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    await settle(t);
    await t.tap(find.text('Cancel service'));
    await settle(t);
    expect(find.text('Book a service'), findsOneWidget);
    await close(t);
  });

  testWidgets('my plan: paying early takes it from the wallet once', (t) async {
    await open(t, '/plan');
    expect(find.text('14 of 52'), findsOneWidget);
    // ₦12,500 in the wallet, ₦14,500 to pay: offers the difference, never a payment that would fail.
    expect(find.text('Add ₦2,000 to pay'), findsOneWidget);
    expect(find.text('Pay early'), findsNothing);
    await close(t);
  });

  test('my plan: paying, and what is short', () {
    BikePlan plan(num wallet, String status, int missed) => BikePlan.fromJson({
          'status': 'active', 'started': true, 'walletBalance': wallet, 'paid': 0, 'left': 100, 'total': 100, 'payNow': 100,
          'payments': {'total': 1, 'paid': 0, 'missed': missed}, 'next': {'id': 'a', 'dueOn': '2026-12-26', 'status': status},
        });
    expect(plan(150, 'upcoming', 0).short, 0);
    expect(plan(40, 'due', 0).short, 60);
    expect(plan(40, 'due', 0).dueToday, isTrue);
    expect(plan(40, 'missed', 1).late, isTrue);
  });

  testWidgets('emergency: counts down, can be cancelled, then sends; "I am OK" ends it', (t) async {
    await open(t, '/emergency');
    await t.tap(find.widgetWithText(FilledButton, 'Send for help'));
    await t.pump();
    expect(find.text('Sending in 5'), findsOneWidget);
    await t.tap(find.text('Cancel'));
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(seconds: 1));
    }
    expect(find.text('Your request is in'), findsNothing);
    await t.tap(find.widgetWithText(FilledButton, 'Send for help'));
    for (var i = 0; i < 12; i++) {
      await t.pump(const Duration(seconds: 1));
    }
    expect(find.text('Your request is in'), findsOneWidget);
    expect(find.textContaining('We texted Bola'), findsOneWidget);
    c.read(routerProvider).go('/bike');
    await settle(t);
    await t.tap(find.text('Your call for help is open'));
    await settle(t);
    await t.tap(find.text('I’m OK'));
    await settle(t);
    expect(find.text('Your request is in'), findsNothing);
    await close(t);
  });

  testWidgets('opening Alerts clears the dot on its tab', (t) async {
    await open(t, '/bike');
    Badge badge() => t.widget<Badge>(find.byType(Badge));
    expect(badge().isLabelVisible, isTrue);
    await t.tap(find.text('Alerts'));
    await settle(t);
    await t.tap(find.text('Bike').last);
    await settle(t);
    expect(badge().isLabelVisible, isFalse);
    await close(t);
  });

  testWidgets('sign in with a phone number never says whether it is known', (t) async {
    await open(t, '/', signedIn: false);
    await t.tap(find.text('Use my phone number instead'));
    await t.pump();
    await t.enterText(find.byKey(const ValueKey('phone')), '0803 555 4821');
    await t.pump();
    await t.tap(find.text('Continue'));
    await settle(t);
    expect(c.read(authProvider).phone, '0803 555 4821');
    expect(find.textContaining('If a DandoEv bike is on', findRichText: true), findsOneWidget);
    await close(t);
  });

  testWidgets('hiding the balance hides it on the dashboard too', (t) async {
    await open(t, '/wallet');
    await t.tap(find.byTooltip('Hide balance'));
    await t.pump();
    c.read(routerProvider).go('/bike');
    await settle(t);
    expect(find.text('Wallet · ${Fmt.hidden}'), findsOneWidget);
    await close(t);
  });

  for (final r in ['/bike', '/security', '/security/stolen', '/live', '/trips', '/trips/t1', '/trips/history', '/bike-info', '/service', '/service/book', '/service/check', '/service/fault', '/service/centres', '/swap', '/swaps', '/account', '/station/yaba', '/wallet', '/plan', '/emergency', '/emergency/contact']) {
    testWidgets('$r fits a small phone with large text', (t) async {
      await open(t, r, size: const Size(320, 3600), text: 1.4);
      expect(t.takeException(), isNull);
      await close(t);
    });
  }

  test('sharing a ride never says where', () {
    final d = TripDetail.fromJson({'id': 'a', 'from': 'Home street', 'to': 'Yaba', 'startedAt': '2026-12-20T08:00:00Z', 'minutes': 72, 'km': 21.4, 'avgKmh': 17.8, 'maxKmh': 25, 'co2Kg': 1.2, 'points': []});
    expect(shareText(d), 'I rode 21.4 km on my DandoEv electric bike in 1 h 12 min. Average 18 km/h. About 1.2 kg of CO₂ saved against a petrol motorbike.');
  });
}
