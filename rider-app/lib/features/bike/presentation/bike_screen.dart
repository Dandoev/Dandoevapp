import 'dart:math' as math;

import 'package:flutter/services.dart';
import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';

import '../../../core/settings/app_prefs.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../plan/data/plan_models.dart';
import '../../plan/presentation/plan_screen.dart' show planDay;
import '../../profile/presentation/rider_avatar.dart';
import '../../security/presentation/find_bike_sheet.dart';
import '../../trips/data/trip_models.dart';
import '../../trips/data/trip_providers.dart';
import '../../wallet/data/wallet_api.dart';
import '../application/bike_providers.dart';
import '../data/bike_models.dart';
import 'bike_display.dart';

/// Screen 4: My bike, the rider's dashboard. The bike itself first, in 3D inside its charge ring, with
/// the lock under it; then the things riders do most, their plan and wallet, the last 7 days, and
/// the way to everything else. Total distance and voltage are in Bike information.
/// Every reading shows its age; offline greys the last known values (BRD BIKE-01, NFR-04).
/// The lock shows as changed only once the bike confirms it (BIKE-05).
class BikeScreen extends ConsumerStatefulWidget {
  const BikeScreen({super.key});
  @override
  ConsumerState<BikeScreen> createState() => _BikeScreenState();
}

class _BikeScreenState extends ConsumerState<BikeScreen> {
  // The bike refreshes itself; the plan, wallet and rides are read again on coming back to the app.
  late final _app = AppLifecycleListener(onResume: _refreshRest);

  @override
  void initState() {
    super.initState();
    _app; // start listening
  }

  @override
  void dispose() {
    _app.dispose();
    super.dispose();
  }

  void _refreshRest() {
    ref.invalidate(tripsProvider);
    ref.invalidate(planProvider);
    ref.invalidate(walletSummaryProvider);
  }

