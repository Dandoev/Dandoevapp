import 'package:dio/dio.dart';

/// Sample responses for every rider endpoint, used while USE_MOCK=true.
/// It is also the contract for the backend: same paths, same JSON shapes.
///
///   POST /api/rider/auth/start    { chassis }               → { requestId, maskedPhone }
///   POST /api/rider/auth/verify   { requestId, code }       → { token, bike }
///   GET  /api/rider/bike                                    → bike status
///   GET  /api/rider/stations                                → { stations: [...] }
///   GET  /api/rider/stations/:id                            → station + prices
///   POST /api/rider/swaps         { stationId, doorCode }   → swap
///   GET  /api/rider/swaps/:id                               → swap (status moves on as the cabinet reports)
///   GET  /api/rider/trips                                   → { trips: [...] }
///   GET  /api/rider/alerts                                  → { alerts: [...] }
///   POST /api/rider/hazards       { type, lat, lng, note }  → { id, status: "in_review" }
///   POST /api/rider/push-token     { token, platform: fcm | apns | apns-sandbox } → { ok }
///   GET|POST|DELETE /api/rider/account/deletion-request  { reason? } → { request, reviewDays, blockers }
///   GET  /api/rider/wallet                                  → { success, data: { balance, bonus, withdrawable, heldForPlan, note } }
///   GET  /api/rider/wallet/transactions                     → { success, data: { items: [{ id, kind, title, subtitle, amount, status, date }] } }
///   GET  /api/rider/wallet/funding-account                  → { success, data: { available, bankName, accountNumber, accountName } }
///   GET  /api/rider/wallet/fee?kind&amount                  → { success, data: { charge, ranges? } }
///   POST /api/rider/wallet/sync                             → { success, data: { credited } }
///   POST /api/rider/wallet/top-up  { amount }               → { success, data: { authorizationUrl, reference, fee, total } }
///   GET  /api/rider/wallet/top-up?reference=                → { success, data: { status } }
///   GET  /api/rider/wallet/withdraw                         → { success, data: { available, bonus, min, savedBank, blocked } }
///   POST /api/rider/wallet/withdraw { amount, bankCode?, accountNumber? } → { success, message }
///   GET  /api/rider/banks (?accountNumber&bankCode)         → { success, data: [banks] | { accountName } }
///   GET  /api/support-contact     (public, no sign-in)      → { success, data: { phone, whatsapp, email, hours } }
class MockBackend extends Interceptor {
  final _swapsStartedAt = <String, DateTime>{};
  DateTime? _deletionRequestedAt;
  num _walletBalance = 12500;

  Map<String, dynamic>? _deletion(DateTime now) => _deletionRequestedAt == null
      ? null
      : {'id': 'del_1', 'status': 'pending', 'rejectionReason': null, 'requestedAt': _deletionRequestedAt!.toIso8601String(), 'reviewedAt': null, 'completedAt': null};

