import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/settings/app_prefs.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/battery_meter.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../plan/data/plan_models.dart';
import '../../plan/presentation/plan_screen.dart' show planDay;
import '../../security/data/bike_control.dart';
import '../../security/presentation/find_bike_sheet.dart';
import '../../wallet/data/wallet_api.dart';
import '../application/bike_providers.dart';
import '../data/bike_models.dart';

/// Screen 4: My bike, the rider's dashboard. The battery first and big; then the things riders
/// do most, their plan and wallet, what the bike is doing now, and the way to everything else.
/// The bike's photo lives in Bike information.
/// Every reading shows its age; offline greys the last known values (BRD BIKE-01, NFR-04).
/// The lock shows as changed only once the bike confirms it (BIKE-05).
class BikeScreen extends ConsumerWidget {
  const BikeScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final bike = ref.watch(bikeStatusProvider);
    return Scaffold(
      body: SafeArea(
        bottom: false,
        child: RefreshIndicator(
          onRefresh: () => ref.refresh(bikeStatusProvider.future),
          child: switch (bike) {
            AsyncData(:final value) => _Body(value),
            AsyncError(:final error) when !bike.hasValue => ListView(children: [
                StateMessage(title: "Couldn't load your bike", body: error.toString(), onRetry: () => ref.invalidate(bikeStatusProvider)),
              ]),
            _ => bike.hasValue ? _Body(bike.requireValue) : const Center(child: CircularProgressIndicator()),
          },
        ),
      ),
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 16, 20, 24), children: [
      Enter(
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_greeting(b.riderFirstName), style: AppText.caption.copyWith(fontSize: 14, color: c.caption)),
              const SizedBox(height: 2),
              // Catalogue names already start with the brand ("DandoEv X2"): don't say it twice.
              FittedBox(
                fit: BoxFit.scaleDown, // one line, so a long name doesn't push the bike down
                alignment: Alignment.centerLeft,
                child: Text('My ${b.displayName}', maxLines: 1, style: AppText.title.copyWith(fontSize: 26)),
              ),
            ]),
          ),
          const SizedBox(width: 12),
          IconButton.outlined(
            tooltip: 'Emergency',
            onPressed: () => context.push('/emergency'),
            style: IconButton.styleFrom(side: BorderSide(color: c.critTint), backgroundColor: c.critTint, fixedSize: const Size(44, 44)),
            icon: Icon(Icons.sos_rounded, size: 24, color: c.crit),
          ),
          const SizedBox(width: 4),
          IconButton.outlined(
            tooltip: 'Account',
            onPressed: () => context.push('/account'),
            style: IconButton.styleFrom(side: BorderSide(color: c.line), backgroundColor: c.surface, fixedSize: const Size(44, 44)),
            icon: Icon(Icons.person_outline_rounded, color: c.ink),
          ),
        ]),
      ),
      const SizedBox(height: 16),
      if (b.emergency case final e?) ...[
        InfoCard(
          padding: EdgeInsets.zero,
          child: IconRow(
            icon: Icons.sos_rounded,
            tileColor: c.critTint,
            iconColor: c.crit,
            title: e == 'asking' ? 'Are you OK? Your bike fell' : 'Your call for help is open',
            subtitle: e == 'asking' ? 'Tap to answer, or we send for help' : 'Tap to say you’re OK, or to call',
            onTap: () => context.push('/emergency'),
          ),
        ),
        const SizedBox(height: 12),
      ],
      Enter(order: 1, child: _BatteryCard(b)),
      if (b.stolen) ...[
        const SizedBox(height: 12),
        InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.report_gmailerrorred_rounded, tileColor: c.critTint, iconColor: c.crit, title: 'Reported stolen', subtitle: 'DandoEv is tracking it. Call us when you have it back.', onTap: () => context.push('/security'))),
      ],
      const SizedBox(height: 16),
      Enter(
        order: 2,
        child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _LockAction(b),
          _Action(Icons.location_searching_rounded, 'Find bike', () => showFindBike(context)),
          _Action(Icons.bolt_rounded, 'Swap battery', () => b.nearestStation == null ? context.go('/map') : context.push('/station/${b.nearestStation!.id}')),
          _Action(Icons.report_outlined, 'Report hazard', () => context.push('/report')),
        ]),
      ),
      if (b.lowCharge && b.nearestStation != null) ...[
        const SizedBox(height: 16),
        Enter(
          order: 3,
          child: Material(
            color: c.warnTint,
            borderRadius: BorderRadius.circular(16),
            child: InkWell(
              borderRadius: BorderRadius.circular(16),
              onTap: () => context.push('/station/${b.nearestStation!.id}'),
              child: Padding(
                padding: const EdgeInsets.all(16),
                child: Row(children: [
                  Icon(Icons.warning_amber_rounded, color: c.warn),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Text.rich(
                      TextSpan(children: [
                        const TextSpan(text: 'Low charge. ', style: TextStyle(fontWeight: FontWeight.w700)),
                        TextSpan(text: '${b.nearestStation!.name} is ${b.nearestStation!.distanceKm} km away with ${b.nearestStation!.ready} batteries ready.'),
                      ]),
                      style: AppText.caption.copyWith(fontSize: 14, color: c.ink),
                    ),
                  ),
                ]),
              ),
            ),
          ),
        ),
      ],
      const SizedBox(height: 16),
      const Enter(order: 3, child: _MoneyCard()),
      const SizedBox(height: 16),
      Enter(
        order: 3,
        child: InfoCard(
          padding: const EdgeInsets.fromLTRB(18, 16, 10, 16),
          onTap: () => context.push('/live'),
          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
            _Stat('Speed', b.speedKmh == null ? '—' : '${b.speedKmh} km/h'),
            _Stat('Total distance', b.odometerKm == null ? '—' : Fmt.km(b.odometerKm!)),
            _Stat('Mode', b.modeName ?? '—', b.speedLimitKmh == null ? null : 'Up to ${b.speedLimitKmh} km/h'),
            Icon(Icons.chevron_right_rounded, color: c.caption),
          ]),
        ),
      ),
      const SizedBox(height: 16),
      Enter(
        order: 4,
        child: InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(
              icon: Icons.shield_outlined,
              title: 'Security',
              subtitle: b.locked
                  ? switch (b.lockedBy) { 'staff' => 'Locked by DandoEv', 'rider' => 'Locked by you', 'auto' => 'Locked itself while parked', _ => 'Locked' }
                  : 'Unlocked · alarm, auto-lock and cards',
              onTap: () => context.push('/security'),
            ),
            IconRow(divider: true, icon: Icons.build_outlined, title: 'Bike health', subtitle: 'Service, condition and history', onTap: () => context.push('/service')),
            IconRow(divider: true, icon: Icons.info_outline_rounded, title: 'Bike information', subtitle: 'Photo, battery, motor and chassis details', onTap: () => context.push('/bike-info')),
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
            if (b.lastTrip case final t?)
              IconRow(
                divider: true,
                icon: Icons.route_rounded,
                title: 'Last ride · ${t.km} km',
                subtitle: '${Fmt.dayTime(t.startedAt)} · ${Fmt.duration(t.minutes)} · ${t.from} to ${t.to}',
                onTap: () => t.id == null ? context.go('/trips') : context.push('/trips/${t.id}'),
              ),
          ]),
        ),
      ),
    ]);
  }

  static String _greeting(String name) {
    final h = DateTime.now().toUtc().add(const Duration(hours: 1)).hour; // Lagos
    final part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return name.isEmpty ? part : '$part, $name';
  }
}