  @override
  Widget build(BuildContext context) {
    final bike = ref.watch(bikeStatusProvider);
    // A ride just finished: the last 7 days have changed.
    ref.listen(bikeStatusProvider.select((b) => b.value?.lastTrip?.id), (was, now) {
      if (was != null && now != was) ref.invalidate(tripsProvider);
    });
    return AnnotatedRegion<SystemUiOverlayStyle>(
      value: SystemUiOverlayStyle.light,
      child: Scaffold(
        body: ColoredBox(
          // The status bar sits on the display's dark, also once the rest has scrolled up to it.
          color: AppColors.display.paper,
          child: SafeArea(
            bottom: false,
            child: ColoredBox(
              color: context.colors.paper,
              child: RefreshIndicator(
                onRefresh: () {
                  _refreshRest();
                  return ref.refresh(bikeStatusProvider.future);
                },
                child: switch (bike) {
                  AsyncData(:final value) => _Body(value),
                  AsyncError(:final error) when !bike.hasValue => ListView(children: [
                      StateMessage(title: "Couldn't load your bike", body: error.toString(), onRetry: () => ref.invalidate(bikeStatusProvider)),
                    ]),
                  _ => bike.hasValue ? _Body(bike.requireValue, cutOff: bike.hasError) : const Center(child: CircularProgressIndicator()),
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body(this.b, {this.cutOff = false});
  final BikeStatus b;
  final bool cutOff;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final week = ref.watch(tripsProvider).value;
    final days = week?.days ?? const [];
    return ListView(padding: const EdgeInsets.only(bottom: 24), children: [
      BikeDisplay(
        b,
        cutOff: cutOff,
        todayKm: days.isEmpty ? null : days.last.km,
        header: _Header(b),
        urgent: b.emergency == null ? null : _EmergencyCard(b.emergency!),
        notices: [
          if (b.stolen) const _StolenCard(),
          if (b.lowCharge && b.nearestStation != null) _LowCharge(b.nearestStation!),
        ],
      ),
      Padding(
        padding: const EdgeInsets.symmetric(horizontal: 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 16),
          Enter(
            order: 2,
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              _Action(Icons.location_searching_rounded, 'Find bike', () => showFindBike(context)),
              _Action(Icons.bolt_rounded, 'Swap battery', () => b.nearestStation == null ? context.go('/map') : context.push('/station/${b.nearestStation!.id}')),
              _Action(Icons.shield_outlined, 'Security', () => context.push('/security')),
              _Action(Icons.report_outlined, 'Report hazard', () => context.push('/report')),
            ]),
          ),
          const SizedBox(height: 16),
          const Enter(order: 3, child: _MoneyCard()),
          if (week != null && days.isNotEmpty) ...[
            const SizedBox(height: 16),
            Enter(child: _WeekCard(week)),
          ],
          const SizedBox(height: 16),
          Enter(
            order: 4,
            child: InfoCard(
              padding: EdgeInsets.zero,
              child: Column(children: [
                IconRow(
                  icon: Icons.speed_rounded,
                  title: 'Live ride',
                  subtitle: (b.speedKmh ?? 0) > 0 ? '${b.speedKmh} km/h now' : 'Speed and trip while you ride',
                  onTap: () => context.push('/live'),
                ),
                IconRow(divider: true, icon: Icons.history_rounded, title: 'Ride history', subtitle: 'Where you have been, and the battery it took', onTap: () => context.push('/trips/history')),
                IconRow(divider: true, icon: Icons.build_outlined, title: 'Bike health', subtitle: 'Service, condition and history', onTap: () => context.push('/service')),
                IconRow(divider: true, icon: Icons.info_outline_rounded, title: 'Bike information', subtitle: 'Full specs, battery and chassis details', onTap: () => context.push('/bike-info')),
                if (b.nearestStation != null)
                  IconRow(
                    divider: true,
                    icon: Icons.bolt_rounded,
                    tileColor: c.tint,
                    iconColor: c.brandOnSurface,
                    title: '${b.nearestStation!.name} · ${b.nearestStation!.distanceKm} km',
                    subtitle: '${b.nearestStation!.ready} batteries ready${b.nearestStation!.openUntil != null ? ' · open until ${b.nearestStation!.openUntil}' : ''}',
                    onTap: () => context.push('/station/${b.nearestStation!.id}'),
                  ),
              ]),
            ),
          ),
        ]),
      ),
    ]);
  }
}

/// Greeting, the bike's name (opens Bike information), SOS and account.
class _Header extends StatelessWidget {
  const _Header(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Row(children: [
      Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(_greeting(b.riderFirstName), style: AppText.caption.copyWith(fontSize: 15, color: c.ink2)),
          const SizedBox(height: 2),
          // Catalogue names already start with the brand ("DandoEv X2"): don't say it twice.
          Semantics(
            container: true, // its own button, not merged with the greeting
            button: true,
            label: '${b.displayName}. Open bike information',
            excludeSemantics: true,
            onTap: () => context.push('/bike-info'),
            child: InkWell(
              borderRadius: BorderRadius.circular(AppRadius.small),
              onTap: () => context.push('/bike-info'),
              child: Padding(
                padding: const EdgeInsets.only(bottom: 4),
                child: FittedBox(
                  fit: BoxFit.scaleDown, // one line, so a long name doesn't push the bike down
                  alignment: Alignment.centerLeft,
                  child: Row(children: [
                    Text(b.displayName, maxLines: 1, style: AppText.title.copyWith(fontSize: 26)),
                    const SizedBox(width: 2),
                    Icon(Icons.chevron_right_rounded, size: 26, color: c.caption),
                  ]),
                ),
              ),
            ),
          ),
        ]),
      ),
      const SizedBox(width: 12),
      IconButton.outlined(
        tooltip: 'Emergency',
        onPressed: () => context.push('/emergency'),
        style: IconButton.styleFrom(side: BorderSide.none, backgroundColor: AppColors.light.crit, fixedSize: const Size(44, 44)),
        icon: const Icon(Icons.sos_rounded, size: 26, color: Colors.white),
      ),
      const SizedBox(width: 4),
      IconButton.outlined(
        tooltip: 'Account',
        onPressed: () => context.push('/account'),
        style: IconButton.styleFrom(side: BorderSide.none, padding: EdgeInsets.zero, fixedSize: const Size(44, 44)),
        icon: RiderAvatar(b.riderPhotoUrl, size: 44),
      ),
    ]);
  }

