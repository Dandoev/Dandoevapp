import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/support/support_contact.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/features/alerts/presentation/alerts_screen.dart';
import 'package:dandoev_rider/features/bike/application/bike_providers.dart';
import 'package:dandoev_rider/features/bike/data/bike_models.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_3d.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_info_screen.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_photo.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_screen.dart';
import 'package:dandoev_rider/features/profile/presentation/account_screen.dart';
import 'package:dandoev_rider/features/service/presentation/service_screen.dart';
import 'package:dandoev_rider/features/profile/presentation/rider_avatar.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
}

class _Support extends SupportContactController {
  int calls = 0;
  @override
  SupportContact build() => const SupportContact(phone: '+2348003263638');
  @override
  Future<void> call() async => calls++;
}

/// The sample backend, with the bike's own readings from the test.
class _Bike extends ApiClient {
  _Bike(super.session, this.read) : super(mock: true);
  final Map<String, dynamic> Function() read;
  @override
  Future<Map<String, dynamic>> get(String path, {Map<String, dynamic>? query}) async => path == '/api/rider/bike' ? read() : super.get(path, query: query);
}

/// What an older server sends: none of the new dashboard fields.
Map<String, dynamic> _old({String connection = 'live'}) => {
      'model': 'DandoEv X2',
      'chassis': 'DEV24A0018732',
      'connection': connection,
      'lastSeenAt': DateTime.now().toUtc().toIso8601String(),
      'chargePercent': 64,
    };