/// The battery: charge, range and the 20-step meter, with its voltage and health below.
class _BatteryCard extends StatelessWidget {
  const _BatteryCard(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (statusText, statusColor) = switch (b.connection) {
      Connection.live => ('Online', c.pos),
      Connection.stale => ('Waiting for update', c.warn),
      Connection.offline => ('Offline', c.caption),
    };
    final h = b.batteryHealth;
    final noRange = b.offline || b.rangeKm == null;
    final big = b.offline || b.chargePercent == null ? c.caption : c.ink;
    final label = AppText.caption.copyWith(color: c.caption);
    return InfoCard(
      radius: AppRadius.hero,
      onTap: () => context.push('/bike-info'),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
          width: double.infinity,
          child: Wrap(alignment: WrapAlignment.spaceBetween, spacing: 12, children: [
            Row(mainAxisSize: MainAxisSize.min, children: [
              Container(width: 8, height: 8, decoration: BoxDecoration(color: statusColor, shape: BoxShape.circle)),
              const SizedBox(width: 8),
              Flexible(child: Text(statusText, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: statusColor))),
            ]),
            Text(b.offline ? 'Last seen ${Fmt.dayTime(b.lastSeenAt)}' : 'Updated ${Fmt.ago(b.lastSeenAt)}', style: label),
          ]),
        ),
        const SizedBox(height: 18),
        // The range drops under the charge when both don't fit (small phone, large text).
        SizedBox(
          width: double.infinity,
          child: Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.end, spacing: 12, runSpacing: 4, children: [
            Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(mainAxisSize: MainAxisSize.min, children: [
                Text(b.charging && !b.offline ? 'Charging' : 'Charge', style: label),
                if (b.charging && !b.offline) Icon(Icons.bolt_rounded, size: 16, color: c.pos),
              ]),
              Text.rich(
                TextSpan(children: [
                  TextSpan(text: b.chargePercent?.toString() ?? '—'),
                  if (b.chargePercent != null) TextSpan(text: '%', style: AppText.figure.copyWith(fontSize: 32, letterSpacing: -0.5)),
                ]),
                style: AppText.figure.copyWith(color: big),
              ),
            ]),
            Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('Range, estimated', style: label),
                Text(noRange ? 'Unavailable' : 'About ${Fmt.km(b.rangeKm!)}', style: AppText.number.copyWith(color: noRange ? c.caption : c.ink)),
              ]),
            ),
          ]),
        ),
        const SizedBox(height: 16),
        BatteryMeter(percent: b.chargePercent, offline: b.offline),
        const SizedBox(height: 18),
        Divider(color: c.lineSoft),
        const SizedBox(height: 14),
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          _Stat('Voltage', b.batteryVolts == null ? 'Unavailable' : '${b.batteryVolts!.toStringAsFixed(1)} V'),
          const SizedBox(width: 12),
          _Stat('Battery health', h == null ? 'After your next swap' : '${h.percent}% · ${h.label}'),
        ]),
      ]),
    );
  }
}

