import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/settings/app_prefs.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/battery_meter.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/scan_sheet.dart';
import '../../stations/application/station_providers.dart';
import '../../stations/data/station_models.dart';
import '../../wallet/data/wallet_api.dart';
import '../application/swap_controller.dart';
import 'active_swap_card.dart';
import 'swap_history_screen.dart';

/// Everything about swapping in one place: the battery now and what a swap costs, scan the
/// cabinet you're at, stations nearby, and past swaps.
class SwapHomeScreen extends ConsumerStatefulWidget {
  const SwapHomeScreen({super.key});

  @override
  ConsumerState<SwapHomeScreen> createState() => _SwapHomeScreenState();
}

class _SwapHomeScreenState extends ConsumerState<SwapHomeScreen> {
  bool _looking = false;
  String? _scanError;

  Future<void> _scan() async {
    final code = await showScanSheet(context, title: 'Scan the cabinet', hint: 'Hold your phone over the code on the swap cabinet.');
    if (code == null || !mounted) return;
    setState(() {
      _looking = true;
      _scanError = null;
    });
    try {
      final s = await stationByCode(ref.read(apiClientProvider), code);
      if (mounted) context.push('/swap/${s.id}?code=${Uri.encodeQueryComponent(code)}');
    } on ApiException catch (e) {
      _scanError = e.message;
    } finally {
      if (mounted) setState(() => _looking = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final list = ref.watch(stationListProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Swap battery')),
      body: RefreshIndicator(
        onRefresh: () async {
          ref.invalidate(activeSwapProvider);
          ref.invalidate(walletSummaryProvider);
          ref.invalidate(pastSwapsProvider);
          ref.invalidate(stationListProvider);
          await ref.read(stationListProvider.future).then((_) {}, onError: (_) {});
        },
        child: switch (list) {
          AsyncValue(:final value?) => ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
              const ActiveSwapCard(),
              Enter(child: _BatteryCard(value)),
              const SizedBox(height: 16),
              AppButton('Scan the cabinet', icon: Icons.qr_code_scanner_rounded, loading: _looking, onPressed: _scan),
              if (_scanError != null) ...[
                const SizedBox(height: 10),
                Text(_scanError!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit)),
              ],
              if (value.stations.any((s) => s.cardTap)) ...[const SizedBox(height: 16), const CardTapNote()],
              const SizedBox(height: 28),
              Text('Stations near you', style: AppText.heading),
              const SizedBox(height: 10),
              Enter(order: 1, child: _Stations(value.stations)),
              const _Recent(),
            ]),
          AsyncError(:final error) => ListView(children: [StateMessage(title: "Couldn't load stations", body: '$error', onRetry: () => ref.invalidate(stationListProvider))]),
          _ => const Center(child: CircularProgressIndicator()),
        },
      ),
    );
  }
}

/// The battery on the bike, what swapping it costs now, and whether the wallet covers it.
class _BatteryCard extends ConsumerWidget {
  const _BatteryCard(this.l);
  final StationList l;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final pct = l.yourChargePercent, price = l.yourPrice;
    final balance = ref.watch(walletSummaryProvider).value?.balance;
    final hidden = ref.watch(hideBalanceProvider);
    final short = balance == null || price == null ? 0 : (price - balance).ceil();
    return InfoCard(
      radius: AppRadius.hero,
      padding: EdgeInsets.zero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 18, 20, 18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
              Expanded(child: _Figure('Your battery', pct == null ? '—' : '$pct%')),
              const SizedBox(width: 16),
              Expanded(child: _Figure('Swap now for', price == null ? '—' : Fmt.naira(price), end: true)),
            ]),
            const SizedBox(height: 14),
            BatteryMeter(percent: pct, height: 14),
            const SizedBox(height: 12),
            Text(
              pct == null ? 'Your bike hasn’t sent its charge yet. The cabinet reads it when you return the battery.' : 'The cabinet reads the charge again when you return it, and that sets the price.',
              style: AppText.caption.copyWith(color: c.caption),
            ),
          ]),
        ),
        if (balance != null)
          IconRow(
            divider: true,
            icon: Icons.account_balance_wallet_outlined,
            tileColor: short > 0 ? c.warnTint : null,
            iconColor: short > 0 ? c.warn : null,
            title: short > 0 && !hidden ? 'Add ${Fmt.naira(short)} to swap' : 'Wallet · ${hidden ? Fmt.hidden : Fmt.naira(balance)}',
            subtitle: short > 0 ? (hidden ? 'Not enough for this swap. Tap to add money.' : 'You have ${Fmt.naira(balance)}. Pay in by card or transfer.') : price == null ? 'Swaps are paid from here' : 'Enough for this swap',
            onTap: () => context.push(short > 0 ? '/wallet/top-up?amount=${short < 100 ? 100 : short}' : '/wallet'),
          ),
      ]),
    );
  }
}

class _Figure extends StatelessWidget {
  const _Figure(this.label, this.value, {this.end = false});
  final String label, value;
  final bool end;

  @override
  Widget build(BuildContext context) => Column(crossAxisAlignment: end ? CrossAxisAlignment.end : CrossAxisAlignment.start, children: [
        Text(label, style: AppText.caption.copyWith(color: context.colors.caption)),
        const SizedBox(height: 2),
        FittedBox(fit: BoxFit.scaleDown, child: Text(value, style: AppText.number.copyWith(fontSize: 32, letterSpacing: -0.8))),
      ]);
}

class _Stations extends StatelessWidget {
  const _Stations(this.stations);
  final List<Station> stations;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    if (stations.isEmpty) return const InfoCard(child: StateMessage(icon: Icons.bolt_rounded, title: 'No stations yet', body: 'Swap stations show here as DandoEv opens them.'));
    return InfoCard(
      padding: EdgeInsets.zero,
      child: Column(children: [
        for (final (i, s) in stations.indexed)
          InkWell(
            onTap: () => context.push('/station/${s.id}'),
            child: Container(
              padding: const EdgeInsets.fromLTRB(18, 14, 12, 14),
              decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.lineSoft))),
              child: Row(children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(s.name, style: AppText.row.copyWith(fontSize: 16, fontWeight: FontWeight.w600)),
                    const SizedBox(height: 2),
                    Text('${s.distanceKm} km · ${s.open ? s.hours : 'Closed now'}', style: AppText.caption.copyWith(color: c.caption)),
                  ]),
                ),
                const SizedBox(width: 12),
                Text(
                  s.canSwap ? '${s.ready} ready' : s.open ? 'None ready' : 'Closed',
                  style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: s.canSwap ? c.pos : c.caption),
                ),
                const SizedBox(width: 4),
                Icon(Icons.chevron_right_rounded, color: c.caption),
              ]),
            ),
          ),
      ]),
    );
  }
}

class _Recent extends ConsumerWidget {
  const _Recent();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final past = ref.watch(pastSwapsProvider).value ?? const [];
    if (past.isEmpty) return const SizedBox.shrink();
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 20),
      Row(children: [
        Expanded(child: Text('Your last swaps', style: AppText.heading)),
        TextButton(onPressed: () => context.push('/swaps'), child: Text('See all', style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: c.brandOnSurface))),
      ]),
      const SizedBox(height: 2),
      InfoCard(padding: EdgeInsets.zero, child: Column(children: [for (final (i, s) in past.take(3).indexed) PastSwapRow(s, first: i == 0, receipt: false)])),
    ]);
  }
}
