import '../../../core/widgets/door_grid.dart';

/// One price band: the charge left in the battery the rider returns sets the price.
class PriceBand {
  PriceBand({required this.minPercent, required this.maxPercent, this.price});
  factory PriceBand.fromJson(Map<String, dynamic> j) =>
      PriceBand(minPercent: j['minPercent'] as int, maxPercent: j['maxPercent'] as int, price: (j['price'] as num?)?.toInt());
  final int minPercent, maxPercent;
  final int? price; // null until DandoEv sets it

  bool covers(int percent) => percent >= minPercent && percent <= maxPercent;
  String get label => maxPercent >= 100 ? '$minPercent%+' : '$minPercent–$maxPercent%';
}

/// A swap cabinet as riders see it: location, hours and how many batteries are ready
/// (BRD SWAP-02). Battery serials and health never reach the app (BAT-07).
class Station {
  Station({
    required this.id,
    required this.name,
    required this.address,
    required this.lat,
    required this.lng,
    required this.distanceKm,
    required this.open,
    required this.hours,
    required this.ready,
    required this.doors,
    required this.updatedAt,
    required this.doorStates,
    this.yourChargePercent,
    this.yourPrice,
    this.prices = const [],
  });

  factory Station.fromJson(Map<String, dynamic> j) => Station(
        id: j['id'] as String,
        name: j['name'] as String,
        address: j['address'] as String,
        lat: (j['lat'] as num).toDouble(),
        lng: (j['lng'] as num).toDouble(),
        distanceKm: (j['distanceKm'] as num).toDouble(),
        open: j['open'] as bool,
        hours: j['hours'] as String,
        ready: j['ready'] as int,
        doors: j['doors'] as int,
        updatedAt: DateTime.parse(j['updatedAt'] as String),
        doorStates: ((j['doorStates'] as List?) ?? const []).map((s) => doorStateFrom(s as String)).toList(),
        yourChargePercent: j['yourChargePercent'] as int?,
        yourPrice: (j['yourPrice'] as num?)?.toInt(),
        prices: ((j['prices'] as List?) ?? const []).map((p) => PriceBand.fromJson(p as Map<String, dynamic>)).toList(),
      );

  final String id, name, address, hours;
  final double lat, lng, distanceKm;
  final bool open;
  final int ready, doors;
  final DateTime updatedAt;
  final List<DoorState> doorStates;
  final int? yourChargePercent;
  final int? yourPrice;
  final List<PriceBand> prices;
}
