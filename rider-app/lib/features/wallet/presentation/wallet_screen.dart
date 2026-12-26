import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/settings/app_prefs.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/wallet_api.dart';

/// The rider's DandoEv wallet: balance, add money, withdraw, and what moved.
class WalletScreen extends ConsumerStatefulWidget {
  const WalletScreen({super.key});

  @override
  ConsumerState<WalletScreen> createState() => _WalletScreenState();
}

class _WalletScreenState extends ConsumerState<WalletScreen> {
  @override
  void initState() {
    super.initState();
    // The Bike tab keeps the last balance in memory: read it again each time the wallet opens, so
    // a payment missed since then shows. Then credit any bank transfer whose webhook was missed.
    Future.microtask(() {
      if (!mounted) return;
      refreshWallet(ref);
      _sync();
    });
  }

  Future<void> _sync() async {
    final credited = await ref.read(walletApiProvider).sync();
    if (!mounted) return;
    if (credited > 0) refreshWallet(ref);
  }

  Future<void> _refresh() async {
    await ref.read(walletApiProvider).sync();
    if (!mounted) return;
    refreshWallet(ref);
    await ref.read(walletSummaryProvider.future).catchError((_) => WalletSummary(balance: 0, bonus: 0, withdrawable: 0, heldForPlan: false));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final summary = ref.watch(walletSummaryProvider);
    final txs = ref.watch(walletTransactionsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Wallet')),
      body: RefreshIndicator(
        onRefresh: _refresh,
        child: ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 32), children: [
          summary.when(
            loading: () => const SizedBox(height: 168, child: Center(child: CircularProgressIndicator())),
            error: (e, _) => StateMessage(title: "Couldn't load your wallet", body: '$e', onRetry: () => ref.invalidate(walletSummaryProvider)),
            data: (w) => _BalanceCard(w: w),
          ),
          const SizedBox(height: 16),
          Row(children: [
            Expanded(child: AppButton('Add money', icon: Icons.add_rounded, onPressed: () => context.push('/wallet/top-up'))),
            const SizedBox(width: 12),
            Expanded(child: AppButton('Withdraw', kind: AppButtonKind.secondary, icon: Icons.north_east_rounded, onPressed: () => context.push('/wallet/withdraw'))),
          ]),
          const _SavingsCard(),
          const SizedBox(height: 28),
          Text('Recent activity', style: AppText.heading),
          const SizedBox(height: 10),
          txs.when(
            loading: () => const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
            error: (e, _) => StateMessage(title: "Couldn't load your activity", body: '$e', onRetry: () => ref.invalidate(walletTransactionsProvider)),
            data: (list) => list.isEmpty
                ? StateMessage(icon: Icons.receipt_long_rounded, title: 'Nothing yet', body: 'Money you add, withdraw or pay from your wallet shows here.')
                : InfoCard(
                    padding: EdgeInsets.zero,
                    child: Column(children: [
                      for (var i = 0; i < list.length && i < 50; i++) _TxRow(tx: list[i], divider: i > 0),
                    ]),
                  ),
          ),
          const SizedBox(height: 16),
          Text('This is the same wallet as your DandoEv app.', style: AppText.caption.copyWith(color: c.caption), textAlign: TextAlign.center),
        ]),
      ),
    );
  }
}

class _BalanceCard extends ConsumerWidget {
  const _BalanceCard({required this.w});
  final WalletSummary w;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final hidden = ref.watch(hideBalanceProvider);
    return Container(
      padding: const EdgeInsets.all(22),
      decoration: BoxDecoration(color: c.primaryButton, borderRadius: BorderRadius.circular(AppRadius.hero)),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text('Wallet balance', style: AppText.caption.copyWith(color: Colors.white.withValues(alpha: 0.75)))),
          IconButton(
            tooltip: hidden ? 'Show balance' : 'Hide balance',
            onPressed: ref.read(hideBalanceProvider.notifier).toggle,
            icon: Icon(hidden ? Icons.visibility_off_outlined : Icons.visibility_outlined, size: 20, color: Colors.white),
          ),
        ]),
        Text(hidden ? Fmt.hidden : Fmt.naira(w.balance), style: AppText.figure.copyWith(fontSize: 44, color: Colors.white, letterSpacing: -1.5)),
        if (w.balance < 0 && !hidden) ...[
          const SizedBox(height: 4),
          Text('This is what you owe. Add money to clear it.', style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: Colors.white)),
        ],
        const SizedBox(height: 12),
        if ((w.heldForPlan || w.balance < 0) && w.note != null)
          Text(w.note!, style: AppText.caption.copyWith(color: Colors.white.withValues(alpha: 0.85)))
        else if (!hidden)
          Text(
            [
              '${Fmt.naira(w.withdrawable)} can be withdrawn',
              if (w.bonus > 0) '${Fmt.naira(w.bonus)} bonus',
            ].join(' · '),
            style: AppText.caption.copyWith(color: Colors.white.withValues(alpha: 0.85)),
          ),
      ]),
    );
  }
}

