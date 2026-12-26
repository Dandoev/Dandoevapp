import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

/// The rider's DandoEv wallet: the same wallet as the DandoEv app, with the same
/// charges and rules (the backend runs the DandoEv app's own handlers).
num _n(Object? v) => v is num ? v : num.tryParse('$v') ?? 0;
Map<String, dynamic> _data(Map<String, dynamic> j) => (j['data'] as Map?)?.cast<String, dynamic>() ?? j;

class WalletSummary {
  WalletSummary({required this.balance, required this.bonus, required this.withdrawable, required this.heldForPlan, this.note});

  factory WalletSummary.fromJson(Map<String, dynamic> j) => WalletSummary(
        balance: _n(j['balance']),
        bonus: _n(j['bonus']),
        withdrawable: _n(j['withdrawable']),
        heldForPlan: j['heldForPlan'] == true,
        note: j['note'] as String?,
      );

  final num balance;
  /// Bonus from DandoEv: pays instalments, can't be withdrawn.
  final num bonus;
  final num withdrawable;
  /// While a bike plan is open, wallet money pays its instalments.
  final bool heldForPlan;
  final String? note;
}

/// Savings inside the bike payments, kept until the plan ends.
class PlanSavings {
  PlanSavings.fromJson(Map<String, dynamic> j)
      : saved = _n(j['saved']),
        perDay = _n(j['perDay']),
        collected = _n(j['collected']).toInt(),
        missed = _n(j['missed']).toInt(),
        days = _n(j['days']).toInt(),
        lockedUntil = j['lockedUntil'] == null ? null : DateTime.parse(j['lockedUntil'] as String);
  final num saved, perDay;
  final int collected, missed, days;
  final DateTime? lockedUntil;
}

/// A savings plan the rider started in the DandoEv app.
class OwnSavings {
  OwnSavings.fromJson(Map<String, dynamic> j)
      : saved = _n(j['saved']),
        amount = _n(j['amount']),
        intervalDays = _n(j['intervalDays']).toInt(),
        fromBank = j['source'] == 'bank',
        releaseDate = DateTime.parse(j['releaseDate'] as String);
  final num saved, amount;
  final int intervalDays;
  /// The wallet pays first; the bank only what is missing.
  final bool fromBank;
  final DateTime releaseDate;
}

class SavingsSummary {
  SavingsSummary.fromJson(Map<String, dynamic> j)
      : total = _n(j['total']),
        plan = j['plan'] == null ? null : PlanSavings.fromJson((j['plan'] as Map).cast<String, dynamic>()),
        own = ((j['own'] as List?) ?? const []).map((e) => OwnSavings.fromJson((e as Map).cast<String, dynamic>())).toList();
  final num total;
  final PlanSavings? plan;
  final List<OwnSavings> own;
}

class WalletTx {
  WalletTx({required this.id, required this.kind, required this.title, this.subtitle, required this.amount, required this.status, required this.date});

  factory WalletTx.fromJson(Map<String, dynamic> j) => WalletTx(
        id: j['id'] as String,
        kind: j['kind'] as String? ?? 'other',
        title: j['title'] as String? ?? '',
        subtitle: j['subtitle'] as String?,
        amount: _n(j['amount']),
        status: j['status'] as String? ?? 'success',
        date: DateTime.parse(j['date'] as String),
      );

  final String id;
  /// repayment | savings | topup | late_fee | withdrawal | order | refund | other
  final String kind;
  final String title;
  final String? subtitle;
  /// Positive = money in, negative = money out.
  final num amount;
  final String status; // success | pending | failed
  final DateTime date;
}

class FundingAccount {
  FundingAccount({required this.bankName, required this.accountNumber, required this.accountName});
  final String bankName, accountNumber, accountName;
}

class TransferCharge {
  TransferCharge({required this.from, this.upTo, required this.charge});
  final num from;
  final num? upTo;
  final num charge;
}

class CardCheckout {
  CardCheckout({required this.url, required this.reference, required this.total, required this.fee});
  final Uri url;
  final String reference;
  final num total, fee;
}

class SavedBank {
  SavedBank({required this.bankName, required this.accountLast4, this.accountName});
  final String bankName, accountLast4;
  final String? accountName;
}

class WithdrawInfo {
  WithdrawInfo({required this.available, required this.bonus, required this.min, this.kept = 0, this.note, this.savedBank, this.blocked});

  factory WithdrawInfo.fromJson(Map<String, dynamic> j) {
    final s = j['savedBank'] as Map?;
    return WithdrawInfo(
      available: _n(j['available']),
      bonus: _n(j['bonus']),
      min: _n(j['min']),
      kept: _n(j['kept']),
      note: j['note'] as String?,
      savedBank: s == null ? null : SavedBank(bankName: '${s['bankName']}', accountLast4: '${s['accountLast4']}', accountName: s['accountName'] as String?),
      blocked: j['blocked'] as String?,
    );
  }

  final num available, bonus, min;
  /// Kept in the wallet for the bike plan (due now + the next payments); [note] says so.
  final num kept;
  final String? note;
  final SavedBank? savedBank;
  /// Why withdrawals are closed right now (a plan in progress), or null.
  final String? blocked;
}

