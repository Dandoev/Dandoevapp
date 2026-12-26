class Trip {
  Trip.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String?,
        from = j['from'] as String,
        to = j['to'] as String,
        startedAt = DateTime.parse(j['startedAt'] as String),
        minutes = j['minutes'] as int,
        km = (j['km'] as num).toDouble(),
        chargeUsed = (j['chargeUsed'] as num?)?.round(),
        wh = (j['wh'] as num?)?.round();
  final String? id;
  final String from, to;
  final DateTime startedAt;
  final int minutes;
  final double km;

  /// Percent of a full battery, and the same in watt-hours; null when the bike didn't report it.
  final int? chargeUsed, wh;

  /// "16% · 77 Wh", or null when the battery use isn't known.
  String? get battery => chargeUsed == null ? null : wh == null ? '$chargeUsed%' : '$chargeUsed% · $wh Wh';
}

/// An area the rider has been to, and on how many rides.
class PlaceVisits {
  PlaceVisits.fromJson(Map<String, dynamic> j) : name = j['name'] as String, visits = j['visits'] as int, lastAt = DateTime.parse(j['lastAt'] as String);
  final String name;
  final int visits;
  final DateTime lastAt;
}

/// One month of rides. Months are "2026-12".
class RideHistory {
  RideHistory.fromJson(Map<String, dynamic> j)
      : month = j['month'] as String,
        thisMonth = j['thisMonth'] as String,
        firstMonth = j['firstMonth'] as String,
        rides = j['rides'] as int,
        km = (j['km'] as num).toDouble(),
        minutes = j['minutes'] as int,
        swaps = j['swaps'] as int,
        chargeUsed = (j['chargeUsed'] as num?)?.round(),
        wh = (j['wh'] as num?)?.round(),
        whPerKm = (j['whPerKm'] as num?)?.toDouble(),
        places = (j['places'] as List).map((p) => PlaceVisits.fromJson(p as Map<String, dynamic>)).toList(),
        trips = (j['trips'] as List).map((t) => Trip.fromJson(t as Map<String, dynamic>)).toList();
  final String month, thisMonth, firstMonth;
  final int rides, minutes, swaps;
  final int? chargeUsed, wh;
  final double km;
  final double? whPerKm;
  final List<PlaceVisits> places;
  final List<Trip> trips;
}

/// The month [by] months after [month].
String monthAfter(String month, int by) {
  final d = DateTime.utc(int.parse(month.substring(0, 4)), int.parse(month.substring(5)) + by);
  return '${d.year}-${d.month.toString().padLeft(2, '0')}';
}

/// One area on a ride: when the rider got there, and what riding through it took.
class AreaStop {
  AreaStop.fromJson(Map<String, dynamic> j)
      : area = j['area'] as String,
        at = DateTime.parse(j['at'] as String),
        minutes = j['minutes'] as int,
        km = (j['km'] as num).toDouble(),
        chargeUsed = (j['chargeUsed'] as num?)?.round(),
        wh = (j['wh'] as num?)?.round();
  final String area;
  final DateTime at;
  final int minutes;
  final double km;
  final int? chargeUsed, wh;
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
        charge = (j['charge'] as num?)?.toDouble(),
        at = DateTime.parse(j['at'] as String);
  final double lat, lng;
  final double? speedKmh, charge;
  final DateTime at;
}

/// One finished ride, with where it went.
class TripDetail extends Trip {
  TripDetail.fromJson(super.j)
      : avgKmh = (j['avgKmh'] as num?)?.toDouble(),
        maxKmh = (j['maxKmh'] as num?)?.round(),
        startCharge = (j['startCharge'] as num?)?.round(),
        endCharge = (j['endCharge'] as num?)?.round(),
        whPerKm = (j['whPerKm'] as num?)?.toDouble(),
        endedAt = j['endedAt'] == null ? null : DateTime.parse(j['endedAt'] as String),
        areas = ((j['areas'] as List?) ?? const []).map((a) => AreaStop.fromJson(a as Map<String, dynamic>)).toList(),
        co2Kg = (j['co2Kg'] as num?)?.toDouble(),
        points = ((j['points'] as List?) ?? const []).map((p) => RoutePoint.fromJson(p as Map<String, dynamic>)).toList(),
        super.fromJson();
  final double? avgKmh, co2Kg, whPerKm;
  final int? maxKmh, startCharge, endCharge;
  final DateTime? endedAt;
  final List<AreaStop> areas;
  final List<RoutePoint> points;
}
