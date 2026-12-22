import 'dart:typed_data';

/// CRC8 used by the Omni display (Appendix III of the protocol): the Dallas/Maxim
/// table, polynomial 0x31 reflected (0x8C), initial value 0.
abstract final class Crc8 {
  static final Uint8List table = _build();

  static Uint8List _build() {
    final t = Uint8List(256);
    for (var i = 0; i < 256; i++) {
      var crc = i;
      for (var b = 0; b < 8; b++) {
        crc = (crc & 1) != 0 ? (crc >> 1) ^ 0x8C : crc >> 1;
      }
      t[i] = crc;
    }
    return t;
  }

  static int of(List<int> bytes, [int start = 0, int? end]) {
    var crc = 0;
    for (var i = start; i < (end ?? bytes.length); i++) {
      crc = table[(crc ^ bytes[i]) & 0xFF];
    }
    return crc;
  }
}
