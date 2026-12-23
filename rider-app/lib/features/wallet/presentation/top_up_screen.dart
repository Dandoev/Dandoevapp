import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/wallet_api.dart';

/// Add money: by bank transfer to the rider's own DandoEv account number, or by card (Paystack).
class TopUpScreen extends ConsumerStatefulWidget {
  const TopUpScreen({super.key, this.amount});

  /// What the rider is short of, filled in for them.
  final int? amount;

  @override
  ConsumerState<TopUpScreen> createState() => _TopUpScreenState();
}

class _TopUpScreenState extends ConsumerState<TopUpScreen> with WidgetsBindingObserver {
  late bool _card = widget.amount != null;
  late final _amount = TextEditingController(text: widget.amount?.toString() ?? '');
  bool _busy = false;
  /// A card payment opened in the browser, checked when the rider comes back.
  String? _pendingRef;
  String? _status;

  @override
  void initState() {
    super.initState();
    WidgetsBinding.instance.addObserver(this);
  }

  @override
  void dispose() {
    WidgetsBinding.instance.removeObserver(this);
    _amount.dispose();
    super.dispose();
  }

  @override
  void didChangeAppLifecycleState(AppLifecycleState state) {
    if (state == AppLifecycleState.resumed && _pendingRef != null) _check();
  }

  num get _value => num.tryParse(_amount.text.replaceAll(RegExp(r'[^0-9]'), '')) ?? 0;

  void _snack(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> _payByCard() async {
    final amount = _value;
    if (amount < 100) return _snack('Enter an amount from ₦100.');
    final api = ref.read(walletApiProvider);
    setState(() => _busy = true);
    try {
      final fee = await api.fee('card', amount);
      if (!mounted) return;
      final go = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('Pay ${Fmt.naira(amount + fee)}'),
          content: Text(fee > 0
              ? '${Fmt.naira(amount)} goes into your wallet. The card charge is ${Fmt.naira(fee)}.\n\nYou\'ll pay on Paystack\'s secure page, then come back to this app.'
              : 'You\'ll pay on Paystack\'s secure page, then come back to this app.'),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Continue')),
          ],
        ),
      );
      if (go != true) return;
      final checkout = await api.startCardTopUp(amount);
      _pendingRef = checkout.reference;
      _status = null;
      // The phone's browser: coming back to the app is what triggers the check (see didChangeAppLifecycleState).
      final opened = await launchUrl(checkout.url, mode: LaunchMode.externalApplication);
      if (!opened && mounted) _snack("Couldn't open the payment page. Try again.");
    } on ApiException catch (e) {
      if (mounted) _snack(e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _check() async {
    final ref0 = _pendingRef;
    if (ref0 == null) return;
    setState(() => _busy = true);
    try {
      final status = await ref.read(walletApiProvider).checkTopUp(ref0);
      if (!mounted) return;
      if (status == 'success') {
        _pendingRef = null;
        refreshWallet(ref);
        await showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Money added'),
            content: Text('${Fmt.naira(_value)} is in your wallet.'),
            actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
          ),
        );
        if (mounted) Navigator.of(context).maybePop();
        return;
      }
      setState(() => _status = status == 'failed' || status == 'reversed'
          ? 'The payment didn\'t go through. You haven\'t been charged.'
          : 'We haven\'t received the payment yet. If you finished paying, check again in a moment.');
    } on ApiException catch (e) {
      if (mounted) setState(() => _status = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      appBar: AppBar(title: const Text('Add money')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 32), children: [
        SegmentedButton<bool>(
          segments: const [
            ButtonSegment(value: false, icon: Icon(Icons.account_balance_rounded), label: Text('Bank transfer')),
            ButtonSegment(value: true, icon: Icon(Icons.credit_card_rounded), label: Text('Card')),
          ],
          selected: {_card},
          showSelectedIcon: false,
          onSelectionChanged: (s) => setState(() => _card = s.first),
        ),
        const SizedBox(height: 20),
        if (!_card) const _BankTransfer() else ...[
          Text('How much?', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
          const SizedBox(height: 8),
          TextField(
            controller: _amount,
            keyboardType: TextInputType.number,
            inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(7)],
            style: AppText.number,
            decoration: const InputDecoration(prefixText: '₦ ', hintText: '5000'),
            onChanged: (_) => setState(() {}),
          ),
          const SizedBox(height: 12),
          Wrap(spacing: 8, children: [
            for (final v in const [2000, 5000, 10000, 20000])
              ActionChip(label: Text(Fmt.naira(v)), onPressed: () => setState(() => _amount.text = '$v')),
          ]),
          const SizedBox(height: 24),
          AppButton(_pendingRef == null ? 'Pay by card' : 'Pay again', icon: Icons.lock_rounded, loading: _busy && _pendingRef == null, onPressed: _busy ? null : _payByCard),
          if (_pendingRef != null) ...[
            const SizedBox(height: 12),
            AppButton("I've paid, check now", kind: AppButtonKind.secondary, loading: _busy, onPressed: _busy ? null : _check),
          ],
          if (_status != null) ...[
            const SizedBox(height: 16),
            Text(_status!, style: AppText.caption.copyWith(color: c.ink2), textAlign: TextAlign.center),
          ],
          const SizedBox(height: 16),
          Text('Card payments are handled by Paystack. DandoEv never sees your card details.', style: AppText.caption.copyWith(color: c.caption), textAlign: TextAlign.center),
        ],
      ]),
    );
  }
}

