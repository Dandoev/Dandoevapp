import 'dart:math';
import 'dart:typed_data';

import 'crc8.dart';

/// One Bluetooth packet of the Omni display protocol (section 2.1):
///
///   byte 0-1  STX   0xA3 0xA4
///   byte 2    LEN   length of DATA
///   byte 3    RAND  random number + 0x32
///   byte 4    KEY   communication key (0 before it is known)
///   byte 5    CMD
///   byte 6..  DATA  (multi-byte values: high byte first unless noted)
///   last      CRC8  over everything before it, after encryption
///
/// Encryption (section 2.2 / Appendix I): KEY, CMD and DATA are XORed with RAND;
/// RAND itself is sent as RAND + 0x32.
class OmniFrame {
  OmniFrame({required this.cmd, required this.data, this.key = 0});

  final int cmd;
  final int key;
  final Uint8List data;

  static const stx0 = 0xA3, stx1 = 0xA4;
  static final _rng = Random.secure();

  /// Builds the encrypted bytes to write to the device. [rand] is only fixed in tests.
  Uint8List encode({int? rand}) {
    final r = (rand ?? _rng.nextInt(256)) & 0xFF;
    final out = Uint8List(7 + data.length);
    out[0] = stx0;
    out[1] = stx1;
    out[2] = data.length;
    out[3] = (r + 0x32) & 0xFF;
    out[4] = key ^ r;
    out[5] = cmd ^ r;
    for (var i = 0; i < data.length; i++) {
      out[6 + i] = data[i] ^ r;
    }
    out[out.length - 1] = Crc8.of(out, 0, out.length - 1);
    return out;
  }

  /// Parses one encrypted packet from the device. Throws [FormatException] on a
  /// bad header, length or CRC, so a corrupted reply is never acted on.
  static OmniFrame decode(List<int> bytes) {
    if (bytes.length < 7 || bytes[0] != stx0 || bytes[1] != stx1) {
      throw const FormatException('Not an Omni frame');
    }
    final len = bytes[2];
    if (bytes.length < 7 + len) throw const FormatException('Frame shorter than its length byte');
    final crcAt = 6 + len;
    if (Crc8.of(bytes, 0, crcAt) != bytes[crcAt]) throw const FormatException('CRC check failed');
    final r = (bytes[3] - 0x32) & 0xFF;
    final data = Uint8List(len);
    for (var i = 0; i < len; i++) {
      data[i] = bytes[6 + i] ^ r;
    }
    return OmniFrame(cmd: bytes[5] ^ r, key: bytes[4] ^ r, data: data);
  }

  @override
  String toString() => 'OmniFrame(cmd: 0x${cmd.toRadixString(16)}, key: $key, data: $data)';
}