  @override
  Future<void> onRequest(RequestOptions options, RequestInterceptorHandler handler) async {
    final o = options, h = handler;
    await Future<void>.delayed(const Duration(milliseconds: 450)); // feel like a network
    final now = DateTime.now().toUtc();
    final p = o.path;
    final body = o.data is Map ? o.data as Map : const {};

    Response<Map<String, dynamic>> ok(Map<String, dynamic> data) => Response(requestOptions: o, statusCode: 200, data: data);
    void fail(int status, String error, String code) => h.reject(DioException(
          requestOptions: o,
          response: Response(requestOptions: o, statusCode: status, data: {'error': error, 'code': code}),
          type: DioExceptionType.badResponse,
        ));

    if (p == '/api/rider/auth/start') {
      final chassis = (body['chassis'] as String? ?? '').trim().toUpperCase();
      if (chassis.length < 8) {
        return fail(404, "We couldn't find a bike with that chassis number assigned to you. Check it against your handover receipt.", 'unknown_chassis');
      }
      return h.resolve(ok({'requestId': 'req_${now.millisecondsSinceEpoch}', 'maskedPhone': '+234 ••• ••• 4821'}));
    }
    if (p == '/api/rider/auth/verify') {
      if (body['code'] == '000000') return fail(400, "That code isn't right. Check the text and try again.", 'wrong_code');
      return h.resolve(ok({'token': 'mock_token', 'bike': _bike(now)}));
    }
    if (p == '/api/rider/auth/sign-out') return h.resolve(ok({'ok': true}));
    if (p == '/api/rider/bike') return h.resolve(ok(_bike(now)));
    if (p == '/api/rider/stations') return h.resolve(ok({'stations': [_yaba(now), _surulere(now), _ebuteMetta(now)]}));
    if (p.startsWith('/api/rider/stations/')) {
      final s = {'yaba': _yaba(now), 'surulere': _surulere(now)}[p.split('/').last] ?? _yaba(now);
      return h.resolve(ok({...s, 'yourChargePercent': 17, 'yourPrice': 2000, 'prices': _prices}));
    }
    if (p == '/api/rider/swaps' && o.method == 'POST') {
      final id = 'SWP-261216-${(now.millisecondsSinceEpoch % 10000).toString().padLeft(4, '0')}';
      _swapsStartedAt[id] = now;
      return h.resolve(ok(_swap(id, now)));
    }
    if (p.startsWith('/api/rider/swaps/')) {
      final id = p.split('/').last;
      _swapsStartedAt.putIfAbsent(id, () => now);
      return h.resolve(ok(_swap(id, now)));
    }
    if (p == '/api/rider/trips') return h.resolve(ok(_trips(now)));
    if (p == '/api/rider/alerts') return h.resolve(ok(_alerts(now)));
    if (p == '/api/rider/push-token') return h.resolve(ok({'ok': true}));
    if (p == '/api/rider/account/deletion-request') {
      if (o.method == 'POST') {
        _deletionRequestedAt = now;
        return h.resolve(ok({'message': 'Your request has been submitted. Our team will review it within 7 days.', 'request': _deletion(now), 'reviewDays': 7}));
      }
      if (o.method == 'DELETE') {
        _deletionRequestedAt = null;
        return h.resolve(ok({'message': 'Your deletion request has been cancelled.'}));
      }
      return h.resolve(ok({'request': _deletion(now), 'reviewDays': 7, 'blockers': ['OPEN_LOAN']}));
    }
    // Public: set in Admin → Loan Settings → Support contact.
    if (p == '/api/support-contact') {
      return h.resolve(ok({'success': true, 'data': {'phone': '+234 800 326 3638', 'whatsapp': '', 'email': 'support@dandoev.com', 'hours': 'Every day, 7am – 9pm'}}));
    }
    if (p.startsWith('/api/rider/wallet') || p == '/api/rider/banks') {
      final q = o.queryParameters;
      Response<Map<String, dynamic>> data(Object d) => ok({'success': true, 'data': d});
      switch ((p, o.method)) {
        case ('/api/rider/wallet', _):
          return h.resolve(data({'balance': _walletBalance, 'bonus': 0, 'withdrawable': _walletBalance, 'currency': 'NGN', 'heldForPlan': false, 'note': null}));
        case ('/api/rider/wallet/transactions', _):
          return h.resolve(data({'items': [
            {'id': 't1', 'kind': 'topup', 'title': 'Wallet top‑up', 'subtitle': 'Bank transfer', 'amount': 10000, 'status': 'success', 'date': now.subtract(const Duration(hours: 5)).toIso8601String()},
            {'id': 't2', 'kind': 'repayment', 'title': 'Repayment', 'subtitle': 'Week 6 of 52', 'amount': -7500, 'status': 'success', 'date': now.subtract(const Duration(days: 2)).toIso8601String()},
            {'id': 't3', 'kind': 'withdrawal', 'title': 'Withdrawal', 'subtitle': 'To your bank', 'amount': -2000, 'status': 'pending', 'date': now.subtract(const Duration(days: 4)).toIso8601String()},
          ]}));
        case ('/api/rider/wallet/funding-account', _):
          return h.resolve(data({'available': true, 'bankName': 'Wema Bank', 'accountNumber': '7012345678', 'accountName': 'DandoEv / Chinedu Okafor'}));
        case ('/api/rider/wallet/fee', _):
          final amount = num.tryParse('${q['amount']}') ?? 0;
          final charge = switch (q['kind']) { 'card' => (amount * 0.015).ceil(), 'payout' => amount <= 5000 ? 10 : 25, _ => amount <= 5000 ? 50 : 100 };
          return h.resolve(data({'charge': charge, 'ranges': [{'from': 1, 'upTo': 5000, 'charge': 50}, {'from': 5001, 'upTo': null, 'charge': 100}]}));
        case ('/api/rider/wallet/sync', _):
          return h.resolve(data({'credited': 0}));
        case ('/api/rider/wallet/top-up', 'POST'):
          final amount = num.tryParse('${body['amount']}') ?? 0;
          final fee = (amount * 0.015).ceil();
          return h.resolve(data({'authorizationUrl': 'https://checkout.paystack.com/mock', 'reference': 'mock_ref', 'walletAmount': amount, 'fee': fee, 'total': amount + fee}));
        case ('/api/rider/wallet/top-up', _):
          return h.resolve(data({'status': 'success', 'reference': q['reference']}));
        case ('/api/rider/wallet/withdraw', 'POST'):
          final amount = num.tryParse('${body['amount']}') ?? 0;
          _walletBalance -= amount;
          return h.resolve(ok({'success': true, 'message': '₦${amount.toStringAsFixed(0)} is on its way to GTBank.'}));
        case ('/api/rider/wallet/withdraw', _):
          return h.resolve(data({'available': _walletBalance, 'bonus': 0, 'min': 100, 'fee': 25, 'kept': 0, 'note': null, 'savedBank': {'bankName': 'GTBank', 'accountLast4': '4821', 'accountName': 'CHINEDU OKAFOR'}, 'blocked': null}));
        case ('/api/rider/banks', _):
          if (q['accountNumber'] != null) return h.resolve(data({'accountName': 'CHINEDU OKAFOR', 'accountNumber': q['accountNumber']}));
          return h.resolve(data([{'name': 'Access Bank', 'code': '044'}, {'name': 'GTBank', 'code': '058'}, {'name': 'Opay', 'code': '999992'}, {'name': 'Zenith Bank', 'code': '057'}]));
      }
    }
    if (p == '/api/rider/hazards') return h.resolve(ok({'id': 'RPT-${now.millisecondsSinceEpoch % 10000}', 'status': 'in_review'}));

    fail(404, 'Not found', 'not_found');
  }