class _BankTransfer extends ConsumerWidget {
  const _BankTransfer();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final account = ref.watch(fundingAccountProvider);
    final charges = ref.watch(transferChargesProvider).value ?? const <TransferCharge>[];
    return account.when(
      loading: () => const Padding(padding: EdgeInsets.all(32), child: Center(child: CircularProgressIndicator())),
      error: (e, _) => StateMessage(title: "Couldn't load your account number", body: '$e', onRetry: () => ref.invalidate(fundingAccountProvider)),
      data: (a) => a == null
          ? const StateMessage(
              icon: Icons.account_balance_rounded,
              title: 'Bank transfer isn\'t available yet',
              body: 'Use a card for now, or call DandoEv support.',
            )
          : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
              Text('Send money to your own DandoEv account. It goes straight into your wallet.', style: AppText.body.copyWith(color: c.ink2)),
              const SizedBox(height: 16),
              InfoCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(a.bankName, style: AppText.caption.copyWith(color: c.caption)),
                  const SizedBox(height: 4),
                  Row(children: [
                    Expanded(child: Text(a.accountNumber, style: AppText.number.copyWith(fontSize: 28, letterSpacing: 1))),
                    IconButton.filledTonal(
                      tooltip: 'Copy account number',
                      icon: const Icon(Icons.copy_rounded),
                      onPressed: () async {
                        await Clipboard.setData(ClipboardData(text: a.accountNumber));
                        if (context.mounted) ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text('Account number copied')));
                      },
                    ),
                  ]),
                  const SizedBox(height: 4),
                  Text(a.accountName, style: AppText.row),
                ]),
              ),
              if (charges.any((r) => r.charge > 0)) ...[
                const SizedBox(height: 16),
                Text('Transfer charge', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
                const SizedBox(height: 6),
                for (final r in charges)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 4),
                    child: Text(
                      '${r.upTo == null ? '${Fmt.naira(r.from)} and above' : '${Fmt.naira(r.from)} – ${Fmt.naira(r.upTo!)}'}: ${r.charge > 0 ? Fmt.naira(r.charge) : 'free'}',
                      style: AppText.caption.copyWith(color: c.ink2),
                    ),
                  ),
                Text('The charge comes off what you send.', style: AppText.caption.copyWith(color: c.caption)),
              ],
              const SizedBox(height: 16),
              Text('Transfers usually arrive within a few minutes. Pull down on your wallet to refresh.', style: AppText.caption.copyWith(color: c.caption)),
            ]),
    );
  }
}
