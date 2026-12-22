import 'dart:convert';
import 'dart:typed_data';

import 'frame.dart';

/// The Omni display commands this app uses. Read-only on purpose: the BRD says
/// riders cannot lock, unlock or change the bike (BIKE-02), so the unlock (0x05),
/// lock (0x15) and settings (0x61/0x62/0x76/0x79) commands are not implemented here.
abstract final class OmniCmd {
  static const getKey = 0x01;
  static const error = 0x10;
  static const lockInfo = 0x31;
  static const scooterInfo = 0x60;
  static const batteryInfo = 0x58;
  static const navigation = 0x74;
}

abstract final class OmniRequests {
  /// 0x01: prove the device key (8 bytes, e.g. "yOTmK50z") to get this connection's key.
  static OmniFrame getKey(String deviceKey) {
    final bytes = ascii.encode(deviceKey);
    if (bytes.length != 8) throw ArgumentError('The device key is 8 characters');
    return OmniFrame(cmd: OmniCmd.getKey, data: Uint8List.fromList(bytes));
  }

  static OmniFrame lockInfo(int key) => OmniFrame(cmd: OmniCmd.lockInfo, key: key, data: Uint8List.fromList([0x01]));
  static OmniFrame scooterInfo(int key) => OmniFrame(cmd: OmniCmd.scooterInfo, key: key, data: Uint8List.fromList([0x01]));
  static OmniFrame batteryInfo(int key) => OmniFrame(cmd: OmniCmd.batteryInfo, key: key, data: Uint8List.fromList([0x01]));

  /// 0x74: turn-by-turn arrow on the bike's display. [direction] is the protocol's
  /// code (1 left, 2 right, 3 straight, ... 0x0A roundabout); [metres] up to 65535.
  static OmniFrame navigation(int key, {required bool on, int direction = 3, int metres = 0}) => OmniFrame(
        cmd: OmniCmd.navigation,
        key: key,
        data: Uint8List.fromList([on ? 1 : 0, direction & 0xFF, (metres >> 8) & 0xFF, metres & 0xFF]),
      );
}

int _be16(Uint8List d, int i) => (d[i] << 8) | d[i + 1];
int _le16(Uint8List d, int i) => d[i] | (d[i + 1] << 8);

/// 0x01 reply: whether the device key was right, and the key for this connection.
class KeyReply {
  KeyReply(OmniFrame f)
      : ok = f.data.isNotEmpty && f.data[0] == 1,
        commKey = f.data.length > 1 ? f.data[1] : 0;
  final bool ok;
  final int commKey;
}

/// 0x31 reply: lock state and the IoT's own battery voltage.
class LockInfo {
  LockInfo(OmniFrame f)
      : iotMillivolts = _be16(f.data, 0),
        unlocked = f.data[2] & 0x01 != 0,
        locked = f.data[2] & 0x02 != 0,
        hasUnsentUsage = f.data[2] & 0x40 != 0,
        firmware = '${f.data[4]}.${f.data[5]}.${f.data[6]}';
  final int iotMillivolts;
  final bool unlocked, locked, hasUnsentUsage;
  final String firmware;
}

/// 0x60 reply: what the bike's display knows right now.
class ScooterInfo {
  ScooterInfo(OmniFrame f)
      : chargePercent = f.data[0],
        mode = f.data[1], // 1 low … 5 super high, 0xFF = gear 0
        speedKmh = _be16(f.data, 2) / 10,
        tripKm = _be16(f.data, 4) * 10 / 1000,
        rangeKm = _be16(f.data, 6) * 10 / 1000;
  final int chargePercent;
  final int mode;
  final double speedKmh, tripKm, rangeKm;
}

/// 0x58 reply: battery details (two-byte values are low byte first here).
class BatteryInfo {
  BatteryInfo(OmniFrame f)
      : percent = f.data[0],
        capacityMah = _le16(f.data, 1),
        remainingMah = _le16(f.data, 3),
        temperatureC = f.data[5],
        volts = f.data[6],
        charging = f.data[7] == 1,
        cycles = _le16(f.data, 8);
  final int percent, capacityMah, remainingMah, temperatureC, volts, cycles;
  final bool charging;
}

/// 0x10: the device rejected a command.
String omniErrorText(int code) => switch (code) {
      1 => 'CRC check failed',
      2 => 'No connection key yet',
      3 => 'Wrong connection key',
      _ => 'Device error $code',
    };