void main() {
  late _Support support;

  Future<void> show(WidgetTester t, Widget home, {BikeStatus? bike, Size size = const Size(390, 2400), double text = 1}) async {
    SharedPreferences.setMockInitialValues({});
    support = _Support();
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    await t.pumpWidget(ProviderScope(
      overrides: [
        sessionStoreProvider.overrideWithValue(_Session()),
        apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
        supportContactProvider.overrideWith(() => support),
        if (bike != null) bikeStatusProvider.overrideWith((ref) async => bike),
      ],
      child: MaterialApp(
        theme: AppTheme.light(),
        builder: (context, child) => MediaQuery(data: MediaQuery.of(context).copyWith(textScaler: TextScaler.linear(text)), child: child!),
        home: home,
      ),
    ));
    for (var i = 0; i < 8; i++) {
      await t.pump(const Duration(milliseconds: 300));
    }
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(minutes: 2));
  }

  testWidgets('dashboard shows the bike in 3D, its charge, the lock and the last 7 days', (t) async {
    await show(t, const BikeScreen());
    expect(t.widget<Bike3DView>(find.byType(Bike3DView)).model, Bike3DModel.g90);
    expect(find.bySemanticsLabel(RegExp('Battery charge 17 percent')), findsOneWidget);
    expect(find.text('17'), findsOneWidget);
    expect(find.text('10 km left, 24.9 km today'), findsOneWidget);
    expect(find.textContaining('Low charge'), findsOneWidget);
    expect(find.text('Slide to lock'), findsOneWidget);
    expect(find.text('Last 7 days'), findsOneWidget);
    expect(find.text('CO₂ saved'), findsOneWidget);
    await close(t);
  });

  testWidgets('the photo is the one the server sends for this rider’s bike', (t) async {
    await show(t, const BikeInfoScreen(), bike: BikeStatus.fromJson({..._old(), 'model': 'DandoEv X7', 'photoUrl': 'https://photos.test/their-bike.png'}));
    expect(t.widget<BikePhoto>(find.byType(BikePhoto)).url, 'https://photos.test/their-bike.png');
    t.takeException(); // tests can't download
    await close(t);
  });

  testWidgets('bike information shows the bike in 3D when we have its model', (t) async {
    await show(t, const BikeInfoScreen(), bike: BikeStatus.fromJson(_old()));
    expect(t.widget<Bike3DView>(find.byType(Bike3DView)).model, Bike3DModel.x2);
    await close(t);
  });

  testWidgets('bike health shows the turning bike, and never says a service was due while on track', (t) async {
    await show(t, const ServiceScreen(), bike: BikeStatus.fromJson(_old()));
    expect(t.widget<Bike3DView>(find.byType(Bike3DView)).model, Bike3DModel.x2);
    expect(find.text('Service & Maintenance'), findsOneWidget);
    expect(find.text('Next scheduled service'), findsOneWidget);
    expect(find.textContaining('whichever comes first'), findsOneWidget);
    for (final old in ['Bike health', 'Condition', 'Unknown', 'Check my bike', 'Service history', 'Nothing recorded yet']) {
      expect(find.text(old), findsNothing);
    }
    expect(find.textContaining('It was due'), findsNothing);
    await close(t);
  });

  testWidgets('riding: shows the speed and won’t lock until it stops', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson({..._old(), 'speedKmh': 22, 'locked': false, 'lockBlock': {'code': 'moving', 'message': 'Stop the bike first, then lock it.'}}));
    expect(find.text('22'), findsOneWidget);
    expect(find.bySemanticsLabel(RegExp('Speed 22 kilometres')), findsOneWidget);
    expect(find.text('64% charge'), findsOneWidget);
    expect(find.text('Stop the bike to lock it'), findsOneWidget);
    expect(find.text('Slide to lock'), findsNothing);
    await close(t);
  });

  testWidgets('keeps reading the bike, and says so when it can’t', (t) async {
    var reads = 0;
    SharedPreferences.setMockInitialValues({});
    await t.pumpWidget(ProviderScope(
      retry: (_, _) => null,
      overrides: [
        sessionStoreProvider.overrideWithValue(_Session()),
        apiClientProvider.overrideWith((ref) => _Bike(ref.watch(sessionStoreProvider), () {
              reads++;
              if (reads == 3) throw ApiException('No internet connection.');
              return {..._old(), 'speedKmh': reads == 2 ? 0 : 10 + reads, 'todayKm': 1.5 * reads, 'locked': false, 'lockBlock': null};
            })),
      ],
      child: MaterialApp(theme: AppTheme.light(), home: const BikeScreen()),
    ));
    await t.pump(const Duration(seconds: 1));
    await t.pump(const Duration(seconds: 1));
    expect(find.text('11'), findsOneWidget);
    await t.pump(const Duration(seconds: 10));
    await t.pump(const Duration(seconds: 1));
    expect(find.text('11'), findsNothing); // stopped: the charge is back
    expect(find.text('64'), findsOneWidget);
    expect(find.textContaining('3.0 km today'), findsOneWidget);
    await t.pump(const Duration(seconds: 10));
    await t.pump(const Duration(seconds: 1));
    expect(find.textContaining('Can’t update'), findsOneWidget);
    await close(t);
  });

  testWidgets('an old speed is not shown as now', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson({..._old(connection: 'offline'), 'speedKmh': 22}));
    expect(find.text('22'), findsNothing);
    expect(find.text('64'), findsOneWidget);
    await close(t);
  });

  test('every model has its picture, light and dark', () {
    for (final m in Bike3DModel.values) {
      for (final dark in [false, true]) {
        expect(File(m.still(dark: dark)).existsSync(), isTrue, reason: m.still(dark: dark));
      }
    }
  });

  test('only a bike we have modelled gets a 3D view, never a look-alike', () {
    expect(Bike3DModel.of('DandoEv G90 Lite'), Bike3DModel.g90);
    expect(Bike3DModel.of('G90_Lite'), Bike3DModel.g90);
    expect(Bike3DModel.of('DandoEv G90'), Bike3DModel.g90);
    expect(Bike3DModel.of('DandoEv X2'), Bike3DModel.x2);
    expect(Bike3DModel.of('DandoEv X4'), Bike3DModel.x4);
    expect(Bike3DModel.of('DandoEv X5'), Bike3DModel.x5);
    expect(Bike3DModel.of('DandoEv X5 LITE'), Bike3DModel.x5lite);
    expect(Bike3DModel.of('DandoEv X6'), Bike3DModel.x6);
    expect(Bike3DModel.of('DandoEv X7'), isNull);
    expect(Bike3DModel.of('G900'), isNull);
  });

  testWidgets('a bike with no 3D model shows its own photo in the ring', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson({..._old(), 'model': 'DandoEv X7', 'photoUrl': 'https://photos.test/x7.png'}));
    expect(find.byType(Bike3DView), findsNothing);
    expect(t.widget<BikePhoto>(find.byType(BikePhoto)).url, 'https://photos.test/x7.png');
    t.takeException(); // tests can't download
    await close(t);
  });

  testWidgets('the rider’s own photo shows when they have one, else a person icon', (t) async {
    const link = 'https://photos.test/me.jpg?token=1';
    for (final screen in [const BikeScreen(), const AccountScreen()]) {
      await show(t, screen, bike: BikeStatus.fromJson({..._old(), 'riderPhotoUrl': link}));
      final photo = t.widget<CachedNetworkImage>(find.descendant(of: find.byType(RiderAvatar), matching: find.byType(CachedNetworkImage)));
      expect(photo.imageUrl, link);
      expect(photo.cacheKey, 'https://photos.test/me.jpg'); // a new link to the same photo isn't downloaded again
      t.takeException(); // tests can't download
      await close(t);
    }
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson(_old()));
    expect(find.descendant(of: find.byType(RiderAvatar), matching: find.byIcon(Icons.person_outline_rounded)), findsOneWidget);
    await close(t);
  });

  testWidgets('a call for help and a stolen bike show on the display', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson({..._old(), 'emergency': {'status': 'asking'}, 'stolen': true}));
    expect(find.text('Are you OK? Your bike fell'), findsOneWidget);
    expect(find.text('Reported stolen'), findsWidgets);
    await close(t);
  });

  testWidgets('missing readings say so, never 0', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson(_old()));
    expect(find.text('0'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('Range unavailable')), findsOneWidget);
    expect(find.textContaining('Range unavailable'), findsOneWidget);
    await close(t);
    await show(t, const BikeInfoScreen(), bike: BikeStatus.fromJson(_old(connection: 'offline')));
    expect(find.textContaining('Offline. Last seen'), findsOneWidget);
    expect(find.text('Motor power, rated'), findsNothing);
    await close(t);
  });

  for (final home in [const BikeScreen(), const BikeInfoScreen()]) {
    testWidgets('${home.runtimeType} fits a small phone with large text', (t) async {
      await show(t, home, size: const Size(320, 3200), text: 1.4);
      expect(t.takeException(), isNull);
      await close(t);
    });
  }

  testWidgets('bike information shows charge cycles but never battery health, which is admin only', (t) async {
    // An older server may still send batteryHealth: it must not show.
    await show(t, const BikeInfoScreen(), bike: BikeStatus.fromJson({..._old(), 'batteryCycles': 148, 'batteryHealth': {'percent': 92, 'label': 'good', 'cycles': 148, 'readAt': null}}));
    expect(find.text('Charge cycles'), findsOneWidget);
    expect(find.text('148'), findsOneWidget);
    expect(find.textContaining('Health'), findsNothing);
    expect(find.textContaining('92%'), findsNothing);
    await close(t);
  });

  testWidgets('bike information lists the bike as sold', (t) async {
    await show(t, const BikeInfoScreen());
    expect(find.text('500 W'), findsOneWidget);
    expect(find.text('MTR-500-88214'), findsOneWidget);
    expect(find.text('DEV24A0018732'), findsOneWidget);
    await close(t);
  });

  testWidgets('Call support on a security alert calls support', (t) async {
    await show(t, const AlertsScreen());
    await t.tap(find.text('Call support'));
    expect(support.calls, 1);
    await close(t);
  });
}
