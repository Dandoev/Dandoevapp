import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

class PlanPayment {
  PlanPayment.fromJson(Map<String, dynamic> j)
      : number = j['number'] as int,
        date = DateTime.parse(j['date'] as String),
        amount = j['amount'] as num,
        lateFee = (j['lateFee'] as num?) ?? 0,
        status = j['status'] as String,
        paidOn = j['paidOn'] == null ? null : DateTime.parse(j['paidOn'] as String);
  final int number;
  final DateTime date;
  final num amount, lateFee;
  final String status; // paid | paid_late | part_paid | missed | due | upcoming
  final DateTime? paidOn;

  bool get paid => status == 'paid' || status == 'paid_late';
}

class BikePlan {
  BikePlan.fromJson(Map<String, dynamic> j)
      : status = j['status'] as String,
        started = j['started'] == true,
        walletBalance = j['walletBalance'] as num,
        paid = j['paid'] as num,
        left = j['left'] as num,
        total = j['total'] as num,
        payNow = j['payNow'] as num,
        lateFees = (j['lateFees'] as num?) ?? 0,
        paymentsTotal = (j['payments'] as Map)['total'] as int,
        paymentsPaid = (j['payments'] as Map)['paid'] as int,
        missed = (j['payments'] as Map)['missed'] as int,
        nextId = (j['next'] as Map?)?['id'] as String?,
        nextStatus = (j['next'] as Map?)?['status'] as String?,
        nextDue = j['next'] == null ? null : DateTime.parse((j['next'] as Map)['dueOn'] as String),
        endsOn = j['endsOn'] == null ? null : DateTime.parse(j['endsOn'] as String),
        schedule = ((j['schedule'] as List?) ?? const []).map((p) => PlanPayment.fromJson(p as Map<String, dynamic>)).toList();
  final String status; // approved | active | defaulted | completed
  final bool started;
  final num walletBalance, paid, left, total, payNow, lateFees;
  final int paymentsTotal, paymentsPaid, missed;
  final String? nextId, nextStatus;
  final DateTime? nextDue, endsOn;
  final List<PlanPayment> schedule;

  bool get completed => status == 'completed';
  bool get late => missed > 0;
  bool get dueToday => !late && nextStatus == 'due';
  bool get canPay => started && nextId != null && payNow > 0;
  /// What the wallet is short of for [payNow]; 0 when it's enough.
  num get short => payNow > walletBalance ? payNow - walletBalance : 0;
}

/// Null when the rider has no plan: they bought the bike outright.
final planProvider = FutureProvider.autoDispose<BikePlan?>((ref) async {
  final j = await ref.watch(apiClientProvider).get('/api/rider/plan');
  return j['plan'] == null ? null : BikePlan.fromJson(j['plan'] as Map<String, dynamic>);
});