class Bank {
  Bank(this.name, this.code);
  final String name, code;
}

class WalletApi {
  WalletApi(this._api);
  final ApiClient _api;
  static const _p = '/api/rider/wallet';

  Future<WalletSummary> summary() async => WalletSummary.fromJson(_data(await _api.get(_p)));

  Future<SavingsSummary> savings() async => SavingsSummary.fromJson(_data(await _api.get('$_p/savings')));

  Future<List<WalletTx>> transactions() async {
    final items = (_data(await _api.get('$_p/transactions'))['items'] as List?) ?? const [];
    return items.map((e) => WalletTx.fromJson((e as Map).cast<String, dynamic>())).toList();
  }

  /// Credits any payment Paystack has that we missed (e.g. a bank transfer). Never throws.
  Future<int> sync() async {
    try {
      return _n(_data(await _api.post('$_p/sync', const {}))['credited']).toInt();
    } catch (_) {
      return 0;
    }
  }

  /// The rider's own account number for bank-transfer top-ups, or null if that isn't available.
  Future<FundingAccount?> fundingAccount() async {
    try {
      final d = _data(await _api.get('$_p/funding-account'));
      if (d['available'] == false || d['accountNumber'] == null) return null;
      return FundingAccount(bankName: '${d['bankName']}', accountNumber: '${d['accountNumber']}', accountName: '${d['accountName']}');
    } on ApiException catch (e) {
      if (e.status == 503 || e.status == 409) return null;
      rethrow;
    }
  }

  /// Charge for [kind] (card | transfer_in | payout) on [amount].
  Future<num> fee(String kind, num amount) async => _n(_data(await _api.get('$_p/fee', query: {'kind': kind, 'amount': amount}))['charge']);

  /// The bank-transfer charge for each range of amounts.
  Future<List<TransferCharge>> transferCharges() async {
    final ranges = (_data(await _api.get('$_p/fee', query: {'kind': 'transfer_in', 'amount': 1000}))['ranges'] as List?) ?? const [];
    return ranges.map((r) {
      final m = (r as Map).cast<String, dynamic>();
      return TransferCharge(from: _n(m['from']), upTo: m['upTo'] == null ? null : _n(m['upTo']), charge: _n(m['charge']));
    }).toList();
  }

  Future<CardCheckout> startCardTopUp(num amount) async {
    final d = _data(await _api.post('$_p/top-up', {'amount': amount}));
    return CardCheckout(url: Uri.parse('${d['authorizationUrl']}'), reference: '${d['reference']}', total: _n(d['total'] ?? amount), fee: _n(d['fee']));
  }

  /// Paystack's status for a card top-up: success | abandoned | failed | pending …
  Future<String> checkTopUp(String reference) async => '${_data(await _api.get('$_p/top-up', query: {'reference': reference}))['status']}';

  Future<WithdrawInfo> withdrawInfo() async => WithdrawInfo.fromJson(_data(await _api.get('$_p/withdraw')));

  /// Sends the money; returns the message to show. Leave [bankCode]/[accountNumber] out for the saved account.
  Future<String> withdraw(num amount, {String? bankCode, String? accountNumber}) async {
    final res = await _api.post('$_p/withdraw', {
      'amount': amount,
      'bankCode': ?bankCode,
      'accountNumber': ?accountNumber,
    });
    return res['message'] as String? ?? 'Your withdrawal is on its way.';
  }

  Future<List<Bank>> banks() async {
    final list = (await _api.get('/api/rider/banks'))['data'] as List? ?? const [];
    return list.map((b) => Bank('${(b as Map)['name']}', '${b['code']}')).toList();
  }

  /// The name on a bank account, from the bank itself.
  Future<String> accountName(String bankCode, String accountNumber) async =>
      '${_data(await _api.get('/api/rider/banks', query: {'accountNumber': accountNumber, 'bankCode': bankCode}))['accountName']}';
}

final walletApiProvider = Provider<WalletApi>((ref) => WalletApi(ref.watch(apiClientProvider)));

final walletSummaryProvider = FutureProvider.autoDispose<WalletSummary>((ref) => ref.watch(walletApiProvider).summary());

final savingsProvider = FutureProvider.autoDispose<SavingsSummary>((ref) => ref.watch(walletApiProvider).savings());

final walletTransactionsProvider = FutureProvider.autoDispose<List<WalletTx>>((ref) => ref.watch(walletApiProvider).transactions());

final fundingAccountProvider = FutureProvider.autoDispose<FundingAccount?>((ref) => ref.watch(walletApiProvider).fundingAccount());

final transferChargesProvider = FutureProvider.autoDispose<List<TransferCharge>>((ref) => ref.watch(walletApiProvider).transferCharges());

final withdrawInfoProvider = FutureProvider.autoDispose<WithdrawInfo>((ref) => ref.watch(walletApiProvider).withdrawInfo());

final banksProvider = FutureProvider<List<Bank>>((ref) => ref.watch(walletApiProvider).banks());

/// After money moves: refresh everything that shows it.
void refreshWallet(WidgetRef ref) {
  ref.invalidate(walletSummaryProvider);
  ref.invalidate(walletTransactionsProvider);
  ref.invalidate(savingsProvider);
  ref.invalidate(withdrawInfoProvider);
}
