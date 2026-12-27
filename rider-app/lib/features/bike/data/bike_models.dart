import '../../../core/config/env.dart';
import '../../security/data/security_models.dart';
import '../../trips/data/trip_models.dart';

/// How fresh the bike's last reading is.
enum Connection { live, stale, offline }

class NearestStation {
  NearestStation({required this.id, required this.name, required this.distanceKm, required this.ready, this.openUntil});
  factory NearestStation.fromJson(Map<String, dynamic> j) => NearestStation(
        id: j['id'] as String,
        name: j['name'] as String,
        distanceKm: (j['distanceKm'] as num).toDouble(),
        ready: j['ready'] as int,
        openUntil: j['openUntil'] as String?,
      );
  final String id, name;
  final double distanceKm;
  final int ready;
  final String? openUntil;
}

/// How worn the battery is, as measured by the last swap cabinet it was in.
class BatteryHealth {
  BatteryHealth.fromJson(Map<String, dynamic> j)
      : percent = (j['percent'] as num).round(),
        label = switch (j['label']) { 'good' => 'Good', 'fair' => 'Fair', _ => 'Poor' },
        cycles = (j['cycles'] as num?)?.toInt(),
        readAt = j['readAt'] == null ? null : DateTime.parse(j['readAt'] as String);
  final int percent;
  final String label;
  final int? cycles;
  final DateTime? readAt;
}

/// The bike as sold: this bike's own colour and motor number, and the model's rated figures.
class BikeSpecs {
  BikeSpecs.fromJson(Map<String, dynamic> j)
      : colour = j['colour'] as String?,
        motorNumber = j['motorNumber'] as String?,
        warranty = j['warranty'] as String?,
        motorW = (j['motorW'] as num?)?.toInt(),
        batteryWh = (j['batteryWh'] as num?)?.toInt(),
        topSpeedKmh = (j['topSpeedKmh'] as num?)?.toInt(),
        fullRangeKm = (j['fullRangeKm'] as num?)?.toInt(),
        tyres = j['tyres'] as String?,
        brakes = j['brakes'] as String?,
        dashboard = j['dashboard'] as String?,
        maxLoadKg = (j['maxLoadKg'] as num?)?.toInt(),
        pedalRangeKm = (j['pedalRangeKm'] as num?)?.toInt(),
        batteryVolts = j['batteryVolts'] as num?,
        batteryAh = j['batteryAh'] as num?,
        weightKg = j['weightKg'] as num?,
        chargingHours = j['chargingHours'] as num?,
        extras = ((j['extras'] as List?) ?? const []).cast<String>();
  final String? colour, motorNumber, warranty, tyres, brakes, dashboard;
  final int? motorW, batteryWh, topSpeedKmh, fullRangeKm, maxLoadKg, pedalRangeKm;
  final num? batteryVolts, batteryAh, weightKg, chargingHours;

  /// Whatever else staff listed for this model, e.g. "Anti-theft motion alerts".
  final List<String> extras;

  /// "48V 10Ah", or the watt-hours when that's all there is.
  String? get battery => batteryVolts != null && batteryAh != null ? '${batteryVolts}V ${batteryAh}Ah' : batteryWh == null ? null : '$batteryWh Wh';
}

/// What the rider may see about their bike (BRD BIKE-01, BAT-01). Fields the
/// device can't report come back null and are shown as "Unavailable", never 0.
class BikeStatus {
  BikeStatus({
    required this.model,
    required this.chassis,
    required this.riderFirstName,
    required this.connection,
    required this.lastSeenAt,
    this.chargePercent,
    this.rangeKm,
    this.odometerKm,
    this.todayKm,
    this.modeName,
    this.mode,
    this.speedLimitKmh,
    required this.locked,
    required this.charging,
    this.lat,
    this.lng,
    this.accuracyM,
    this.nearestStation,
    this.speedKmh,
    this.batteryVolts,
    this.batteryHealth,
    this.photoUrl,
    this.riderPhotoUrl,
    this.lastTrip,
    this.specs,
    this.lockedBy,
    this.lockBlock,
    this.canControl = false,
    this.stolen = false,
    this.emergency,
    this.unreadAlerts = 0,
  });

