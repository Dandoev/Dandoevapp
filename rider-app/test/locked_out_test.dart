import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/network/mock_backend.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/settings/app_prefs.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/auth/application/auth_controller.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  String? _t = 'sample-token';
  @override
  Future<String?> token() async => _t;
  @override
  Future<void> save(String token) async => _t = token;
  @override
  Future<void> clear() async => _t = null;
}

Future<void> settle(WidgetTester t) async {
  for (var i = 0; i < 15; i++) {
    await t.pump(const Duration(milliseconds: 100));
  }
}

void main() {
  testWidgets('missed payments lock the app, except emergency, until they pay', (t) async {
    MockBackend.debugLockedOut = true;
    addTearDown(() => MockBackend.debugLockedOut = false);
    SharedPreferences.setMockInitialValues({'intro_seen': true});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = const Size(390, 1400);
    t.view.devicePixelRatio = 1;
    addTearDown(t.view.reset);
    late final ProviderContainer c;
    c = ProviderContainer(overrides: [
      sessionStoreProvider.overrideWithValue(_Session()),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true, onLockedOut: (why) => c.read(authProvider.notifier).lockOut(why))),
      draftsProvider.overrideWithValue(Drafts(prefs)),
      appPrefsProvider.overrideWithValue(prefs),
    ]);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await settle(t);
    expect(find.text('Pay to open this app'), findsOneWidget);
    expect(find.textContaining('main DandoEv app'), findsOneWidget);

    // No way round it, e.g. from a tapped notification.
    c.read(routerProvider).go('/alerts');
    await settle(t);
    expect(find.text('Pay to open this app'), findsOneWidget);

    await t.tap(find.text('Emergency help'));
    await settle(t);
    expect(find.text('Call 112'), findsOneWidget);
    c.read(routerProvider).pop();
    await settle(t);

    await t.tap(find.text('I’ve paid, check again'));
    await settle(t);
    expect(find.textContaining('Still locked'), findsOneWidget);

    MockBackend.debugLockedOut = false; // paid in the DandoEv app
    await t.tap(find.text('I’ve paid, check again'));
    await settle(t);
    expect(find.text('Pay to open this app'), findsNothing);
    expect(c.read(authProvider).lockedOut, isNull);

    await t.pumpWidget(const SizedBox());
    c.dispose();
    await t.pump(const Duration(minutes: 5));
  });
}
