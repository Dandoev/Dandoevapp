import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/utils/format.dart';
import 'package:dandoev_rider/features/auth/application/auth_controller.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// Keeps the token in memory instead of the Keychain/Keystore.
class MemorySession extends SessionStore {
  String? _t;
  @override
  Future<String?> token() async => _t;
  @override
  Future<void> save(String token) async => _t = token;
  @override
  Future<void> clear() async => _t = null;
}

Future<ProviderContainer> makeContainer() async {
  SharedPreferences.setMockInitialValues({'intro_seen': true}); // past the first-run walkthrough
  final prefs = await SharedPreferences.getInstance();
  return ProviderContainer(overrides: [
    sessionStoreProvider.overrideWithValue(MemorySession()),
    // Tests run against the built-in sample backend.
    apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
    draftsProvider.overrideWithValue(Drafts(prefs)),
  ]);
}

void main() {
  group('sign-in (against the sample backend)', () {
    test('chassis number → code → signed in with the bike', () async {
      final c = await makeContainer();
      addTearDown(c.dispose);
      c.read(authProvider);
      await Future<void>.delayed(Duration.zero);
      expect(c.read(authProvider).status, AuthStatus.signedOut);

      await c.read(authProvider.notifier).start('dev24a0018732');
      expect(c.read(authProvider).status, AuthStatus.codeSent);
      expect(c.read(authProvider).maskedPhone, contains('4821'));

      await c.read(authProvider.notifier).verify('482613');
      final s = c.read(authProvider);
      expect(s.status, AuthStatus.signedIn);
      expect(s.bike?.chassis, 'DEV24A0018732');
      expect(await c.read(sessionStoreProvider).token(), isNotNull);
    });

    test('an unknown chassis is refused without revealing anyone', () async {
      final c = await makeContainer();
      addTearDown(c.dispose);
      expect(
        () => c.read(authProvider.notifier).start('ABC12'),
        throwsA(isA<ApiException>().having((e) => e.code, 'code', 'unknown_chassis')),
      );
    });

    test('a wrong code keeps the rider on the code screen', () async {
      final c = await makeContainer();
      addTearDown(c.dispose);
      await c.read(authProvider.notifier).start('DEV24A0018732');
      await expectLater(c.read(authProvider.notifier).verify('000000'), throwsA(isA<ApiException>()));
      expect(c.read(authProvider).status, AuthStatus.codeSent);
    });

    test('sign out clears the session', () async {
      final c = await makeContainer();
      addTearDown(c.dispose);
      await c.read(authProvider.notifier).start('DEV24A0018732');
      await c.read(authProvider.notifier).verify('482613');
      await c.read(authProvider.notifier).signOut();
      expect(c.read(authProvider).status, AuthStatus.signedOut);
      expect(await c.read(sessionStoreProvider).token(), isNull);
    });
  });

  group('formatting', () {
    test('naira and time ago', () {
      expect(Fmt.naira(2000), '₦2,000');
      final now = DateTime.utc(2026, 12, 16, 8, 42);
      expect(Fmt.ago(now.subtract(const Duration(minutes: 2)), now: now), '2 min ago');
      expect(Fmt.ago(now.subtract(const Duration(seconds: 10)), now: now), 'just now');
      expect(Fmt.time(now), '09:42'); // Lagos is UTC+1
    });
  });

  testWidgets('opens on the sign-in screen', (tester) async {
    final c = await makeContainer();
    addTearDown(c.dispose);
    await tester.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await tester.pumpAndSettle();
    expect(find.text('Sign in with your bike'), findsOneWidget);
    expect(find.text('Continue'), findsOneWidget);
    expect(find.byType(TextField), findsOneWidget);
  });
}
