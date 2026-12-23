import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/alerts/presentation/alerts_screen.dart';
import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/presentation/linked_screen.dart';
import '../../features/auth/presentation/sign_in_screen.dart';
import '../../features/auth/presentation/verify_screen.dart';
import '../../features/bike/presentation/bike_screen.dart';
import '../../features/hazards/presentation/report_screen.dart';
import '../../features/intro/intro_screen.dart';
import '../../features/map/presentation/map_screen.dart';
import '../../features/profile/presentation/account_screen.dart';
import '../../features/profile/presentation/delete_account_screen.dart';
import '../../features/stations/presentation/station_screen.dart';
import '../../features/swap/presentation/swap_screen.dart';
import '../../features/trips/presentation/trips_screen.dart';
import '../../features/wallet/presentation/top_up_screen.dart';
import '../../features/wallet/presentation/wallet_screen.dart';
import '../../features/wallet/presentation/withdraw_screen.dart';

/// Re-runs the router's redirect whenever the sign-in state changes.
class _AuthListenable extends ChangeNotifier {
  _AuthListenable(Ref ref) {
    ref.listen(authProvider, (_, _) => notifyListeners());
    ref.listen(introSeenProvider, (_, _) => notifyListeners());
  }
}

final routerProvider = Provider<GoRouter>((ref) {
  final refresh = _AuthListenable(ref);
  ref.onDispose(refresh.dispose);

  const outside = {'/splash', '/intro', '/signin', '/verify'};

  return GoRouter(
    initialLocation: '/splash',
    refreshListenable: refresh,
    redirect: (context, state) {
      final auth = ref.read(authProvider);
      final at = state.matchedLocation;
      switch (auth.status) {
        case AuthStatus.restoring:
          return at == '/splash' ? null : '/splash';
        case AuthStatus.signedOut:
          // First run on this phone: the walkthrough, then sign-in.
          final next = ref.read(introSeenProvider) ? '/signin' : '/intro';
          return at == next ? null : next;
        case AuthStatus.codeSent:
          return at == '/verify' ? null : '/verify';
        case AuthStatus.signedIn:
          if (outside.contains(at)) return auth.bike != null ? '/linked' : '/bike';
          return null;
      }
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const _Splash()),
      GoRoute(path: '/intro', builder: (_, _) => const IntroScreen()),
      GoRoute(path: '/signin', builder: (_, _) => const SignInScreen()),
      GoRoute(path: '/verify', builder: (_, _) => const VerifyScreen()),
      GoRoute(path: '/linked', builder: (_, _) => const LinkedScreen()),
      StatefulShellRoute.indexedStack(
        builder: (context, state, shell) => _Tabs(shell: shell),
        branches: [
          StatefulShellBranch(routes: [GoRoute(path: '/bike', builder: (_, _) => const BikeScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/map', builder: (_, _) => const MapScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/trips', builder: (_, _) => const TripsScreen())]),
          StatefulShellBranch(routes: [GoRoute(path: '/alerts', builder: (_, _) => const AlertsScreen())]),
        ],
      ),
      GoRoute(path: '/station/:id', builder: (_, s) => StationScreen(id: s.pathParameters['id']!)),
      GoRoute(path: '/swap/:stationId', builder: (_, s) => SwapScreen(stationId: s.pathParameters['stationId']!)),
      GoRoute(path: '/report', builder: (_, _) => const ReportScreen()),
      GoRoute(path: '/account', builder: (_, _) => const AccountScreen()),
      GoRoute(path: '/account/delete', builder: (_, _) => const DeleteAccountScreen()),
      GoRoute(path: '/wallet', builder: (_, _) => const WalletScreen()),
      GoRoute(path: '/wallet/top-up', builder: (_, _) => const TopUpScreen()),
      GoRoute(path: '/wallet/withdraw', builder: (_, _) => const WithdrawScreen()),
    ],
  );
});

/// Bike · Map · Trips · Alerts, each keeping its own scroll and state.
class _Tabs extends StatelessWidget {
  const _Tabs({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      body: shell,
      bottomNavigationBar: NavigationBar(
        selectedIndex: shell.currentIndex,
        onDestinationSelected: (i) => shell.goBranch(i, initialLocation: i == shell.currentIndex),
        destinations: const [
          NavigationDestination(icon: Icon(Icons.pedal_bike_outlined), selectedIcon: Icon(Icons.pedal_bike_rounded), label: 'Bike'),
          NavigationDestination(icon: Icon(Icons.map_outlined), selectedIcon: Icon(Icons.map_rounded), label: 'Map'),
          NavigationDestination(icon: Icon(Icons.route_outlined), selectedIcon: Icon(Icons.route_rounded), label: 'Trips'),
          NavigationDestination(icon: Icon(Icons.notifications_none_rounded), selectedIcon: Icon(Icons.notifications_rounded), label: 'Alerts'),
        ],
      ),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();
  @override
  Widget build(BuildContext context) => const Scaffold(body: Center(child: CircularProgressIndicator()));
}