  Map<String, dynamic> _bike(DateTime now) => {
        'model': 'City 500',
        'chassis': 'DEV24A0018732',
        'riderFirstName': 'Chinedu',
        'connection': 'live', // live | stale | offline
        'lastSeenAt': now.subtract(const Duration(minutes: 2)).toIso8601String(),
        'chargePercent': 17,
        'rangeKm': 10,
        'odometerKm': 1284,
        'mode': 2,
        'modeName': 'Medium',
        'speedLimitKmh': 25,
        'locked': false,
        'charging': false,
        'position': {'lat': 6.5095, 'lng': 3.3711, 'accuracyM': 8, 'at': now.subtract(const Duration(minutes: 2)).toIso8601String()},
        'nearestStation': {'id': 'yaba', 'name': 'Yaba station', 'distanceKm': 1.2, 'ready': 7, 'openUntil': '22:00'},
      };

  static const _prices = [
    {'minPercent': 0, 'maxPercent': 19, 'price': 2000},
    {'minPercent': 20, 'maxPercent': 29, 'price': null},
    {'minPercent': 30, 'maxPercent': 49, 'price': null},
    {'minPercent': 50, 'maxPercent': 69, 'price': null},
    {'minPercent': 70, 'maxPercent': 100, 'price': null},
  ];

  Map<String, dynamic> _yaba(DateTime now) => {
        'id': 'yaba', 'name': 'Yaba station', 'address': 'Herbert Macaulay Way, beside the bus stop',
        'lat': 6.5099, 'lng': 3.3754, 'distanceKm': 1.2, 'open': true, 'hours': '06:00 – 22:00', 'openUntil': '22:00',
        'ready': 7, 'doors': 12, 'updatedAt': now.subtract(const Duration(minutes: 1)).toIso8601String(),
        'doorStates': ['ready', 'ready', 'charging', 'ready', 'empty', 'ready', 'charging', 'ready', 'out', 'ready', 'charging', 'ready'],
      };

