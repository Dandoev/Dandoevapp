import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/wallet_api.dart';

/// Withdraw to the rider's own bank account (same rules as the DandoEv app:
/// own name only, minimum amount, closed while a plan is being paid).
class WithdrawScreen extends ConsumerStatefulWidget {
  const WithdrawScreen({super.key});

  @override
  ConsumerState<WithdrawScreen> createState() => _WithdrawScreenState();
}

class _WithdrawScreenState extends ConsumerState<WithdrawScreen> {
  final _amount = TextEditingController();
  final _number = TextEditingController();
  bool _useSaved = true;
  Bank? _bank;
  String? _accountName;
  String? _lookupError;
  bool _lookingUp = false;
  bool _busy = false;

  @override
  void dispose() {
    _amount.dispose();
    _number.dispose();
    super.dispose();
  }

  num get _value => num.tryParse(_amount.text) ?? 0;

  void _snack(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> _lookup() async {
    final bank = _bank, number = _number.text;
    setState(() {
      _accountName = null;
      _lookupError = null;
    });
    if (bank == null || number.length != 10) return;
    setState(() => _lookingUp = true);
    try {
      final name = await ref.read(walletApiProvider).accountName(bank.code, number);
      if (mounted && _bank == bank && _number.text == number) setState(() => _accountName = name);
    } on ApiException catch (e) {
      if (mounted) setState(() => _lookupError = e.message);
    } finally {
      if (mounted) setState(() => _lookingUp = false);
    }
  }

  Future<void> _pickBank() async {
    final picked = await showModalBottomSheet<Bank>(context: context, isScrollControlled: true, showDragHandle: true, builder: (_) => const _BankPicker());
    if (picked == null) return;
    setState(() => _bank = picked);
    await _lookup();
  }

  Future<void> _send(WithdrawInfo info) async {
    final amount = _value;
    final saved = _useSaved && info.savedBank != null;
    if (amount < info.min) return _snack('The smallest withdrawal is ${Fmt.naira(info.min)}.');
    if (amount > info.available) return _snack('You can withdraw up to ${Fmt.naira(info.available)}.');
    if (!saved && (_bank == null || _number.text.length != 10 || _accountName == null)) {
      return _snack('Choose your bank and type your 10-digit account number.');
    }
    final to = saved ? '${info.savedBank!.bankName} ••••${info.savedBank!.accountLast4}' : '${_bank!.name} ••••${_number.text.substring(6)}';
    final api = ref.read(walletApiProvider);
    setState(() => _busy = true);
    try {
      final fee = await api.fee('payout', amount);
      if (!mounted) return;
      final go = await showDialog<bool>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text('Send ${Fmt.naira(amount)}?'),
          content: Text([
            'To $to${saved ? '' : ' ($_accountName)'}.',
            if (fee > 0) 'Transaction charge: ${Fmt.naira(fee)}. It comes from your wallet, or off the amount if your wallet can\'t cover it.',
          ].join('\n\n')),
          actions: [
            TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
            TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Send')),
          ],
        ),
      );
      if (go != true) return;
      final message = await api.withdraw(amount, bankCode: saved ? null : _bank!.code, accountNumber: saved ? null : _number.text);
      if (!mounted) return;
      refreshWallet(ref);
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: const Text('Withdrawal sent'),
          content: Text(message),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
        ),
      );
      if (mounted) Navigator.of(context).maybePop();
    } on ApiException catch (e) {
      if (mounted) _snack(e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final info = ref.watch(withdrawInfoProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Withdraw')),
      body: info.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => StateMessage(title: "Couldn't load your wallet", body: '$e', onRetry: () => ref.invalidate(withdrawInfoProvider)),
        data: (w) {
          if (w.blocked != null) return StateMessage(icon: Icons.lock_clock_rounded, title: 'Withdrawals are paused', body: w.blocked);
          final saved = w.savedBank;
          final useSaved = _useSaved && saved != null;
          return ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 32), children: [
            InfoCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('You can withdraw', style: AppText.caption.copyWith(color: c.caption)),
                const SizedBox(height: 4),
                Text(Fmt.naira(w.available), style: AppText.number.copyWith(fontSize: 30)),
                if (w.note != null) ...[
                  const SizedBox(height: 6),
                  Text(w.note!, style: AppText.caption.copyWith(color: c.ink2)),
                ],
                if (w.bonus > 0 && w.kept < w.bonus) ...[
                  const SizedBox(height: 6),
                  Text('${Fmt.naira(w.bonus)} of your wallet is a bonus from DandoEv: it pays your instalments but can\'t be withdrawn.', style: AppText.caption.copyWith(color: c.ink2)),
                ],
              ]),
            ),
            const SizedBox(height: 20),
            Text('Amount', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
            const SizedBox(height: 8),
            TextField(
              controller: _amount,
              keyboardType: TextInputType.number,
              inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(8)],
              style: AppText.number,
              decoration: InputDecoration(
                prefixText: '₦ ',
                hintText: 'From ${Fmt.naira(w.min).substring(1)}',
                suffixIcon: TextButton(onPressed: () => setState(() => _amount.text = '${w.available.floor()}'), child: const Text('All')),
              ),
              onChanged: (_) => setState(() {}),
            ),
            const SizedBox(height: 20),
            Text('Send to', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
            const SizedBox(height: 8),
            if (saved != null)
              InfoCard(
                padding: EdgeInsets.zero,
                child: RadioGroup<bool>(
                  groupValue: useSaved,
                  onChanged: (v) => setState(() => _useSaved = v ?? true),
                  child: Column(children: [
                    RadioListTile<bool>(
                      value: true,
                      title: Text('${saved.bankName} ••••${saved.accountLast4}', style: AppText.row),
                      subtitle: saved.accountName == null ? null : Text(saved.accountName!, style: AppText.caption.copyWith(color: c.caption)),
                    ),
                    Divider(height: 1, color: c.lineSoft),
                    RadioListTile<bool>(value: false, title: Text('Another account in my name', style: AppText.row)),
                  ]),
                ),
              ),
            if (!useSaved) ...[
              if (saved != null) const SizedBox(height: 12),
              InkWell(
                borderRadius: BorderRadius.circular(AppRadius.field),
                onTap: _pickBank,
                child: InputDecorator(
                  decoration: const InputDecoration(labelText: 'Bank', suffixIcon: Icon(Icons.expand_more_rounded)),
                  child: Text(_bank?.name ?? 'Choose your bank', style: AppText.row.copyWith(color: _bank == null ? c.caption : c.ink)),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _number,
                keyboardType: TextInputType.number,
                inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(10)],
                decoration: InputDecoration(labelText: 'Account number', hintText: '10 digits', errorText: _lookupError),
                onChanged: (v) {
                  if (v.length == 10) {
                    _lookup();
                  } else if (_accountName != null || _lookupError != null) {
                    setState(() {
                      _accountName = null;
                      _lookupError = null;
                    });
                  }
                },
              ),
              const SizedBox(height: 8),
              if (_lookingUp)
                const LinearProgressIndicator()
              else if (_accountName != null)
                Row(children: [
                  Icon(Icons.verified_rounded, size: 18, color: c.pos),
                  const SizedBox(width: 6),
                  Expanded(child: Text(_accountName!, style: AppText.row.copyWith(fontWeight: FontWeight.w600))),
                ]),
              const SizedBox(height: 4),
              Text('You can only withdraw to an account in your own name.', style: AppText.caption.copyWith(color: c.caption)),
            ],
            const SizedBox(height: 28),
            AppButton('Withdraw', loading: _busy, onPressed: _busy || _value <= 0 ? null : () => _send(w)),
          ]);
        },
      ),
    );
  }
}

