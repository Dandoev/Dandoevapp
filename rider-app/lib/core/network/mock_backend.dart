import 'package:dio/dio.dart';

/// Sample responses for every rider endpoint, used while USE_MOCK=true.
/// It is also the contract for the backend: same paths, same JSON shapes.
///
///   POST /api/rider/auth/start    { chassis } | { phone }   → { requestId, maskedPhone }
///   POST /api/rider/auth/verify   { requestId, code }       → { token, bike }
///   GET  /api/rider/bike                                    → bike status
///   GET  /api/rider/stations                                → { stations: [...], yourChargePercent, yourPrice, prices }
///   GET  /api/rider/stations/:id                            → station + prices
///   GET  /api/rider/stations/by-code?code=                  → the station with this code on its cabinet
///   POST /api/rider/swaps         { stationId?, doorCode? } → swap (doorCode: the code scanned on the cabinet)
///   GET  /api/rider/swaps/active                            → { swap } (under way, or null)
///   GET  /api/rider/swaps/:id                               → swap (status moves on as the cabinet reports)
///   GET  /api/rider/swaps                                   → { swaps: [...] }
///   GET  /api/rider/trips?before=                           → { days, trips: [...], more }
///   GET  /api/rider/trips/history?month=2026-12             → a month: totals, battery used, places, trips
///   GET  /api/rider/trips/:id                               → one ride with its route
///   GET  /api/rider/trips/:id/map?dark=1                    → a small picture of the route (PNG); none in the sample data
///   GET  /api/rider/plan                                    → { plan: { payNow, next, paid, left, payments, schedule, … } | null }
///   POST /api/rider/plan/pay      { paymentId, amount }     → { paid, plan } (from the wallet)
///   GET  /api/rider/emergency                               → { contact, tellOnFall, open }
///   POST /api/rider/emergency     { lat?, lng? } · /safe · /contact { name, phone, tellOnFall } → the same
///   DELETE /api/rider/emergency/contact                     → the same
///   POST /api/rider/alerts/read                             → { ok }
///   GET  /api/rider/live                                    → speed, mode and the ride under way
///   POST /api/rider/commands      { kind, value? }          → command (kind: lock | unlock | locate | alarm | mode)
///   GET  /api/rider/commands/:id                            → command (state: pending | done | failed, message)
///   GET  /api/rider/security                                → lock, alarm, auto-lock, cards, alarm history
///   POST /api/rider/security/auto-lock { minutes } · /stolen { note } · /alarms/:id/dismiss → security
///   GET  /api/rider/service                                 → due, condition, booking, history
///   POST /api/rider/service/book  { type, preferredOn, note } · /check { items } → service
///   DELETE /api/rider/service/book                          → service
///   GET  /api/rider/faults                                  → { faults: [{ id, title, status, reply, at, updatedAt }] }
///   POST /api/rider/faults { area, part, note, canRide } (Idempotency-Key) → fault · /faults/:id/files (multipart "file") → fault
///   GET  /api/rider/service-centres                         → { centres: [{ id, name, address, phone, lat, lng, open, hours, distanceKm }] }
///   GET  /api/rider/alerts                                  → { alerts: [...] }
///   GET  /api/rider/hazards       → { hazards: [{ id, type, title, note, lat, lng, radiusM, at }] } (approved, still live)
///   POST /api/rider/hazards       { type, lat, lng, note }  → { id, status: "in_review" }
///   POST /api/rider/push-token     { token, platform: fcm | apns | apns-sandbox } → { ok }
///   GET|POST|DELETE /api/rider/account/deletion-request  { reason? } → { request, reviewDays, blockers }
///   GET  /api/rider/wallet                                  → { success, data: { balance, bonus, withdrawable, heldForPlan, note } }
///   GET  /api/rider/wallet/savings                          → { success, data: { total, plan: { saved, perDay, collected, missed, days, lockedUntil } | null, own: [{ id, saved, amount, intervalDays, source, missed, releaseDate }] } }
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
  String? _activeSwap;

  /// Moves the sample swap on by this much, to show a later step (tests and screenshots).
  static Duration debugSwapAge = Duration.zero;
  DateTime? _deletionRequestedAt;
  num _walletBalance = 12500;
  bool _locked = false, _alarmOn = true, _alarmMine = false;
  int _autoLock = 10, _mode = 2;
  DateTime? _stolenAt;
  final _commands = <String, Map<String, dynamic>>{};
  int _paidCount = 14;
  bool _alertsRead = false;
  Map<String, dynamic>? _contact = {'name': 'Bola', 'phone': '+2348030000002'};
  Map<String, dynamic>? _emergency;
  bool _tellOnFall = true;
  Map<String, dynamic>? _booking;
  final _faults = <String, Map<String, dynamic>>{}; // by idempotency key

  /// Test-only: the rider has missed too many plan payments.
  static bool debugLockedOut = false;
  static const _lockedOut = 'You have missed 4 payments on your bike plan, so the Riders app is locked. Open the main DandoEv app to pay what you owe.';

  /// Test-only: how many of the next fault files fail to send.
  static int debugFaultFileFails = 0;
  Map<String, dynamic>? _check;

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
      if (body['phone'] is String) {
        final d = (body['phone'] as String).replaceAll(RegExp(r'\D'), '');
        return h.resolve(ok({'requestId': 'req_${now.millisecondsSinceEpoch}', 'maskedPhone': '+234 ••• ••• ${d.substring(d.length - 4)}'}));
      }
      final chassis = (body['chassis'] as String? ?? '').trim().toUpperCase();
      if (chassis.length < 8) {
        return fail(404, "We couldn't find a bike with that chassis number assigned to you. Check it against your handover receipt.", 'unknown_chassis');
      }
      return h.resolve(ok({'requestId': 'req_${now.millisecondsSinceEpoch}', 'maskedPhone': '+234 ••• ••• 4821'}));
    }
    if (p == '/api/rider/auth/verify') {
      if (body['code'] == '000000') return fail(400, "That code isn't right. Check the text and try again.", 'wrong_code');
      return h.resolve(ok({'token': 'mock_token', 'bike': _bike(now), 'lockedOut': debugLockedOut ? _lockedOut : null}));
    }
    if (p == '/api/rider/auth/sign-out') return h.resolve(ok({'ok': true}));
    // Everything but sign-in, emergency and the push token is closed until they pay.
    if (debugLockedOut && p.startsWith('/api/rider/') && !p.startsWith('/api/rider/emergency') && p != '/api/rider/push-token') return fail(403, _lockedOut, 'payments_locked');
    if (p == '/api/rider/bike') return h.resolve(ok(_bike(now)));
    if (p == '/api/rider/stations') return h.resolve(ok({'stations': [_yaba(now), _surulere(now), _ebuteMetta(now)], 'yourChargePercent': 17, 'yourPrice': 2000, 'prices': _prices}));
    if (p == '/api/rider/stations/by-code') {
      if (!'${o.queryParameters['code']}'.toUpperCase().contains('YK')) return fail(404, "That isn't a DandoEv cabinet code. Scan the code on the cabinet.", 'bad_code');
      return h.resolve(ok({..._yaba(now), 'yourChargePercent': 17, 'yourPrice': 2000, 'prices': _prices}));
    }
    if (p.startsWith('/api/rider/stations/')) {
      final s = {'yaba': _yaba(now), 'surulere': _surulere(now)}[p.split('/').last] ?? _yaba(now);
      return h.resolve(ok({...s, 'yourChargePercent': 17, 'yourPrice': 2000, 'prices': _prices}));
    }
    if (p == '/api/rider/swaps' && o.method == 'POST') {
      final id = 'SWP-261216-${(now.millisecondsSinceEpoch % 10000).toString().padLeft(4, '0')}';
      _swapsStartedAt[id] = now;
      _activeSwap = id;
      return h.resolve(ok(_swap(id, now)));
    }
    if (p == '/api/rider/swaps') {
      return h.resolve(ok({'swaps': [
        for (final (i, (st, back, price)) in [('Yaba station', 14, 2000), ('Surulere station', 18, 2000), ('Yaba station', 34, 0)].indexed)
          {'id': 's$i', 'number': 'SWP-2612${20 - i * 2}-004$i', 'stationName': st, 'at': now.subtract(Duration(days: 1 + i * 2)).toIso8601String(), 'returnedChargePercent': back, 'newChargePercent': 98, 'charged': price, 'owed': 0},
      ]}));
    }
    if (p == '/api/rider/swaps/active') {
      final s = _activeSwap == null ? null : _swap(_activeSwap!, now);
      return h.resolve(ok({'swap': s == null || s['status'] == 'complete' ? null : s}));
    }
    if (p.startsWith('/api/rider/swaps/')) {
      final id = p.split('/').last;
      _swapsStartedAt.putIfAbsent(id, () => now);
      return h.resolve(ok(_swap(id, now)));
    }
    if (p == '/api/rider/trips') return h.resolve(ok(_trips(now)));
    if (p == '/api/rider/trips/history') return h.resolve(ok(_history(now, o.queryParameters['month'] as String?)));
    if (p.startsWith('/api/rider/trips/') && p.endsWith('/map')) return h.resolve(Response<List<int>>(requestOptions: o, statusCode: 200, data: const []));
    if (p.startsWith('/api/rider/trips/')) return h.resolve(ok(_trip(now)));
    if (p == '/api/rider/plan') return h.resolve(ok({'plan': _plan(now)}));
    if (p == '/api/rider/plan/pay') {
      final due = _plan(now)['payNow'] as num;
      _walletBalance -= due;
      _paidCount++;
      return h.resolve(ok({'paid': due, 'plan': _plan(now)}));
    }
    if (p.startsWith('/api/rider/emergency')) {
      if (p.endsWith('/contact')) {
        _contact = o.method == 'DELETE' ? null : {'name': body['name'], 'phone': body['phone']};
        _tellOnFall = body['tellOnFall'] != false;
      } else if (p.endsWith('/safe')) {
        _emergency = null;
      } else if (o.method == 'POST') {
        _emergency = {'id': 'e1', 'source': 'sos', 'status': 'active', 'at': now.toIso8601String(), 'contactTold': _contact != null, 'teamTold': true};
      }
      return h.resolve(ok({'contact': _contact, 'tellOnFall': _tellOnFall, 'open': _emergency}));
    }
    if (p == '/api/rider/alerts/read') {
      _alertsRead = true;
      return h.resolve(ok({'ok': true}));
    }
    if (p == '/api/rider/live') return h.resolve(ok(_live(now)));
    if (p == '/api/rider/commands') {
      final id = 'cmd_${_commands.length}';
      final c = {'id': id, 'kind': body['kind'], 'value': body['value'], 'state': 'pending', 'message': body['kind'] == 'lock' ? 'Checking the bike is standing still' : null};
      _commands[id] = c;
      return h.resolve(ok(c));
    }
    if (p.startsWith('/api/rider/commands/')) {
      final c = _commands[p.split('/').last]!;
      switch (c['kind']) { // the "bike" confirms by the first time the app asks
        case 'lock':
          _locked = true;
        case 'unlock':
          _locked = false;
        case 'alarm':
          _alarmOn = c['value'] == 1;
        case 'mode':
          _mode = c['value'] as int;
      }
      return h.resolve(ok({...c, 'state': 'done', 'message': null}));
    }
    if (p.startsWith('/api/rider/security')) {
      if (p.endsWith('/auto-lock')) _autoLock = body['minutes'] as int;
      if (p.endsWith('/stolen')) _stolenAt = now;
      if (p.endsWith('/dismiss')) _alarmMine = true;
      return h.resolve(ok(_security(now)));
    }
    if (p == '/api/rider/service-centres') {
      return h.resolve(ok({'centres': [
        {'id': 'c1', 'name': 'DandoEv Service, Yaba', 'address': '14 Commercial Avenue, Sabo, Yaba', 'phone': '+2348030000010', 'lat': 6.5082, 'lng': 3.3770, 'open': true, 'hours': 'Mon–Sat, 08:00 – 18:00', 'distanceKm': 0.9},
        {'id': 'c2', 'name': 'DandoEv Service, Ikeja', 'address': '3 Allen Avenue, Ikeja', 'phone': null, 'lat': 6.6018, 'lng': 3.3515, 'open': false, 'hours': 'Mon–Fri, 09:00 – 17:00', 'distanceKm': 10.4},
      ]}));
    }
    if (p == '/api/rider/faults' && o.method == 'POST') {
      final title = {'brakes': 'Brakes', 'chain': 'Chain', 'motor': 'Motor'}[body['part']] ?? 'Fault';
      return h.resolve(ok(_faults.putIfAbsent(o.headers['Idempotency-Key'] as String, () => {'id': 'f${_faults.length}', 'title': title, 'status': 'sent', 'reply': null, 'at': now.toIso8601String(), 'updatedAt': now.toIso8601String()})));
    }
    if (p == '/api/rider/faults') return h.resolve(ok({'faults': _faults.values.toList().reversed.toList()}));
    if (p.startsWith('/api/rider/faults/')) {
      if (debugFaultFileFails > 0) {
        debugFaultFileFails--;
        return fail(500, 'We couldn’t save that file. Please try again.', 'error');
      }
      return h.resolve(ok(_faults.values.firstWhere((f) => p.contains('/${f['id']}/'))));
    }
    if (p.startsWith('/api/rider/service')) {
      if (p.endsWith('/check')) _check = {'at': now.toIso8601String(), 'items': body['items'], 'note': null};
      if (p.endsWith('/book')) _booking = o.method == 'DELETE' ? null : {'id': 'b1', 'status': 'requested', 'type': body['type'], 'preferredOn': '${body['preferredOn']}T08:00:00.000Z'};
      return h.resolve(ok(_service(now)));
    }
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
        case ('/api/rider/wallet/savings', _):
          return h.resolve(data({
            'total': 6000,
            'plan': {'saved': 6000, 'perDay': 1000, 'collected': 6, 'missed': 7, 'days': 360, 'lockedUntil': now.add(const Duration(days: 340)).toIso8601String()},
            'own': [],
          }));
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
    if (p == '/api/rider/hazards' && o.method == 'GET') {
      return h.resolve(ok({'hazards': [
        {'id': 'h1', 'type': 'flooding', 'title': 'Flooding', 'note': 'Water up to the kerb on both lanes', 'lat': 6.5128, 'lng': 3.3682, 'radiusM': 300, 'at': now.subtract(const Duration(minutes: 24)).toIso8601String()},
      ]}));
    }
    if (p == '/api/rider/hazards') return h.resolve(ok({'id': 'RPT-${now.millisecondsSinceEpoch % 10000}', 'status': 'in_review'}));

    fail(404, 'Not found', 'not_found');
  }

  Map<String, dynamic> _bike(DateTime now) => {
        'model': 'G90 Lite',
        'chassis': 'DEV24A0018732',
        'riderFirstName': 'Chinedu',
        'riderPhotoUrl': null, // a private link, good for an hour
        'connection': 'live', // live | stale | offline
        'lastSeenAt': now.subtract(const Duration(minutes: 2)).toIso8601String(),
        'chargePercent': 17,
        'rangeKm': 10,
        'odometerKm': 1284,
        'todayKm': 24.9, // the ride in progress included
        'mode': _mode,
        'modeName': _modes[_mode - 1]['name'],
        'speedLimitKmh': _modes[_mode - 1]['limitKmh'],
        'locked': _locked,
        'lockedBy': _locked ? 'rider' : null, // staff | rider | auto | card
        'lockBlock': _block, // { code, message } when the lock can't be used now
        'stolen': _stolenAt != null,
        'emergency': _emergency,
        'unreadAlerts': _alertsRead ? 0 : 2,
        'alarmOn': _alarmOn,
        'charging': false,
        'speedKmh': 0, // null when the last reading is over a minute old
        'batteryVolts': 47.8,
        // Read by a swap cabinet; null until this battery has been in one. Battery health is admin only.
        'batteryCycles': 148,
        'photoUrl': null, // "https://…" or "/…" on the API server
        'lastTrip': {'id': 't1', 'from': 'Ojuelegba', 'to': 'Yaba station', 'startedAt': now.subtract(const Duration(minutes: 50)).toIso8601String(), 'minutes': 33, 'km': 9.4},
        'specs': {'colour': 'Black', 'motorNumber': 'MTR-500-88214', 'motorW': 500, 'batteryVolts': 48, 'batteryAh': 15, 'batteryWh': 720, 'weightKg': 55, 'chargingHours': 5,
          'tyres': '29 inch all-terrain', 'brakes': 'Front and rear disc', 'dashboard': 'Basic', 'maxLoadKg': 150, 'pedalRangeKm': 90, 'extras': ['Anti-theft motion alerts', 'USB charging port'],
          'topSpeedKmh': 45, 'fullRangeKm': 60, 'warranty': '12 months'},
        'position': {'lat': 6.5095, 'lng': 3.3711, 'accuracyM': 8, 'at': now.subtract(const Duration(minutes: 2)).toIso8601String()},
        'nearestStation': {'id': 'yaba', 'name': 'Yaba station', 'distanceKm': 1.2, 'ready': 7, 'openUntil': '22:00'},
      };

  static const _modes = [
    {'id': 1, 'name': 'Low', 'limitKmh': 15},
    {'id': 2, 'name': 'Medium', 'limitKmh': 20},
    {'id': 3, 'name': 'High', 'limitKmh': 25},
  ];

  Map<String, dynamic>? get _block => _stolenAt != null && _locked ? {'code': 'lost', 'message': 'This bike is reported stolen. Call DandoEv to have it unlocked.'} : null;

  Map<String, dynamic> _security(DateTime now) => {
        'hasDevice': true, 'connection': 'live', 'lastSeenAt': now.toIso8601String(),
        'locked': _locked, 'lockedBy': _locked ? 'rider' : null, 'lockBlock': _block, 'pending': null,
        'alarmOn': _alarmOn, 'autoLockMin': _autoLock, 'autoLockChoices': [0, 5, 10, 15, 30], 'stolenAt': _stolenAt?.toIso8601String(),
        'cardTap': false,
        'cards': [{'id': 'n1', 'label': 'Blue card', 'ending': '3C4D', 'lastUsedAt': now.subtract(const Duration(days: 1)).toIso8601String()}],
        'alarms': [
          {'id': 'al1', 'title': 'Moved while locked', 'at': now.subtract(const Duration(hours: 6)).toIso8601String(), 'falseAlarm': _alarmMine, 'canDismiss': !_alarmMine},
          {'id': 'al2', 'title': 'Lifted up', 'at': now.subtract(const Duration(days: 3)).toIso8601String(), 'falseAlarm': true, 'canDismiss': false},
        ],
      };

  Map<String, dynamic> _plan(DateTime now) {
    const each = 14500, count = 52;
    String day(int n) => now.add(Duration(days: (n - 14) * 7 + 3)).toIso8601String().substring(0, 10);
    return {
      'id': 'loan1', 'bike': 'DandoEv G90 Lite', 'status': 'active', 'started': true, 'everyDays': 7, 'completedAt': null, 'walletBalance': _walletBalance,
      'paid': each * _paidCount, 'left': each * (count - _paidCount), 'total': each * count, 'lateFees': 0, 'payNow': each,
      'payments': {'total': count, 'paid': _paidCount, 'missed': 0},
      'next': {'id': 'p${_paidCount + 1}', 'number': _paidCount + 1, 'amount': each, 'dueOn': day(_paidCount), 'status': 'upcoming'},
      'endsOn': day(count - 1),
      'schedule': [
        for (var i = 0; i < count; i++) {'number': i + 1, 'date': day(i), 'amount': each, 'lateFee': 0, 'status': i < _paidCount ? (i == 6 ? 'paid_late' : 'paid') : 'upcoming', 'paidOn': i < _paidCount ? day(i) : null},
      ],
    };
  }

  Map<String, dynamic> _live(DateTime now) => {
        'connection': 'live', 'lastSeenAt': now.toIso8601String(), 'speedKmh': 0, 'chargePercent': 17, 'rangeKm': 10, 'locked': _locked, 'mode': _mode, 'modes': _modes,
        'trip': _locked ? null : {'startedAt': now.subtract(const Duration(minutes: 18)).toIso8601String(), 'minutes': 18, 'km': 5.2, 'maxKmh': 24},
      };

  Map<String, dynamic> _service(DateTime now) => {
        'odometerKm': 1284, 'everyKm': 1000, 'everyDays': 90, 'place': 'DandoEv depot, Yaba',
        'due': {'status': 'ok', 'nextKm': 1920, 'kmLeft': 636, 'nextOn': now.add(const Duration(days: 52)).toIso8601String()},
        'lastServiceAt': now.subtract(const Duration(days: 38)).toIso8601String(),
        'fault': null, // { code, at } when the motor controller reports one
        'motorReporting': true,
        'check': _check ?? {'at': now.subtract(const Duration(days: 4)).toIso8601String(), 'items': {'tyres': 'ok', 'brakes': 'ok', 'lights': 'ok', 'chain': 'problem'}, 'note': null},
        'booking': _booking,
        'history': [
          {'id': 'h1', 'status': 'done', 'type': 'routine', 'workDone': 'Brakes adjusted, chain cleaned and oiled', 'cost': 4500, 'odometerKm': 920, 'completedAt': now.subtract(const Duration(days: 38)).toIso8601String()},
          {'id': 'h2', 'status': 'done', 'type': 'tyres', 'workDone': 'Rear tube replaced', 'cost': 3000, 'odometerKm': 610, 'completedAt': now.subtract(const Duration(days: 71)).toIso8601String()},
        ],
      };

  Map<String, dynamic> _trip(DateTime now) {
    final start = now.subtract(const Duration(minutes: 50));
    const path = [(6.5095, 3.3711), (6.5080, 3.3722), (6.5062, 3.3730), (6.5048, 3.3745), (6.5061, 3.3768), (6.5078, 3.3779), (6.5099, 3.3792), (6.5121, 3.3788), (6.5140, 3.3774), (6.5152, 3.3752), (6.5143, 3.3731), (6.5120, 3.3740), (6.5099, 3.3754)];
    const speeds = [6, 14, 19, 22, 24, 21, 12, 8, 18, 23, 24, 17, 5];
    return {
      'id': 't1', 'from': 'Ojuelegba', 'to': 'Yaba station', 'startedAt': start.toIso8601String(), 'endedAt': start.add(const Duration(minutes: 33)).toIso8601String(),
      'minutes': 33, 'km': 9.4, 'avgKmh': 17.1, 'maxKmh': 24, 'chargeUsed': 16, 'wh': 115, 'startCharge': 33, 'endCharge': 17, 'whPerKm': 12.2, 'co2Kg': 0.5,
      'areas': [
        {'area': 'Ojuelegba', 'at': start.toIso8601String(), 'minutes': 11, 'km': 3.1, 'chargeUsed': 5, 'wh': 36},
        {'area': 'Fadeyi', 'at': start.add(const Duration(minutes: 11)).toIso8601String(), 'minutes': 14, 'km': 4.2, 'chargeUsed': 7, 'wh': 50},
        {'area': 'Yaba', 'at': start.add(const Duration(minutes: 25)).toIso8601String(), 'minutes': 8, 'km': 2.1, 'chargeUsed': 4, 'wh': 29},
      ],
      'points': [
        for (final (i, (lat, lng)) in path.indexed) {'lat': lat, 'lng': lng, 'speedKmh': speeds[i], 'charge': 33 - (i * 16 / (path.length - 1)).round(), 'at': start.add(Duration(seconds: i * 165)).toIso8601String()},
      ],
    };
  }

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
        'ready': 7, 'doors': 12, 'cardTap': false, 'updatedAt': now.subtract(const Duration(minutes: 1)).toIso8601String(),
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
    final s = (now.difference(_swapsStartedAt[id] ?? now) + debugSwapAge).inSeconds;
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
      'stationId': 'yaba',
      'stationName': 'Yaba station',
      'startedAt': (_swapsStartedAt[id] ?? now).toIso8601String(),
      'via': 'app', // app | card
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
          'owed': 0,
          'completedAt': now.toIso8601String(),
        },
    };
  }

  Map<String, dynamic> _trips(DateTime now) => {
        'weekKm': 142, 'weekMinutes': 470, 'weekSwaps': 6, 'weekCo2Kg': 8.2, 'more': false,
        'days': [
          for (final (i, km) in [18.2, 24.5, 0, 31.4, 15.3, 27.7, 24.9].indexed) {'date': now.add(const Duration(hours: 1)).subtract(Duration(days: 6 - i)).toIso8601String().substring(0, 10), 'km': km},
        ],
        'trips': [
          {'id': 't1', 'from': 'Ojuelegba', 'to': 'Yaba station', 'startedAt': now.subtract(const Duration(minutes: 50)).toIso8601String(), 'minutes': 33, 'km': 9.4, 'chargeUsed': 16, 'wh': 115},
          {'id': 't2', 'from': 'Yaba', 'to': 'Surulere', 'startedAt': now.subtract(const Duration(hours: 15)).toIso8601String(), 'minutes': 41, 'km': 12.1, 'chargeUsed': 21, 'wh': 151},
          {'id': 't3', 'from': 'Sabo', 'to': 'Ebute Metta', 'startedAt': now.subtract(const Duration(hours: 21)).toIso8601String(), 'minutes': 24, 'km': 6.8, 'chargeUsed': 12, 'wh': 86},
          {'id': 't4', 'from': 'Ojuelegba', 'to': 'Ikeja', 'startedAt': now.subtract(const Duration(days: 2)).toIso8601String(), 'minutes': 52, 'km': 15.3, 'chargeUsed': 27, 'wh': 194},
        ],
      };

  Map<String, dynamic> _history(DateTime now, String? month) {
    final thisMonth = now.add(const Duration(hours: 1)).toIso8601String().substring(0, 7);
    final wanted = month ?? thisMonth;
    final trips = wanted == thisMonth ? _trips(now)['trips'] as List : const [];
    return {
      'month': wanted, 'thisMonth': thisMonth, 'firstMonth': '2026-10', 'rides': trips.length, 'km': trips.isEmpty ? 0 : 43.6, 'minutes': trips.isEmpty ? 0 : 150, 'swaps': trips.isEmpty ? 0 : 2,
      'co2Kg': 2.5, 'chargeUsed': trips.isEmpty ? null : 76, 'wh': trips.isEmpty ? null : 547, 'whPerKm': trips.isEmpty ? null : 12.5,
      'places': [
        if (trips.isNotEmpty) for (final (name, visits) in [('Yaba', 3), ('Ojuelegba', 2), ('Ikeja', 1)]) {'name': name, 'visits': visits, 'lastAt': now.toIso8601String()},
      ],
      'trips': trips,
    };
  }

  Map<String, dynamic> _alerts(DateTime now) => {
        'alerts': [
          {'id': 'a1', 'kind': 'road', 'title': 'Flooding on your usual route', 'body': 'Ikorodu Road near Jibowu. Use Herbert Macaulay Way for now.', 'at': now.subtract(const Duration(minutes: 25)).toIso8601String(), 'unread': !_alertsRead},
          {'id': 'a2', 'kind': 'security', 'title': 'Your bike moved while parked', 'body': "If you didn't move it, call DandoEv straight away.", 'at': now.subtract(const Duration(hours: 6)).toIso8601String(), 'unread': !_alertsRead, 'action': 'call_support'},
          {'id': 'a3', 'kind': 'battery', 'title': 'Charge at 18%', 'body': 'Yaba station is 1.2 km away with 7 batteries ready.', 'at': now.subtract(const Duration(hours: 13)).toIso8601String(), 'unread': false, 'action': 'open_station:yaba'},
          {'id': 'a4', 'kind': 'swap', 'title': 'Swap complete', 'body': 'New battery at 98%. Receipt SWP-261215-0117.', 'at': now.subtract(const Duration(hours: 13)).toIso8601String(), 'unread': false},
          {'id': 'a5', 'kind': 'service', 'title': 'Service due next week', 'body': "We'll text you to book a time at the depot.", 'at': now.subtract(const Duration(days: 2)).toIso8601String(), 'unread': false},
        ],
      };
}
