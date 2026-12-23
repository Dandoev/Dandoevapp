class Trip {
  Trip.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String?,
        from = j['from'] as String,
        to = j['to'] as String,
        startedAt = DateTime.parse(j['startedAt'] as String),
        minutes = j['minutes'] as int,
        km = (j['km'] as num).toDouble();
  final String? id;
  final String from, to;
  final DateTime startedAt;
  final int minutes;
  final double km;
}

class DayKm {
  DayKm.fromJson(Map<String, dynamic> j) : date = DateTime.parse(j['date'] as String), km = (j['km'] as num).toDouble();
  final DateTime date;
  final double km;
}

class TripSummary {
  const TripSummary._(this.km, this.minutes, this.swaps, this.co2Kg, this.days, this.trips, this.more);

  /// The same week, with an older page of rides after the ones already shown.
  TripSummary withOlder(TripSummary next) => TripSummary._(km, minutes, swaps, co2Kg, days, [...trips, ...next.trips], next.more);

  TripSummary.fromJson(Map<String, dynamic> j)
      : km = (j['weekKm'] as num).toDouble(),
        minutes = j['weekMinutes'] as int,
        swaps = j['weekSwaps'] as int,
        co2Kg = (j['weekCo2Kg'] as num?)?.toDouble(),
        days = ((j['days'] as List?) ?? const []).map((d) => DayKm.fromJson(d as Map<String, dynamic>)).toList(),
        trips = (j['trips'] as List).map((t) => Trip.fromJson(t as Map<String, dynamic>)).toList(),
        more = (j['more'] as bool?) ?? false;
  final double km;
  final int minutes, swaps;
  final double? co2Kg;
  final List<DayKm> days;
  final List<Trip> trips;
  final bool more;
}

class RoutePoint {
  RoutePoint.fromJson(Map<String, dynamic> j)
      : lat = (j['lat'] as num).toDouble(),
        lng = (j['lng'] as num).toDouble(),
        speedKmh = (j['speedKmh'] as num?)?.toDouble(),
        at = DateTime.parse(j['at'] as String);
  final double lat, lng;
  final double? speedKmh;
  final DateTime at;
}

/// One finished ride, with where it went.
class TripDetail extends Trip {
  TripDetail.fromJson(super.j)
      : avgKmh = (j['avgKmh'] as num?)?.toDouble(),
        maxKmh = (j['maxKmh'] as num?)?.round(),
        chargeUsed = j['chargeUsed'] as int?,
        co2Kg = (j['co2Kg'] as num?)?.toDouble(),
        points = ((j['points'] as List?) ?? const []).map((p) => RoutePoint.fromJson(p as Map<String, dynamic>)).toList(),
        super.fromJson();
  final double? avgKmh, co2Kg;
  final int? maxKmh, chargeUsed;
  final List<RoutePoint> points;
}
