import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/status_chip.dart';
import '../../wallet/data/wallet_api.dart';
import '../data/plan_models.dart';

String planDay(DateTime d) => DateFormat('EEE d MMM').format(d);

/// My plan: what to pay next, how far along the rider is, and every payment.
class PlanScreen extends ConsumerWidget {
  const PlanScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final plan = ref.watch(planProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('My plan')),
      body: switch (plan) {
        _ when plan.hasValue => plan.value == null
            ? const StateMessage(icon: Icons.verified_outlined, title: 'No payment plan', body: 'There’s no plan on this bike, so there’s nothing to pay here.')
            : RefreshIndicator(onRefresh: () => ref.refresh(planProvider.future), child: _Body(plan.value!)),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your plan", body: '$error', onRetry: () => ref.invalidate(planProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends StatefulWidget {
  const _Body(this.p);
  final BikePlan p;
  @override
  State<_Body> createState() => _BodyState();
}

class _BodyState extends State<_Body> {
  bool _all = false;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = widget.p;
    // To start with: what's owed and coming up, not a year of payments.
    final open = p.schedule.where((x) => !x.paid).toList();
    final shown = _all ? p.schedule : open.take(5).toList();
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      Enter(child: _PayCard(p)),
      const SizedBox(height: 12),
      Enter(order: 1, child: _Progress(p)),
      if (p.schedule.isNotEmpty) ...[
        const SizedBox(height: 24),
        Text(_all ? 'All payments' : 'Coming up', style: AppText.heading),
        const SizedBox(height: 10),
        if (shown.isNotEmpty) InfoCard(padding: EdgeInsets.zero, child: Column(children: [for (final (i, x) in shown.indexed) _PaymentRow(x, first: i == 0)])),
        const SizedBox(height: 12),
        AppButton(_all ? 'Show only what’s left' : 'See all ${p.paymentsTotal} payments', kind: AppButtonKind.secondary, onPressed: () => setState(() => _all = !_all)),
      ],
      const SizedBox(height: 16),
      Text(
        'On the day it’s due, a payment comes out of your wallet first. If that isn’t enough, we use the bank account or card you linked in the DandoEv app.',
        style: AppText.caption.copyWith(color: c.caption),
      ),
    ]);
  }
}

class _PayCard extends ConsumerStatefulWidget {
  const _PayCard(this.p);
  final BikePlan p;
  @override
  ConsumerState<_PayCard> createState() => _PayCardState();
}

class _PayCardState extends ConsumerState<_PayCard> {
  bool _busy = false;

