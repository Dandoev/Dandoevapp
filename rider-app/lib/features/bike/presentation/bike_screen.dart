import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/battery_meter.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../wallet/data/wallet_api.dart';
import '../application/bike_providers.dart';
import '../data/bike_models.dart';

/// Screen 4: My bike. Charge first, then range, then the state of the bike.
/// Every reading shows its age; offline greys the last known values (BRD BIKE-01, NFR-04).
/// The lock is read-only: riders never control it (BIKE-02).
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

class _Body extends StatelessWidget {
  const _Body(this.b);
  final BikeStatus b;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (statusText, statusColor) = switch (b.connection) {
      Connection.live => ('Online', c.pos),
      Connection.stale => ('Waiting for update', c.warn),
      Connection.offline => ('Offline', c.caption),
    };
    final updated = b.offline ? 'Last seen ${Fmt.dayTime(b.lastSeenAt)}' : 'Updated ${Fmt.ago(b.lastSeenAt)}';
    final big = b.offline ? c.caption : c.ink;

    return ListView(padding: const EdgeInsets.fromLTRB(20, 16, 20, 24), children: [
      Enter(
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(_greeting(b.riderFirstName), style: AppText.caption.copyWith(fontSize: 14, color: c.caption)),
              const SizedBox(height: 2),
              // Catalogue names already start with the brand ("DandoEv X2"): don't say it twice.
              Text(
                'My ${b.displayName}',
                style: AppText.title.copyWith(fontSize: 26),
              ),
            ]),
          ),
          IconButton.outlined(
            tooltip: 'Account',
            onPressed: () => context.push('/account'),
            style: IconButton.styleFrom(side: BorderSide(color: c.line), backgroundColor: c.surface, fixedSize: const Size(44, 44)),
            icon: Icon(Icons.person_outline_rounded, color: c.ink),
          ),
        ]),
      ),
      const SizedBox(height: 16),
      Enter(
        order: 1,
        child: InfoCard(
          radius: AppRadius.hero,
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Row(children: [
              Container(width: 8, height: 8, decoration: BoxDecoration(color: statusColor, shape: BoxShape.circle)),
              const SizedBox(width: 8),
              Text(statusText, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: statusColor)),
              const Spacer(),
              Text(updated, style: AppText.caption.copyWith(color: c.caption)),
            ]),
            const SizedBox(height: 18),
            Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Charge', style: AppText.caption.copyWith(color: c.caption)),
                  Text.rich(
                    TextSpan(children: [
                      TextSpan(text: b.chargePercent?.toString() ?? '—'),
                      if (b.chargePercent != null) TextSpan(text: '%', style: AppText.figure.copyWith(fontSize: 32, letterSpacing: -0.5)),
                    ]),
                    style: AppText.figure.copyWith(color: big),
                  ),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.only(bottom: 6),
                child: Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text('Range, estimated', style: AppText.caption.copyWith(color: c.caption)),
                  Text(
                    b.offline || b.rangeKm == null ? 'Unavailable' : 'About ${Fmt.km(b.rangeKm!)}',
                    style: AppText.number.copyWith(color: big),
                  ),
                ]),
              ),
            ]),
            const SizedBox(height: 16),
            BatteryMeter(percent: b.chargePercent ?? 0, offline: b.offline),
            const SizedBox(height: 18),
            Divider(color: c.lineSoft),
            const SizedBox(height: 14),
            Row(children: [
              _Stat('Odometer', b.odometerKm == null ? '—' : Fmt.km(b.odometerKm!)),
              _Stat('Mode', b.mode == null ? '—' : '${b.mode} · ${b.modeName ?? ''}'),
              _Stat('Speed limit', b.speedLimitKmh == null ? '—' : '${b.speedLimitKmh} km/h'),
            ]),
          ]),
        ),
      ),
      if (b.lowCharge && b.nearestStation != null) ...[
        const SizedBox(height: 16),
        Enter(
          order: 2,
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
      Enter(
        order: 2,
        child: InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(
              icon: b.locked ? Icons.lock_rounded : Icons.lock_open_rounded,
              title: b.locked ? 'Locked' : 'Unlocked',
              subtitle: b.locked ? 'Locked by DandoEv. Call support if this is a mistake.' : 'The lock is managed by DandoEv operations',
            ),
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
      const SizedBox(height: 16),
      const Enter(order: 3, child: _WalletRow()),
    ]);
  }

  static String _greeting(String name) {
    final h = DateTime.now().toUtc().add(const Duration(hours: 1)).hour; // Lagos
    final part = h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
    return name.isEmpty ? part : '$part, $name';
  }
}

class _Stat extends StatelessWidget {
  const _Stat(this.label, this.value);
  final String label, value;

  @override
  Widget build(BuildContext context) => Expanded(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: AppText.caption.copyWith(fontSize: 12, color: context.colors.caption)),
          const SizedBox(height: 2),
          Text(value, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
        ]),
      );
}

/// The DandoEv wallet balance, opening the wallet. Shows the row even if the balance can't load.
class _WalletRow extends ConsumerWidget {
  const _WalletRow();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final w = ref.watch(walletSummaryProvider).value;
    return InfoCard(
      padding: EdgeInsets.zero,
      child: IconRow(
        icon: Icons.account_balance_wallet_rounded,
        title: w == null ? 'Wallet' : 'Wallet · ${Fmt.naira(w.balance)}',
        subtitle: 'Add money, withdraw and see your activity',
        onTap: () => context.push('/wallet'),
      ),
    );
  }
}
