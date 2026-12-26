import 'package:intl/intl.dart';

/// Money is NGN at launch; times are shown in Lagos time (UTC+1, no daylight saving).
abstract final class Fmt {
  static final _naira = NumberFormat.decimalPattern('en_NG');
  static const _lagos = Duration(hours: 1);

  /// ₦2,000, or −₦2,000 for a minus
  static String naira(num amount) => '${amount.round() < 0 ? '−' : ''}₦${_naira.format(amount.round().abs())}';

  /// Stands in for an amount the rider has hidden.
  static const hidden = '₦••••';

  /// 1,284 km
  static String km(num km) => '${_naira.format(km.round())} km';

  /// A UTC instant as Lagos local time, e.g. "08:42".
  static String time(DateTime utc) => DateFormat('HH:mm').format(utc.toUtc().add(_lagos));

  /// "16 Dec 2026"
  static String day(DateTime utc) => DateFormat('d MMM y').format(utc.toUtc().add(_lagos));

  /// "16 Dec, 08:42"
  static String dayTime(DateTime utc) => DateFormat('d MMM, HH:mm').format(utc.toUtc().add(_lagos));

  /// "Thu 24 Dec"
  static String weekday(DateTime utc) => DateFormat('EEE d MMM').format(utc.toUtc().add(_lagos));

  /// "December 2026" from "2026-12"
  static String month(String month) => DateFormat('MMMM y').format(DateTime.parse('$month-01'));

  /// "33 min", "1 h 12 min"
  static String duration(int minutes) => minutes < 60 ? '$minutes min' : '${minutes ~/ 60} h ${minutes % 60} min';

  /// How old a reading is: "just now", "2 min ago", "3 h ago", "16 Dec".
  static String ago(DateTime utc, {DateTime? now}) {
    final d = (now ?? DateTime.now().toUtc()).difference(utc.toUtc());
    if (d.inSeconds < 45) return 'just now';
    if (d.inMinutes < 60) return '${d.inMinutes.clamp(1, 59)} min ago';
    if (d.inHours < 24) return '${d.inHours} h ago';
    return DateFormat('d MMM').format(utc.toUtc().add(_lagos));
  }

  /// "+234 ••• ••• 4821" from a full or partly masked number.
  static String maskedPhone(String phone) {
    final digits = phone.replaceAll(RegExp(r'\D'), '');
    if (digits.length < 4) return phone;
    return '+234 ••• ••• ${digits.substring(digits.length - 4)}';
  }
}
