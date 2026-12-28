import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/directions.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/door_grid.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/status_chip.dart';
import '../../wallet/data/wallet_api.dart';
import '../../swap/presentation/active_swap_card.dart';
import '../application/station_providers.dart';
import '../data/station_models.dart';

/// Screen 6: one station, its doors, and the price for this swap (BRD SWAP-02, SWAP-06).
class StationScreen extends ConsumerWidget {
  const StationScreen({super.key, required this.id});
  final String id;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(stationProvider(id));
    return Scaffold(
      appBar: AppBar(),
      body: switch (s) {
        AsyncData(:final value) => _Body(value),
        AsyncError(:final error) => StateMessage(title: "Couldn't load the station", body: error.toString(), onRetry: () => ref.invalidate(stationProvider(id))),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends StatelessWidget {
  const _Body(this.s);
  final Station s;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final canSwap = s.canSwap;
    return SafeArea(
      top: false,
      child: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 0, 20, 16), children: [
            const ActiveSwapCard(),
            Enter(child: Text(s.name, style: AppText.title.copyWith(fontSize: 28))),
            const SizedBox(height: 4),
            Text('${s.address} · ${s.distanceKm} km', style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
            const SizedBox(height: 12),
            Wrap(spacing: 8, runSpacing: 8, children: [
              StatusChip(s.open ? s.hours : 'Closed now · ${s.hours}', tone: s.open ? ChipTone.good : ChipTone.neutral, dot: true),
              StatusChip('Updated ${Fmt.ago(s.updatedAt)}'),
            ]),
            const SizedBox(height: 14),
            AppButton('Directions', kind: AppButtonKind.secondary, icon: Icons.directions_rounded, onPressed: () => openDirections(context, s.lat, s.lng)),
            const SizedBox(height: 14),
            Enter(
              order: 1,
              child: InfoCard(
                radius: AppRadius.hero,
                child: Row(children: [
                  Expanded(flex: 2, child: FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text('Ready to swap', style: AppText.caption.copyWith(color: c.caption)),
                    Text('${s.ready}', style: AppText.figure.copyWith(fontSize: 64, color: c.brandOnSurface)),
                    Text('of ${s.doors} doors', style: AppText.caption.copyWith(color: c.caption)),
                  ]))),
                  const SizedBox(width: 20),
                  Expanded(
                    flex: 3,
                    child: Container(
                      padding: const EdgeInsets.all(8),
                      decoration: BoxDecoration(color: c.stone, borderRadius: BorderRadius.circular(14)),
                      child: DoorGrid(states: s.doorStates, cellHeight: 26),
                    ),
                  ),
                ]),
              ),
            ),
            const SizedBox(height: 10),
            Wrap(spacing: 14, runSpacing: 6, children: [
              _Legend(c.brand, 'Ready'),
              _Legend(c.charging, 'Charging'),
              _Legend(null, 'Empty door'),
              _Legend(c.line, 'Out of service'),
            ]),
            if (s.prices.isNotEmpty) ...[
              const SizedBox(height: 20),
              Enter(order: 2, child: _PriceCard(s)),
              _TopUpHint(s.yourPrice),
            ],
            if (s.cardTap) ...[const SizedBox(height: 12), const CardTapNote()],
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(children: [
            Text(
              canSwap ? "You're only charged once the cabinet confirms your new battery is out." : 'This station can\'t take a swap right now.',
              style: AppText.caption.copyWith(color: c.caption),
              textAlign: TextAlign.center,
            ),
            const SizedBox(height: 12),
            AppButton(
              'Swap here',
              icon: Icons.bolt_rounded,
              onPressed: canSwap ? () => context.push('/swap/${s.id}') : null,
            ),
          ]),
        ),
      ]),
    );
  }
}

/// The wallet can't cover this swap: add the difference by card or bank transfer first.
class _TopUpHint extends ConsumerWidget {
  const _TopUpHint(this.price);
  final int? price;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final w = ref.watch(walletSummaryProvider).value;
    final short = w == null || price == null ? 0 : (price! - w.balance).ceil();
    if (short <= 0) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: InfoCard(
        padding: EdgeInsets.zero,
        child: IconRow(
          icon: Icons.account_balance_wallet_outlined,
          tileColor: c.warnTint,
          iconColor: c.warn,
          title: 'Add ${Fmt.naira(short)} for this swap',
          subtitle: 'By card or bank transfer',
          onTap: () => context.push('/wallet/top-up?amount=${short < 100 ? 100 : short}'),
        ),
      ),
    );
  }
}

class _PriceCard extends StatelessWidget {
  const _PriceCard(this.s);
  final Station s;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final pct = s.yourChargePercent;
    return InfoCard(
      padding: const EdgeInsets.all(18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Price for this swap', style: AppText.caption.copyWith(color: c.caption)),
              if (pct != null) ...[
                const SizedBox(height: 4),
                Text.rich(TextSpan(text: 'Your battery is at ', children: [
                  TextSpan(text: '$pct%', style: TextStyle(color: c.ink, fontWeight: FontWeight.w700)),
                ]), style: AppText.caption.copyWith(color: c.ink2)),
              ],
            ]),
          ),
          Text(s.yourPrice == null ? '—' : Fmt.naira(s.yourPrice!), style: AppText.number.copyWith(fontSize: 28)),
        ]),
        const SizedBox(height: 14),
        Row(children: [
          for (final (i, band) in s.prices.indexed) ...[
            if (i > 0) const SizedBox(width: 4),
            Expanded(
              child: Container(
                padding: const EdgeInsets.symmetric(vertical: 8, horizontal: 2),
                decoration: BoxDecoration(
                  color: pct != null && band.covers(pct) ? c.primaryButton : c.stone,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Column(children: [
                  Text(band.label, style: AppText.caption.copyWith(fontSize: 11, fontWeight: FontWeight.w600, color: pct != null && band.covers(pct) ? Colors.white : c.ink2)),
                  const SizedBox(height: 2),
                  Text(band.price == null ? '—' : Fmt.naira(band.price!),
                      style: AppText.caption.copyWith(fontSize: 11, color: pct != null && band.covers(pct) ? Colors.white : c.ink2)),
                ]),
              ),
            ),
          ],
        ]),
        const SizedBox(height: 10),
        Text('The less charge you return, the more you pay. Paid from your DandoEv wallet.', style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
      ]),
    );
  }
}

class _Legend extends StatelessWidget {
  const _Legend(this.color, this.label);
  final Color? color;
  final String label;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Row(mainAxisSize: MainAxisSize.min, children: [
      Container(
        width: 10,
        height: 10,
        decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(3), border: color == null ? Border.all(color: c.caption, width: 1.5) : null),
      ),
      const SizedBox(width: 6),
      Text(label, style: AppText.caption.copyWith(fontSize: 12, color: c.ink2)),
    ]);
  }
}
