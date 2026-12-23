import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import 'core/config/env.dart';
import 'core/push/rider_push.dart';
import 'core/router/app_router.dart';
import 'core/settings/app_prefs.dart';
import 'core/theme/app_theme.dart';

/// Light and dark follow the phone unless the rider chose one in Account.
class RiderApp extends ConsumerWidget {
  const RiderApp({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    return MaterialApp.router(
      title: Env.appName,
      debugShowCheckedModeBanner: false,
      scaffoldMessengerKey: rootMessengerKey,
      theme: AppTheme.light(),
      darkTheme: AppTheme.dark(),
      themeMode: ref.watch(themeChoiceProvider),
      routerConfig: ref.watch(routerProvider),
    );
  }
}