  static String _greeting(String name) {
    final h = DateTime.now().toUtc().add(const Duration(hours: 1)).hour; // Lagos
    final part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return name.isEmpty ? part : '$part, $name';
  }
}

class _EmergencyCard extends StatelessWidget {
  const _EmergencyCard(this.e);

  /// asking | active
  final String e;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InfoCard(
      padding: EdgeInsets.zero,
      child: IconRow(
        icon: Icons.sos_rounded,
        tileColor: c.critTint,
        iconColor: c.crit,
        title: e == 'asking' ? 'Are you OK? Your bike fell' : 'Your call for help is open',
        subtitle: e == 'asking' ? 'Tap to answer, or we send for help' : 'Tap to say you’re OK, or to call',
        onTap: () => context.push('/emergency'),
      ),
    );
  }
}

class _StolenCard extends StatelessWidget {
  const _StolenCard();

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.report_gmailerrorred_rounded, tileColor: c.critTint, iconColor: c.crit, title: 'Reported stolen', subtitle: 'DandoEv is tracking it. Call us when you have it back.', onTap: () => context.push('/security')));
  }
}

/// Under 20%: the nearest station with batteries ready.
class _LowCharge extends StatelessWidget {
  const _LowCharge(this.station);
  final NearestStation station;

  @override
  Widget build(BuildContext context) {
    const c = AppColors.light; // a light card, to stand out on the dark display
    return Material(
      color: c.warnTint,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onTap: () => context.push('/station/${station.id}'),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Row(children: [
            Icon(Icons.warning_amber_rounded, color: c.warn),
            const SizedBox(width: 12),
            Expanded(
              child: Text.rich(
                TextSpan(children: [
                  const TextSpan(text: 'Low charge\n', style: TextStyle(fontSize: 16, fontWeight: FontWeight.w700)),
                  TextSpan(text: '${station.name}, ${station.distanceKm} km away\n${station.ready} batteries ready'),
                ]),
                style: AppText.caption.copyWith(fontSize: 15, color: c.ink),
              ),
            ),
            Icon(Icons.chevron_right_rounded, color: c.warn),
          ]),
      ),
      ),
    );
  }
}

