import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';

const serviceTypes = {'routine': 'Routine service', 'brakes': 'Brakes', 'tyres': 'Tyres', 'battery': 'Battery', 'motor': 'Motor', 'other': 'Something else'};

DateTime? _date(Object? v) => v == null ? null : DateTime.parse(v as String);

class ServiceItem {
  ServiceItem.fromJson(Map<String, dynamic> j)
      : status = j['status'] as String,
        type = serviceTypes[j['type']] ?? 'Service',
        preferredOn = _date(j['preferredOn']),
        scheduledAt = _date(j['scheduledAt']),
        completedAt = _date(j['completedAt']),
        place = j['place'] as String?,
        workDone = j['workDone'] as String?,
        odometerKm = (j['odometerKm'] as num?)?.toDouble(),
        cost = j['cost'] as num?;
  final String status, type;
  final DateTime? preferredOn, scheduledAt, completedAt;
  final String? place, workDone;
  final double? odometerKm;
  final num? cost;
}

class ServiceInfo {
  ServiceInfo.fromJson(Map<String, dynamic> j)
      : odometerKm = (j['odometerKm'] as num?)?.toDouble(),
        due = (j['due'] as Map)['status'] as String,
        nextKm = ((j['due'] as Map)['nextKm'] as num).round(),
        kmLeft = ((j['due'] as Map)['kmLeft'] as num?)?.round(),
        nextOn = DateTime.parse((j['due'] as Map)['nextOn'] as String),
        everyKm = (j['everyKm'] as num).round(),
        lastServiceAt = _date(j['lastServiceAt']),
        faultCode = (j['fault'] as Map?)?['code'] as int?,
        motorReporting = (j['motorReporting'] as bool?) ?? false,
        checkedAt = _date((j['check'] as Map?)?['at']),
        checked = (((j['check'] as Map?)?['items'] as Map?) ?? const {}).cast<String, String>(),
        booking = j['booking'] == null ? null : ServiceItem.fromJson(j['booking'] as Map<String, dynamic>),
        history = ((j['history'] as List?) ?? const []).map((h) => ServiceItem.fromJson(h as Map<String, dynamic>)).toList();
  final double? odometerKm;
  final String due; // ok | soon | due
  final int nextKm, everyKm;
  final int? kmLeft, faultCode;
  final DateTime nextOn;
  final DateTime? lastServiceAt, checkedAt;
  final bool motorReporting;
  final Map<String, String> checked;
  final ServiceItem? booking;
  final List<ServiceItem> history;

  bool get problem => faultCode != null || checked.containsValue('problem');
}

final serviceProvider = FutureProvider.autoDispose<ServiceInfo>((ref) async => ServiceInfo.fromJson(await ref.watch(apiClientProvider).get('/api/rider/service')));
