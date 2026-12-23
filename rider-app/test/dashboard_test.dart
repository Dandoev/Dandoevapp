import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/support/support_contact.dart';
import 'package:dandoev_rider/core/theme/app_theme.dart';
import 'package:dandoev_rider/features/alerts/presentation/alerts_screen.dart';
import 'package:dandoev_rider/features/bike/application/bike_providers.dart';
import 'package:dandoev_rider/features/bike/data/bike_models.dart';
import 'package:dandoev_rider/features/bike/presentation/bike_info_screen.dart';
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

  testWidgets('dashboard shows the battery, speed and last ride', (t) async {
    await show(t, const BikeScreen());
    expect(find.text('47.8 V'), findsOneWidget);
    expect(find.text('92% · Good'), findsOneWidget);
    expect(find.text('0 km/h'), findsOneWidget);
    expect(find.textContaining('Last ride · 9.4 km'), findsOneWidget);
    await close(t);
  });

  testWidgets('missing readings say so, never 0', (t) async {
    await show(t, const BikeScreen(), bike: BikeStatus.fromJson(_old()));
    expect(find.text('0 km/h'), findsNothing);
    expect(find.text('Unavailable'), findsNWidgets(2)); // range and voltage
    expect(find.text('After your next swap'), findsOneWidget);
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
