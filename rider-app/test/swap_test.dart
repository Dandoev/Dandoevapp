// The battery swap, against the sample backend: hub, start, steps, receipt, picking it up again.
import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/network/mock_backend.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/settings/app_prefs.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/swap/data/swap_models.dart';
import 'package:dandoev_rider/features/wallet/data/wallet_api.dart';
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

Future<void> settle(WidgetTester t, [int n = 8]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(const Duration(milliseconds: 300));
  }
}

void main() {
  late ProviderContainer c;
  setUp(() => MockBackend.debugSwapAge = Duration.zero);
  tearDown(() => MockBackend.debugSwapAge = Duration.zero);

  Future<void> open(WidgetTester t, String route, {Size size = const Size(390, 2000), double text = 1, num? balance}) async {
    SharedPreferences.setMockInitialValues({'intro_seen': true});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = text;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    c = ProviderContainer(overrides: [
      sessionStoreProvider.overrideWithValue(_Session()),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
      draftsProvider.overrideWithValue(Drafts(prefs)),
      appPrefsProvider.overrideWithValue(prefs),
      if (balance != null) walletSummaryProvider.overrideWith((ref) async => WalletSummary(balance: balance, bonus: 0, withdrawable: 0, heldForPlan: false)),
    ]);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await settle(t);
    c.read(routerProvider).go(route);
    await settle(t);
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    c.dispose();
    await t.pump(const Duration(minutes: 5));
  }

  testWidgets('the hub shows the battery, the price, the wallet, stations and past swaps', (t) async {
    await open(t, '/swap');
    expect(find.text('17%'), findsOneWidget);
    expect(find.text('Enough for this swap'), findsOneWidget);
    expect(find.text('7 ready'), findsOneWidget);
    expect(find.text('Closed'), findsOneWidget); // Ebute Metta: batteries there don't count while it's closed
    expect(find.text('Your last swaps'), findsOneWidget);
    expect(find.text('Or tap your DandoEv card'), findsNothing); // the cabinets take QR codes only
    expect(find.textContaining('Swap in progress'), findsNothing);
    await close(t);
  });

  testWidgets('a whole swap: every step comes from the cabinet, then the receipt', (t) async {
    await open(t, '/swap/yaba?code=DANDOEV-STATION:YABA');
    expect(find.text('Are you at the cabinet?'), findsOneWidget);
    await t.tap(find.textContaining('Open a door'));
    await settle(t, 3);
    expect(find.text('Opening a door'), findsOneWidget);
    MockBackend.debugSwapAge = const Duration(seconds: 5);
    await settle(t, 10);
    expect(find.text('05'), findsNWidgets(2)); // large, and on the cabinet's map
    expect(find.text('Put your battery in'), findsOneWidget);
    MockBackend.debugSwapAge = const Duration(seconds: 11);
    await settle(t, 10);
    expect(find.text('Checking your battery'), findsOneWidget);
    expect(find.text('Battery returned'), findsOneWidget);
    MockBackend.debugSwapAge = const Duration(seconds: 15);
    await settle(t, 10);
    expect(find.text('Take your new battery'), findsOneWidget);
    MockBackend.debugSwapAge = const Duration(seconds: 30);
    await settle(t, 10);
    expect(find.text('Your new battery is at 98%'), findsOneWidget);
    expect(find.text('₦2,000'), findsOneWidget);
    await close(t);
  });

  testWidgets('a swap under way is picked up again after leaving', (t) async {
    await open(t, '/swap/yaba');
    await t.tap(find.textContaining('Open a door'));
    MockBackend.debugSwapAge = const Duration(seconds: 5);
    await settle(t, 6);
    c.read(routerProvider).go('/swap');
    await settle(t);
    expect(find.text('Put your battery in door 05'), findsOneWidget);
    await t.tap(find.text('Swap in progress at Yaba station'));
    await settle(t);
    expect(find.text('Put your battery in'), findsOneWidget);
    expect(find.textContaining('Open a door'), findsNothing);
    await close(t);
  });

  testWidgets('without a scan, scanning comes first', (t) async {
    await open(t, '/swap/yaba');
    expect(find.text('Scan the cabinet'), findsOneWidget);
    expect(find.text('Open a door'), findsNothing);
    expect(find.text("Can't scan? Open a door"), findsOneWidget);
    await close(t);
  });

  testWidgets('no money, no open door: add it first', (t) async {
    await open(t, '/swap/yaba', balance: 500);
    expect(find.text('Add ₦1,500'), findsOneWidget);
    expect(find.textContaining('Open a door'), findsNothing);
    await close(t);
  });

  for (final (route, age) in [('/swap', 0), ('/swap/yaba', -1), ('/swap/yaba', 5), ('/swap/yaba', 11), ('/swap/yaba', 30)]) {
    testWidgets('$route fits a small phone with large text ($age s in)', (t) async {
      await open(t, route, size: const Size(320, 640), text: 1.4);
      if (age > 0) {
        await t.tap(find.textContaining('Open a door'));
        MockBackend.debugSwapAge = Duration(seconds: age);
        await settle(t, 12);
      }
      expect(t.takeException(), isNull);
      await close(t);
    });
  }

  test('a cabinet that picks its own doors: none yet is 0, not a guess', () {
    final s = Swap.fromJson({'id': 'a', 'stationId': 'b', 'stationName': 'Yaba', 'status': 'checking_door', 'returnDoor': 0, 'collectDoor': 0, 'doors': 6, 'via': 'card'});
    expect((s.returnDoor, s.collectDoor, s.byCard, s.finished), (0, 0, true, false));
  });
}