  Map<String, dynamic> _surulere(DateTime now) => {
        'id': 'surulere', 'name': 'Surulere station', 'address': 'Adeniran Ogunsanya Street',
        'lat': 6.4969, 'lng': 3.3534, 'distanceKm': 3.4, 'open': true, 'hours': 'Open 24 hours', 'openUntil': null,
        'ready': 2, 'doors': 12, 'updatedAt': now.subtract(const Duration(minutes: 2)).toIso8601String(),
        'doorStates': ['charging', 'charging', 'ready', 'empty', 'charging', 'charging', 'out', 'charging', 'empty', 'ready', 'charging', 'charging'],
      };

  Map<String, dynamic> _ebuteMetta(DateTime now) => {
        'id': 'ebute-metta', 'name': 'Ebute Metta station', 'address': 'Murtala Muhammed Way',
        'lat': 6.4813, 'lng': 3.3792, 'distanceKm': 4.1, 'open': false, 'hours': '07:00 – 21:00', 'openUntil': null,
        'ready': 9, 'doors': 12, 'updatedAt': now.subtract(const Duration(minutes: 4)).toIso8601String(),
        'doorStates': List.filled(12, 'ready'),
      };

  /// Moves through the cabinet steps on a timer, standing in for real cabinet events.
  Map<String, dynamic> _swap(String id, DateTime now) {
    final s = now.difference(_swapsStartedAt[id] ?? now).inSeconds;
    final status = s < 2
        ? 'checking_door'
        : s < 10
            ? 'return_door_open'
            : s < 13
                ? 'checking_battery'
                : s < 21
                    ? 'collect_door_open'
                    : 'complete';
    return {
      'id': id,
      'stationName': 'Yaba station',
      'status': status, // checking_door | return_door_open | checking_battery | collect_door_open | complete | failed
      'returnDoor': 5,
      'collectDoor': 9,
      'doors': 12,
      if (status == 'complete')
        'receipt': {
          'number': id,
          'returnedChargePercent': 17,
          'newChargePercent': 98,
          'charged': 2000,
          'completedAt': now.toIso8601String(),
        },
    };
  }

  Map<String, dynamic> _trips(DateTime now) => {
        'weekKm': 142, 'weekMinutes': 470, 'weekSwaps': 6,
        'trips': [
          {'from': 'Ojuelegba', 'to': 'Yaba station', 'startedAt': now.subtract(const Duration(minutes: 50)).toIso8601String(), 'minutes': 33, 'km': 9.4},
          {'from': 'Yaba', 'to': 'Surulere', 'startedAt': now.subtract(const Duration(hours: 15)).toIso8601String(), 'minutes': 41, 'km': 12.1},
          {'from': 'Sabo', 'to': 'Ebute Metta', 'startedAt': now.subtract(const Duration(hours: 21)).toIso8601String(), 'minutes': 24, 'km': 6.8},
          {'from': 'Ojuelegba', 'to': 'Ikeja', 'startedAt': now.subtract(const Duration(days: 2)).toIso8601String(), 'minutes': 52, 'km': 15.3},
        ],
      };

  Map<String, dynamic> _alerts(DateTime now) => {
        'alerts': [
          {'id': 'a1', 'kind': 'road', 'title': 'Flooding on your usual route', 'body': 'Ikorodu Road near Jibowu. Use Herbert Macaulay Way for now.', 'at': now.subtract(const Duration(minutes: 25)).toIso8601String(), 'unread': true},
          {'id': 'a2', 'kind': 'security', 'title': 'Your bike moved while parked', 'body': "If you didn't move it, call DandoEv straight away.", 'at': now.subtract(const Duration(hours: 6)).toIso8601String(), 'unread': true, 'action': 'call_support'},
          {'id': 'a3', 'kind': 'battery', 'title': 'Charge at 18%', 'body': 'Yaba station is 1.2 km away with 7 batteries ready.', 'at': now.subtract(const Duration(hours: 13)).toIso8601String(), 'unread': false, 'action': 'open_station:yaba'},
          {'id': 'a4', 'kind': 'swap', 'title': 'Swap complete', 'body': 'New battery at 98%. Receipt SWP-261215-0117.', 'at': now.subtract(const Duration(hours: 13)).toIso8601String(), 'unread': false},
          {'id': 'a5', 'kind': 'service', 'title': 'Service due next week', 'body': "We'll text you to book a time at the depot.", 'at': now.subtract(const Duration(days: 2)).toIso8601String(), 'unread': false},
        ],
      };
}
