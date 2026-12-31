import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../features/alerts/presentation/alerts_screen.dart';
import '../../features/auth/application/auth_controller.dart';
import '../../features/auth/presentation/linked_screen.dart';
import '../../features/auth/presentation/locked_out_screen.dart';
import '../../features/auth/presentation/sign_in_screen.dart';
import '../../features/auth/presentation/verify_screen.dart';
import '../../features/bike/application/bike_providers.dart';
import '../../features/bike/presentation/bike_info_screen.dart';
import '../../features/bike/presentation/bike_screen.dart';
import '../../features/hazards/presentation/report_screen.dart';
import '../../features/intro/intro_screen.dart';
import '../../features/map/presentation/map_screen.dart';
import '../../features/profile/presentation/account_screen.dart';
import '../../features/profile/presentation/delete_account_screen.dart';
import '../../features/emergency/presentation/contact_screen.dart';
import '../../features/emergency/presentation/emergency_screen.dart';
import '../../features/plan/presentation/plan_screen.dart';
import '../../features/ride/presentation/live_ride_screen.dart';
import '../../features/security/presentation/security_screen.dart';
import '../../features/security/presentation/stolen_screen.dart';
import '../../features/service/presentation/book_service_screen.dart';
import '../../features/service/presentation/check_screen.dart';
import '../../features/service/presentation/report_fault_screen.dart';
import '../../features/service/presentation/service_centres_screen.dart';
import '../../features/service/presentation/service_screen.dart';
import '../../features/stations/presentation/station_screen.dart';
import '../../features/swap/presentation/swap_history_screen.dart';
import '../../features/swap/presentation/swap_home_screen.dart';
import '../../features/swap/presentation/swap_screen.dart';
import '../../features/trips/presentation/history_screen.dart';
import '../../features/trips/presentation/trip_screen.dart';
import '../../features/trips/presentation/trips_screen.dart';
import '../../features/wallet/presentation/top_up_screen.dart';
import '../../features/wallet/presentation/wallet_screen.dart';
import '../../features/wallet/presentation/withdraw_screen.dart';
import '../theme/app_theme.dart';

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
          // Locked out for missed payments: only that screen, and emergency help.
          if (auth.lockedOut != null) return at == '/locked-out' || at.startsWith('/emergency') ? null : '/locked-out';
          if (at == '/locked-out') return '/bike';
          if (outside.contains(at)) return auth.bike != null ? '/linked' : '/bike';
          return null;
      }
    },
    routes: [
      GoRoute(path: '/splash', builder: (_, _) => const _Splash()),
      GoRoute(path: '/intro', builder: (_, _) => const IntroScreen()),
      GoRoute(path: '/signin', builder: (_, _) => const SignInScreen()),
      GoRoute(path: '/verify', builder: (_, _) => const VerifyScreen()),
      GoRoute(path: '/locked-out', builder: (_, _) => const LockedOutScreen()),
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
      GoRoute(path: '/bike-info', builder: (_, _) => const BikeInfoScreen()),
      GoRoute(path: '/plan', builder: (_, _) => const PlanScreen()),
      GoRoute(path: '/emergency', builder: (_, _) => const EmergencyScreen()),
      GoRoute(path: '/emergency/contact', builder: (_, _) => const EmergencyContactScreen()),
      GoRoute(path: '/live', builder: (_, _) => const LiveRideScreen()),
      GoRoute(path: '/security', builder: (_, _) => const SecurityScreen()),
      GoRoute(path: '/security/stolen', builder: (_, _) => const StolenScreen()),
      GoRoute(path: '/service', builder: (_, _) => const ServiceScreen()),
      GoRoute(path: '/service/book', builder: (_, _) => const BookServiceScreen()),
      GoRoute(path: '/service/check', builder: (_, _) => const CheckScreen()),
      GoRoute(path: '/service/fault', builder: (_, _) => const ReportFaultScreen()),
      GoRoute(path: '/service/centres', builder: (_, _) => const ServiceCentresScreen()),
      GoRoute(path: '/trips/history', builder: (_, _) => const HistoryScreen()), // before :id
      GoRoute(path: '/trips/:id', builder: (_, s) => TripScreen(id: s.pathParameters['id']!)),
      GoRoute(path: '/swaps', builder: (_, _) => const SwapHistoryScreen()),
      GoRoute(path: '/station/:id', builder: (_, s) => StationScreen(id: s.pathParameters['id']!)),
      GoRoute(path: '/swap', builder: (_, _) => const SwapHomeScreen()),
      GoRoute(path: '/swap/:stationId', builder: (_, s) => SwapScreen(stationId: s.pathParameters['stationId']!, code: s.uri.queryParameters['code'])),
      GoRoute(path: '/report', builder: (_, _) => const ReportScreen()),
      GoRoute(path: '/account', builder: (_, _) => const AccountScreen()),
      GoRoute(path: '/account/delete', builder: (_, _) => const DeleteAccountScreen()),
      GoRoute(path: '/wallet', builder: (_, _) => const WalletScreen()),
      GoRoute(path: '/wallet/top-up', builder: (_, s) => TopUpScreen(amount: int.tryParse(s.uri.queryParameters['amount'] ?? ''))),
      GoRoute(path: '/wallet/withdraw', builder: (_, _) => const WithdrawScreen()),
    ],
  );
});

/// Bike · Map · Trips · Alerts, each keeping its own scroll and state.
class _Tabs extends ConsumerWidget {
  const _Tabs({required this.shell});
  final StatefulNavigationShell shell;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final unread = shell.currentIndex != 3 && (ref.watch(bikeStatusProvider).value?.unreadAlerts ?? 0) > 0;
    return Scaffold(
      body: shell,
      bottomNavigationBar: Theme(
        data: shell.currentIndex == 0 ? AppTheme.display : Theme.of(context), // My bike runs to the bottom of the screen
        child: NavigationBar(
        selectedIndex: shell.currentIndex,
        onDestinationSelected: (i) {
          if (i == 3) ref.invalidate(alertsProvider); // always the latest, and older dots cleared
          shell.goBranch(i, initialLocation: i == shell.currentIndex);
        },
        destinations: [
          const NavigationDestination(icon: Icon(Icons.pedal_bike_outlined), selectedIcon: Icon(Icons.pedal_bike_rounded), label: 'Bike'),
          const NavigationDestination(icon: Icon(Icons.map_outlined), selectedIcon: Icon(Icons.map_rounded), label: 'Map'),
          const NavigationDestination(icon: Icon(Icons.route_outlined), selectedIcon: Icon(Icons.route_rounded), label: 'Trips'),
          NavigationDestination(
            icon: Badge(isLabelVisible: unread, smallSize: 8, child: const Icon(Icons.notifications_none_rounded)),
            selectedIcon: const Icon(Icons.notifications_rounded),
            tooltip: unread ? 'Alerts, new' : 'Alerts', label: 'Alerts'),
        ],
      )),
    );
  }
}

class _Splash extends StatelessWidget {
  const _Splash();
  @override
  Widget build(BuildContext context) => const Scaffold(body: Center(child: CircularProgressIndicator()));
}