/// Savings: what is saved, how much each time, where it comes from and when it unlocks.
/// Nothing shows without savings, or while they can't be read (the wallet above still works).
class _SavingsCard extends ConsumerWidget {
  const _SavingsCard();

  static String _every(int days) => switch (days) { 1 => 'a day', 7 => 'a week', 30 => 'a month', _ => 'every $days days' };

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final s = ref.watch(savingsProvider).value;
    if (s == null || (s.plan == null && s.own.isEmpty)) return const SizedBox.shrink();
    final hidden = ref.watch(hideBalanceProvider);
    String money(num n) => hidden ? Fmt.hidden : Fmt.naira(n);
    final p = s.plan;
    final note = AppText.caption.copyWith(color: c.caption);
    return Padding(
      padding: const EdgeInsets.only(top: 20),
      child: InfoCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Icon(Icons.savings_outlined, size: 20, color: c.brandOnSurface),
            const SizedBox(width: 8),
            Text('Savings', style: AppText.heading),
          ]),
          const SizedBox(height: 6),
          Text(money(s.total), style: AppText.figure.copyWith(fontSize: 30, letterSpacing: -0.8)),
          if (p != null) ...[
            const SizedBox(height: 4),
            Text(p.perDay > 0 ? '${money(p.perDay)} a day, inside your bike payments' : 'From your bike payments', style: note),
            if (p.days > 0) ...[
              const SizedBox(height: 10),
              ClipRRect(
                borderRadius: BorderRadius.circular(4),
                child: LinearProgressIndicator(value: (p.collected / p.days).clamp(0.0, 1.0), minHeight: 6, color: c.brandOnSurface, backgroundColor: c.stone, semanticsLabel: 'Days saved'),
              ),
              const SizedBox(height: 6),
              Text.rich(TextSpan(children: [
                TextSpan(text: '${p.collected} of ${p.days} days saved'),
                if (p.missed > 0) TextSpan(text: ' · ${p.missed} missed', style: TextStyle(color: c.crit, fontWeight: FontWeight.w600)),
              ]), style: note),
            ],
            if (p.lockedUntil != null) Text('Unlocks ${Fmt.day(p.lockedUntil!)}, when your plan ends', style: note),
          ],
          for (final g in s.own) ...[
            const SizedBox(height: 4),
            Text('${money(g.amount)} ${_every(g.intervalDays)}, ${g.fromBank ? 'from your wallet first, then your bank' : 'from your wallet'}', style: note),
            Text('Paid back with interest on ${Fmt.day(g.releaseDate)}', style: note),
          ],
        ]),
      ),
    );
  }
}

class _TxRow extends StatelessWidget {
  const _TxRow({required this.tx, required this.divider});
  final WalletTx tx;
  final bool divider;

  static const _icons = {
    'topup': Icons.add_rounded,
    'withdrawal': Icons.north_east_rounded,
    'repayment': Icons.event_repeat_rounded,
    'savings': Icons.savings_rounded,
    'late_fee': Icons.schedule_rounded,
    'order': Icons.shopping_bag_rounded,
    'refund': Icons.undo_rounded,
  };

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final money = tx.amount >= 0;
    final pending = tx.status == 'pending', failed = tx.status == 'failed';
    final amountColor = failed ? c.caption : money ? c.pos : c.ink;
    final sub = [if (tx.subtitle != null && tx.subtitle!.isNotEmpty) tx.subtitle!, Fmt.dayTime(tx.date), if (pending) 'Pending', if (failed) 'Failed'].join(' · ');
    return Container(
      decoration: BoxDecoration(border: divider ? Border(top: BorderSide(color: c.lineSoft)) : null),
      padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 14),
      child: Row(children: [
        Container(
          width: 38,
          height: 38,
          decoration: BoxDecoration(color: money ? c.posTint : c.stone, borderRadius: BorderRadius.circular(12)),
          child: Icon(_icons[tx.kind] ?? Icons.swap_horiz_rounded, size: 20, color: money ? c.pos : c.ink2),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(tx.title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text(sub, style: AppText.caption.copyWith(fontSize: 12, color: c.caption), maxLines: 2, overflow: TextOverflow.ellipsis),
          ]),
        ),
        const SizedBox(width: 8),
        Text(
          '${money ? '+' : '−'}${Fmt.naira(tx.amount.abs())}',
          style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: amountColor, decoration: failed ? TextDecoration.lineThrough : null),
        ),
      ]),
    );
  }
}
