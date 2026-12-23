import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/features/intro/intro_screen.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _NoSession extends SessionStore {
  @override
  Future<String?> token() async => null;
  @override
  Future<void> save(String token) async {}
  @override
  Future<void> clear() async {}
}

Future<(ProviderContainer, SharedPreferences)> _container(Map<String, Object> prefsValues) async {
  SharedPreferences.setMockInitialValues(prefsValues);
  final prefs = await SharedPreferences.getInstance();
  final c = ProviderContainer(overrides: [
    sessionStoreProvider.overrideWithValue(_NoSession()),
    apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
    draftsProvider.overrideWithValue(Drafts(prefs)),
  ]);
  return (c, prefs);
}

Future<void> _settle(WidgetTester t) async {
  for (var i = 0; i < 8; i++) {
    await t.pump(const Duration(milliseconds: 300));
  }
}

void main() {
  testWidgets('first run: four pages, then sign-in, and only once', (t) async {
    final (c, prefs) = await _container({});
    addTearDown(c.dispose);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await _settle(t);

    expect(find.text('Your bike, live'), findsOneWidget);
    for (final title in ['Swap in minutes', 'Stay safe', 'Help when you need it']) {
      await t.tap(find.text('Next'));
      await _settle(t);
      expect(find.text(title), findsOneWidget);
    }
    await t.tap(find.text('Get started'));
    await _settle(t);
    expect(find.text('Sign in with your bike'), findsOneWidget);
    expect(prefs.getBool('intro_seen'), isTrue);
    expect(c.read(introSeenProvider), isTrue);

    // Sign-out clears drafts but not the walkthrough flag.
    await c.read(draftsProvider).clearAll();
    expect(c.read(draftsProvider).introSeen, isTrue);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(minutes: 5));
  });

  testWidgets('Skip goes straight to sign-in', (t) async {
    final (c, _) = await _container({});
    addTearDown(c.dispose);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await _settle(t);
    await t.tap(find.text('Skip'));
    await _settle(t);
    expect(find.text('Sign in with your bike'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(minutes: 5));
  });

  testWidgets('a phone that has seen it opens on sign-in', (t) async {
    final (c, _) = await _container({'intro_seen': true});
    addTearDown(c.dispose);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await _settle(t);
    expect(find.text('Your bike, live'), findsNothing);
    expect(find.text('Sign in with your bike'), findsOneWidget);
    await t.pumpWidget(const SizedBox());
    await t.pump(const Duration(minutes: 5));
  });
}