/// The last 7 days: how far, how long and the CO₂ saved, with a bar for each day.
class _WeekCard extends StatelessWidget {
  const _WeekCard(this.s);
  final TripSummary s;
  static const _height = 122.0;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final top = math.max(1.0, s.days.map((d) => d.km).reduce(math.max));
    Widget figure(String label, String value) => Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: AppText.caption.copyWith(color: c.caption)),
          Text(value, style: AppText.number.copyWith(fontSize: 20, height: 1.3, letterSpacing: -0.3)),
        ]);
    return InfoCard(
      padding: const EdgeInsets.all(18),
      onTap: () => context.go('/trips'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('Last 7 days', style: AppText.heading)),
          Text('All trips', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.brandOnSurface)),
        ]),
        const SizedBox(height: 14),
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(flex: 4, child: Column(crossAxisAlignment: CrossAxisAlignment.start, spacing: 10, children: [
            figure('Distance', '${s.km} km'),
            figure('Riding time', Fmt.duration(s.minutes)),
            if ((s.co2Kg ?? 0) > 0) figure('CO₂ saved', '${s.co2Kg} kg'),
          ])),
          const SizedBox(width: 16),
          Expanded(
            flex: 6,
            child: Semantics(
              label: 'Kilometres each day: ${s.days.map((d) => '${DateFormat('EEEE').format(d.date)} ${d.km}').join(', ')}',
              excludeSemantics: true,
              child: Row(crossAxisAlignment: CrossAxisAlignment.end, spacing: 6, children: [
                for (final (i, d) in s.days.indexed)
                  Expanded(
                    child: Column(children: [
                      Container(
                        constraints: const BoxConstraints(maxWidth: 18),
                        height: d.km == 0 ? 2 : math.max(4, d.km / top * _height),
                        decoration: BoxDecoration(
                          color: d.km == 0 ? c.stone : i == s.days.length - 1 ? c.brandOnSurface : c.charging,
                          borderRadius: const BorderRadius.vertical(top: Radius.circular(4)),
                        ),
                      ),
                      const SizedBox(height: 6),
                      Text(
                        DateFormat('EEEEE').format(d.date),
                        style: AppText.caption.copyWith(fontSize: 12, fontWeight: i == s.days.length - 1 ? FontWeight.w600 : FontWeight.w400, color: i == s.days.length - 1 ? c.ink : c.caption),
                      ),
                    ]),
                  ),
              ]),
            ),
          ),
        ]),
      ]),
    );
  }
}

/// One of the things riders do most, one tap away.
class _Action extends StatelessWidget {
  const _Action(this.icon, this.label, this.onTap);
  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Expanded(
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(AppRadius.button),
        child: Padding(
          padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
          child: Column(children: [
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(AppRadius.button), border: Border.all(color: c.line)),
              child: Icon(icon, size: 25, color: c.brandOnSurface),
            ),
            const SizedBox(height: 8),
            Text(label, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, height: 1.25, fontWeight: FontWeight.w500, color: c.ink)),
          ]),
        ),
      ),
    );
  }
}

/// The rider's plan (when they have one) and wallet. A row still shows if its figure can't load.
class _MoneyCard extends ConsumerWidget {
  const _MoneyCard();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final w = ref.watch(walletSummaryProvider).value;
    final p = ref.watch(planProvider).value;
    final hidden = ref.watch(hideBalanceProvider);
    final owes = !hidden && w != null && w.balance < 0;
    String money(num n) => hidden ? Fmt.hidden : Fmt.naira(n);
    return InfoCard(
      padding: EdgeInsets.zero,
      child: Column(children: [
        if (p != null)
          IconRow(
            icon: p.late ? Icons.event_busy_outlined : Icons.event_available_outlined,
            tileColor: p.late ? c.critTint : p.dueToday ? c.warnTint : null,
            iconColor: p.late ? c.crit : p.dueToday ? c.warn : null,
            title: p.completed ? 'My plan · all paid' : !p.started || p.nextDue == null ? 'My plan' : p.late ? 'Pay ${money(p.payNow)} now' : 'Next payment · ${money(p.payNow)}',
            subtitle: p.completed
                ? 'The bike is yours'
                : !p.started || p.nextDue == null
                    ? 'Payments start once you have your bike'
                    : p.late ? (p.missed == 1 ? '1 payment missed' : '${p.missed} payments missed') : p.dueToday ? 'Due today' : 'Due ${planDay(p.nextDue!)} · ${p.paymentsPaid} of ${p.paymentsTotal} paid',
            onTap: () => context.push('/plan'),
          ),
        IconRow(
          divider: p != null,
          icon: Icons.account_balance_wallet_rounded,
          tileColor: owes ? c.critTint : null,
          iconColor: owes ? c.crit : null,
          title: w == null ? 'Wallet' : 'Wallet · ${money(w.balance)}',
          subtitle: owes ? 'This is what you owe. Add money to clear it' : 'Add money, withdraw and see your activity',
          onTap: () => context.push('/wallet'),
        ),
      ]),
    );
  }
}
