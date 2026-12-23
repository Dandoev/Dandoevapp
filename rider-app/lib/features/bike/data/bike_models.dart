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
    this.modeName,
    this.mode,
    this.speedLimitKmh,
    required this.locked,
    required this.charging,
    this.lat,
    this.lng,
    this.accuracyM,
    this.nearestStation,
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
      mode: j['mode'] as int?,
      modeName: j['modeName'] as String?,
      speedLimitKmh: j['speedLimitKmh'] as int?,
      locked: (j['locked'] as bool?) ?? false,
      charging: (j['charging'] as bool?) ?? false,
      lat: (pos?['lat'] as num?)?.toDouble(),
      lng: (pos?['lng'] as num?)?.toDouble(),
      accuracyM: (pos?['accuracyM'] as num?)?.toDouble(),
      nearestStation: j['nearestStation'] == null ? null : NearestStation.fromJson(j['nearestStation'] as Map<String, dynamic>),
    );
  }

  final String model, chassis, riderFirstName;

  /// "DandoEv X2", without doubling the brand when the model name already has it.
  String get displayName => model.toLowerCase().startsWith('dandoev') ? model : 'DandoEv $model';
  final Connection connection;
  final DateTime lastSeenAt;
  final int? chargePercent;
  final double? rangeKm, odometerKm;
  final int? mode;
  final String? modeName;
  final int? speedLimitKmh;
  final bool locked, charging;
  final double? lat, lng, accuracyM;
  final NearestStation? nearestStation;

  bool get offline => connection == Connection.offline;
  bool get lowCharge => !offline && (chargePercent ?? 100) < 20;
}