/// Locks or unlocks from the dashboard. When it can't, tapping says why.
class _LockAction extends ConsumerWidget {
  const _LockAction(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final busy = ref.watch(bikeControlProvider)['lock'];
    return _Action(
      b.locked ? Icons.lock_open_rounded : Icons.lock_rounded,
      busy != null ? (busy.kind == 'lock' ? 'Locking…' : 'Unlocking…') : b.locked ? 'Unlock' : 'Lock',
      () {
        if (busy != null) return;
        final why = !b.canControl ? "Locking isn't available yet. Please try again later." : b.lockBlock?.message;
        if (why != null) {
          ScaffoldMessenger.of(context)
            ..hideCurrentSnackBar()
            ..showSnackBar(SnackBar(content: Text(why)));
          return;
        }
        toggleLock(context, ref, locked: b.locked);
      },
      busy: busy != null,
    );
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value, [this.note]);
  final String label, value;
  final String? note;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Expanded(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(label, style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
        const SizedBox(height: 2),
        Text(value, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
        if (note != null) Text(note!, style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
      ]),
    );
  }
}

/// One of the things riders do most, one tap away.
class _Action extends StatelessWidget {
  const _Action(this.icon, this.label, this.onTap, {this.busy = false});
  final IconData icon;
  final String label;
  final VoidCallback onTap;
  final bool busy;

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
              width: 52,
              height: 52,
              decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(AppRadius.button), border: Border.all(color: c.line)),
              child: busy
                  ? Center(child: SizedBox.square(dimension: 20, child: CircularProgressIndicator(strokeWidth: 2, color: c.brandOnSurface)))
                  : Icon(icon, size: 22, color: c.brandOnSurface),
            ),
            const SizedBox(height: 8),
            Text(label, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 12, height: 1.25, fontWeight: FontWeight.w500, color: c.ink2)),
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
          title: w == null ? 'Wallet' : 'Wallet · ${money(w.balance)}',
          subtitle: 'Add money, withdraw and see your activity',
          onTap: () => context.push('/wallet'),
        ),
      ]),
    );
  }
}
