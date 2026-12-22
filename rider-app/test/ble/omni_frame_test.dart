import 'dart:typed_data';

import 'package:dandoev_rider/ble/omni/commands.dart';
import 'package:dandoev_rider/ble/omni/crc8.dart';
import 'package:dandoev_rider/ble/omni/frame.dart';
import 'package:flutter_test/flutter_test.dart';

/// Worked examples from the Omni display protocol v1.4.8, Appendix I and III.
void main() {
  test('CRC8 table matches Appendix III', () {
    expect(Crc8.table.sublist(0, 8), [0, 94, 188, 226, 97, 63, 221, 131]);
    expect(Crc8.table.sublist(248), [182, 232, 10, 84, 215, 137, 107, 53]);
  });

  test('encrypts the 0x01 get-key example exactly (Appendix I.1)', () {
    // Device key 4F 6D 6E 69 57 34 47 58 ("OmniW4GX"), RAND 0x1E.
    final frame = OmniRequests.getKey('OmniW4GX');
    final bytes = frame.encode(rand: 0x1E);
    expect(bytes.sublist(0, 14), [0xA3, 0xA4, 0x08, 0x50, 0x1E, 0x1F, 0x51, 0x73, 0x70, 0x77, 0x49, 0x2A, 0x59, 0x46]);
    expect(bytes.length, 15);
    expect(bytes.last, 0x01); // the CRC printed in the protocol
  });

  test('decrypts the key reply example (Appendix I.2)', () {
    // A3 A4 02 B0 27 7F 7F 27 + CRC: RAND = B0 - 32 = 7E.
    final body = [0xA3, 0xA4, 0x02, 0xB0, 0x27, 0x7F, 0x7F, 0x27];
    final f = OmniFrame.decode([...body, 0x1A]); // CRC as printed in the protocol
    expect(f.cmd, 0x01);
    expect(f.key, 0x59);
    expect(f.data, [0x01, 0x59]);
    final reply = KeyReply(f);
    expect(reply.ok, isTrue);
    expect(reply.commKey, 0x59);
  });

  test('rejects a frame whose CRC is wrong', () {
    final body = [0xA3, 0xA4, 0x02, 0xB0, 0x27, 0x7F, 0x7F, 0x27];
    expect(() => OmniFrame.decode([...body, (Crc8.of(body) + 1) & 0xFF]), throwsFormatException);
  });

  test('round-trips any frame with any random byte', () {
    for (final r in [0, 1, 0x7F, 0xCD, 0xFF]) {
      final f = OmniFrame(cmd: 0x60, key: 0x59, data: Uint8List.fromList([0x01]));
      final back = OmniFrame.decode(f.encode(rand: r));
      expect([back.cmd, back.key, ...back.data], [0x60, 0x59, 0x01]);
    }
  });

  test('parses 0x60 bike info (2-byte values high byte first)', () {
    // 80%, mode 3, 22.1 km/h, trip 6.4 km (640 × 10 m), range 38 km (3800 × 10 m)
    final f = OmniFrame(cmd: 0x60, data: Uint8List.fromList([80, 3, 0x00, 0xDD, 0x02, 0x80, 0x0E, 0xD8]));
    final info = ScooterInfo(f);
    expect(info.chargePercent, 80);
    expect(info.mode, 3);
    expect(info.speedKmh, 22.1);
    expect(info.tripKm, 6.4);
    expect(info.rangeKm, 38.0);
  });

  test('parses 0x58 battery info (2-byte values low byte first)', () {
    // 90%, 20000 mAh, 17820 mAh left, 31 °C, 60 V, not charging, 412 cycles
    final f = OmniFrame(cmd: 0x58, data: Uint8List.fromList([90, 0x20, 0x4E, 0x9C, 0x45, 31, 60, 0, 0x9C, 0x01]));
    final b = BatteryInfo(f);
    expect([b.percent, b.capacityMah, b.remainingMah, b.temperatureC, b.volts, b.cycles], [90, 20000, 17820, 31, 60, 412]);
    expect(b.charging, isFalse);
  });
}