class _BankPicker extends ConsumerStatefulWidget {
  const _BankPicker();
  @override
  ConsumerState<_BankPicker> createState() => _BankPickerState();
}

class _BankPickerState extends ConsumerState<_BankPicker> {
  String _q = '';

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final banks = ref.watch(banksProvider);
    return SizedBox(
      height: MediaQuery.of(context).size.height * 0.75,
      child: Column(children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 8),
          child: TextField(
            autofocus: true,
            decoration: const InputDecoration(hintText: 'Search banks', prefixIcon: Icon(Icons.search_rounded)),
            onChanged: (v) => setState(() => _q = v.trim().toLowerCase()),
          ),
        ),
        Expanded(
          child: banks.when(
            loading: () => const Center(child: CircularProgressIndicator()),
            error: (e, _) => StateMessage(title: "Couldn't load banks", body: '$e', onRetry: () => ref.invalidate(banksProvider)),
            data: (list) {
              final shown = _q.isEmpty ? list : list.where((b) => b.name.toLowerCase().contains(_q)).toList();
              if (shown.isEmpty) return StateMessage(icon: Icons.search_off_rounded, title: 'No bank matches "$_q"');
              return ListView.separated(
                itemCount: shown.length,
                separatorBuilder: (_, _) => Divider(height: 1, color: c.lineSoft),
                itemBuilder: (context, i) => ListTile(title: Text(shown[i].name, style: AppText.row), onTap: () => Navigator.pop(context, shown[i])),
              );
            },
          ),
        ),
      ]),
    );
  }
}
