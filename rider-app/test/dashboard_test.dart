import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/support/support_contact.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/features/alerts/presentation/alerts_screen.dart';
import 'package:dandoev_rider/features/bike/application/bike_providers.dart';
import 'package:dandoev_rider/features/bike/data/bike_models.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_info_screen.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_photo.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_screen.dart';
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

  testWidgets('dashboard shows the speed, battery, lock and the last 7 days', (t) async {
    await show(t, const BikeScreen());
    expect(find.bySemanticsLabel(RegExp('Speed 0 kilometres')), findsOneWidget);
    expect(find.text('17%'), findsOneWidget);
    expect(find.text('10 km left'), findsOneWidget);
    expect(find.text('47.8 V'), findsOneWidget);
    expect(find.text('Slide to lock'), findsOneWidget);
    expect(find.text('Last 7 days'), findsOneWidget);
    expect(find.text('CO₂ saved'), findsOneWidget);
    await close(t);
  });

  testWidgets('the photo is the one the server sends for this rider’s bike', (t) async {
    await show(t, const BikeInfoScreen(), bike: BikeStatus.fromJson({..._old(), 'photoUrl': 'https://photos.test/their-bike.png'}));
    expect(t.widget<BikePhoto>(find.byType(BikePhoto)).url, 'https://photos.test/their-bike.png');
    t.takeException(); // tests can't download
    await close(t);
  });

  testWidgets('riding: shows the speed and won’t lock until it stops', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson({..._old(), 'speedKmh': 22, 'locked': false, 'lockBlock': {'code': 'moving', 'message': 'Stop the bike first, then lock it.'}}));
    expect(find.text('22'), findsOneWidget);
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
              return {..._old(), 'speedKmh': 10 + reads, 'todayKm': 1.5 * reads, 'locked': false, 'lockBlock': null};
            })),
      ],
      child: MaterialApp(theme: AppTheme.light(), home: const BikeScreen()),
    ));
    await t.pump(const Duration(seconds: 1));
    await t.pump(const Duration(seconds: 1));
    expect(find.text('11'), findsOneWidget);
    expect(find.text('1.5 km'), findsOneWidget);
    await t.pump(const Duration(seconds: 10));
    await t.pump(const Duration(seconds: 1));
    expect(find.text('12'), findsOneWidget);
    expect(find.text('3.0 km'), findsOneWidget);
    await t.pump(const Duration(seconds: 10));
    await t.pump(const Duration(seconds: 1));
    expect(find.text('12'), findsNothing); // an old speed is not shown as now
    expect(find.textContaining('Can’t update'), findsOneWidget);
    await close(t);
  });

  testWidgets('missing readings say so, never 0', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson(_old()));
    expect(find.text('0'), findsNothing);
    expect(find.bySemanticsLabel(RegExp('Speed unavailable')), findsOneWidget);
    expect(find.text('Range unavailable'), findsOneWidget);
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