  factory BikeStatus.fromJson(Map<String, dynamic> j) {
    final pos = j['position'] as Map<String, dynamic>?;
    return BikeStatus(
      model: j['model'] as String,
      chassis: j['chassis'] as String,
      riderFirstName: (j['riderFirstName'] as String?) ?? '',
      connection: Connection.values.byName((j['connection'] as String?) ?? 'offline'),
      lastSeenAt: DateTime.parse(j['lastSeenAt'] as String),
      chargePercent: j['chargePercent'] as int?,
      rangeKm: (j['rangeKm'] as num?)?.toDouble(),
      odometerKm: (j['odometerKm'] as num?)?.toDouble(),
      todayKm: (j['todayKm'] as num?)?.toDouble(),
      mode: j['mode'] as int?,
      modeName: j['modeName'] as String?,
      speedLimitKmh: j['speedLimitKmh'] as int?,
      locked: (j['locked'] as bool?) ?? false,
      charging: (j['charging'] as bool?) ?? false,
      lat: (pos?['lat'] as num?)?.toDouble(),
      lng: (pos?['lng'] as num?)?.toDouble(),
      accuracyM: (pos?['accuracyM'] as num?)?.toDouble(),
      nearestStation: j['nearestStation'] == null ? null : NearestStation.fromJson(j['nearestStation'] as Map<String, dynamic>),
      speedKmh: (j['speedKmh'] as num?)?.round(),
      batteryVolts: (j['batteryVolts'] as num?)?.toDouble(),
      batteryHealth: j['batteryHealth'] == null ? null : BatteryHealth.fromJson(j['batteryHealth'] as Map<String, dynamic>),
      photoUrl: switch (j['photoUrl']) { final String p => p.startsWith('/') ? '${Env.apiBaseUrl}$p' : p, _ => null },
      riderPhotoUrl: j['riderPhotoUrl'] as String?,
      lastTrip: j['lastTrip'] == null ? null : Trip.fromJson(j['lastTrip'] as Map<String, dynamic>),
      lockedBy: j['lockedBy'] as String?,
      lockBlock: j['lockBlock'] == null ? null : ControlBlock.fromJson(j['lockBlock'] as Map<String, dynamic>),
      canControl: j.containsKey('lockBlock'),
      stolen: (j['stolen'] as bool?) ?? false,
      emergency: (j['emergency'] as Map?)?['status'] as String?,
      unreadAlerts: (j['unreadAlerts'] as int?) ?? 0,
      specs: j['specs'] == null ? null : BikeSpecs.fromJson(j['specs'] as Map<String, dynamic>),
    );
  }

  final String model, chassis, riderFirstName;

  /// "DandoEv X2", without doubling the brand when the model name already has it.
  String get displayName => model.toLowerCase().startsWith('dandoev') ? model : 'DandoEv $model';
  final Connection connection;
  final DateTime lastSeenAt;
  final int? chargePercent;
  final double? rangeKm, odometerKm;

  /// Ridden since midnight, the ride in progress included. Null from an older server.
  final double? todayKm;
  final int? mode;
  final String? modeName;
  final int? speedLimitKmh;
  final bool locked, charging;
  final double? lat, lng, accuracyM;
  final NearestStation? nearestStation;

  /// Null when the last reading is too old to call "now".
  final int? speedKmh;
  final double? batteryVolts;
  final BatteryHealth? batteryHealth;
  final String? photoUrl;

  /// The rider's own picture, set in the DandoEv app. Null when they have none.
  final String? riderPhotoUrl;
  final Trip? lastTrip;
  final BikeSpecs? specs;

  /// staff | rider | auto | card, when locked and known.
  final String? lockedBy;

  /// Why the lock can't be used now; null when it can.
  final ControlBlock? lockBlock;

  /// False with a server from before riders could lock their bike.
  final bool canControl;
  final bool stolen;

  /// asking (the bike fell, are you OK?) | active (help sent) | null.
  final String? emergency;
  final int unreadAlerts;

  bool get offline => connection == Connection.offline;
  bool get lowCharge => !offline && (chargePercent ?? 100) < 20;
}
