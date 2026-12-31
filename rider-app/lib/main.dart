import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'app.dart';
import 'core/network/api_client.dart';
import 'core/push/rider_push.dart';
import 'core/settings/app_prefs.dart';
import 'core/storage/drafts.dart';
import 'core/storage/session_store.dart';
import 'features/auth/application/auth_controller.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final prefs = await SharedPreferences.getInstance();

  // Push notifications for rider alerts (Firebase; see core/push).
  final pushReady = await initFirebase();

  late final ProviderContainer container;
  container = ProviderContainer(overrides: [
    draftsProvider.overrideWithValue(Drafts(prefs)),
    appPrefsProvider.overrideWithValue(prefs),
    // A 401 from the backend (revoked, reassigned bike) signs the rider out.
    apiClientProvider.overrideWith((ref) => ApiClient(
          ref.watch(sessionStoreProvider),
          onUnauthorised: () => container.read(authProvider.notifier).signOut(remote: false),
          onLockedOut: (why) => container.read(authProvider.notifier).lockOut(why),
        )),
  ]);

  runApp(UncontrolledProviderScope(container: container, child: const RiderApp()));
  if (pushReady) unawaited(container.read(riderPushProvider).start());
}