  Future<void> _pay() async {
    final p = widget.p;
    final messenger = ScaffoldMessenger.of(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: Text('Pay ${Fmt.naira(p.payNow)}?'),
        content: Text('It comes out of your wallet, which has ${Fmt.naira(p.walletBalance)}.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Not now')),
          TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('Pay')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _busy = true);
    try {
      final r = await ref.read(apiClientProvider).post('/api/rider/plan/pay', {'paymentId': p.nextId, 'amount': p.payNow});
      messenger.showSnackBar(SnackBar(content: Text('${Fmt.naira(r['paid'] as num)} paid. Thank you.')));
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.isOffline ? 'We lost the connection. Check below whether it was paid before you try again.' : e.message)));
    } finally {
      if (mounted) {
        ref.invalidate(planProvider);
        ref.invalidate(walletSummaryProvider);
        setState(() => _busy = false);
      }
    }
  }

  Future<void> _addMoney() async {
    final short = widget.p.short.ceil();
    await context.push('/wallet/top-up?amount=${short < 100 ? 100 : short}');
    if (mounted) ref.invalidate(planProvider);
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final p = widget.p;
    if (p.completed) {
      return const InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.verified_outlined, title: 'All paid. The bike is yours.', subtitle: 'You’ve finished your plan.'));
    }
    if (!p.started) {
      return const InfoCard(padding: EdgeInsets.zero, child: IconRow(icon: Icons.event_outlined, title: 'Not started yet', subtitle: 'Payments start once DandoEv records that you have your bike.'));
    }
    final (label, tone, chip) = p.late
        ? ('To pay now', ChipTone.critical, p.missed == 1 ? '1 missed' : '${p.missed} missed')
        : p.dueToday ? ('To pay today', ChipTone.attention, 'Due today') : ('Next payment', ChipTone.good, 'Up to date');
    return InfoCard(
      radius: AppRadius.hero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(label, style: AppText.caption.copyWith(fontSize: 14, color: c.caption))),
          const SizedBox(width: 8),
          StatusChip(chip, tone: tone),
        ]),
        const SizedBox(height: 4),
        FittedBox(fit: BoxFit.scaleDown, child: Text(Fmt.naira(p.payNow), style: AppText.figure.copyWith(fontSize: 44, letterSpacing: -1))),
        if (p.nextDue != null)
          Text(
            [p.late ? 'Oldest was due ${planDay(p.nextDue!)}' : 'Due ${planDay(p.nextDue!)}', if (p.lateFees > 0) 'includes ${Fmt.naira(p.lateFees)} late fee'].join(' · '),
            style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
          ),
        if (p.canPay) ...[
          const SizedBox(height: 18),
          if (p.short == 0)
            AppButton(p.late || p.dueToday ? 'Pay now' : 'Pay early', loading: _busy, onPressed: _pay)
          else ...[
            AppButton('Add ${Fmt.naira(p.short.ceil())} to pay', icon: Icons.add_rounded, onPressed: _addMoney),
            const SizedBox(height: 8),
            Text('Your wallet has ${Fmt.naira(p.walletBalance)}.', style: AppText.caption.copyWith(color: c.caption)),
          ],
        ],
      ]),
    );
  }
}

class _Progress extends StatelessWidget {
  const _Progress(this.p);
  final BikePlan p;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final done = p.total <= 0 ? 0.0 : (p.paid / p.total).clamp(0.0, 1.0).toDouble();
    return InfoCard(
      padding: const EdgeInsets.fromLTRB(18, 18, 18, 4),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('${(done * 100).floor()}% of the way to owning it', style: AppText.heading),
        const SizedBox(height: 12),
        ClipRRect(
          borderRadius: BorderRadius.circular(4),
          child: LinearProgressIndicator(value: done, minHeight: 8, color: c.brandOnSurface, backgroundColor: c.stone, semanticsLabel: 'Plan paid'),
        ),
        const SizedBox(height: 6),
        KeyValueRow('Paid so far', Fmt.naira(p.paid), first: true),
        KeyValueRow('Left to pay', Fmt.naira(p.left)),
        KeyValueRow('Payments made', '${p.paymentsPaid} of ${p.paymentsTotal}'),
        if (p.endsOn != null && !p.completed) KeyValueRow('Last payment', DateFormat('d MMM y').format(p.endsOn!)),
      ]),
    );
  }
}

class _PaymentRow extends StatelessWidget {
  const _PaymentRow(this.x, {required this.first});
  final PlanPayment x;
  final bool first;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (note, color) = switch (x.status) {
      'paid' => ('Paid', c.pos),
      'paid_late' => ('Paid ${DateFormat('d MMM').format(x.paidOn!)}, late', c.warn),
      'part_paid' => ('Part paid', c.warn),
      'missed' => ('Missed', c.crit),
      'due' => ('Due today', c.warn),
      _ => ('Upcoming', c.caption),
    };
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: c.lineSoft))),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(DateFormat('EEE d MMM y').format(x.date), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            Text('Payment ${x.number}${x.lateFee > 0 ? ' · ${Fmt.naira(x.lateFee)} late fee' : ''}', style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        const SizedBox(width: 12),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(Fmt.naira(x.amount), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
          Text(note, style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: color)),
        ]),
      ]),
    );
  }
}
