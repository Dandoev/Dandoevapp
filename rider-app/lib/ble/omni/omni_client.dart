import 'dart:async';

import 'package:flutter_blue_plus/flutter_blue_plus.dart';

import 'commands.dart';
import 'frame.dart';

/// Bluetooth link to a bike's Omni display (protocol v1.4.8, section 2).
///
///   1. connect, subscribe to notifications
///   2. within 5 s send 0x01 with the 8-byte device key → connection key
///   3. send read-only requests with that key
///
/// SECURITY: the device key also allows lock and unlock over Bluetooth. A rider
/// build must never hold it (BRD BIKE-02). Keep [OmniClient] behind the
/// `bleReadEnabled` flag until the supplier provides a read-only key or the
/// backend issues short-lived, per-command authorisations.
class OmniClient {
  OmniClient(this.device);

  final BluetoothDevice device;

  static final serviceUuid = Guid('6e400001-b5a3-f393-e0a9-e50e24dcca9e');
  static final writeUuid = Guid('6e400002-b5a3-f393-e0a9-e50e24dcca9e');
  static final notifyUuid = Guid('6e400003-b5a3-f393-e0a9-e50e24dcca9e');
  static const replyTimeout = Duration(seconds: 4);

  BluetoothCharacteristic? _write;
  StreamSubscription<List<int>>? _sub;
  final _pending = <int, Completer<OmniFrame>>{};
  int? _key;

  bool get isReady => _key != null;

  /// Connects and exchanges keys. Throws on timeout or a rejected device key.
  Future<void> connect(String deviceKey) async {
    await device.connect(timeout: const Duration(seconds: 10));
    final services = await device.discoverServices();
    final svc = services.firstWhere((s) => s.uuid == serviceUuid, orElse: () => throw StateError('Not an Omni display'));
    _write = svc.characteristics.firstWhere((c) => c.uuid == writeUuid);
    final notify = svc.characteristics.firstWhere((c) => c.uuid == notifyUuid);
    await notify.setNotifyValue(true);
    _sub = notify.onValueReceived.listen(_onBytes);

    final reply = KeyReply(await _request(OmniRequests.getKey(deviceKey)));
    if (!reply.ok) throw StateError('The display rejected the device key');
    _key = reply.commKey;
  }

  Future<ScooterInfo> scooterInfo() async => ScooterInfo(await _request(OmniRequests.scooterInfo(_needKey())));
  Future<BatteryInfo> batteryInfo() async => BatteryInfo(await _request(OmniRequests.batteryInfo(_needKey())));
  Future<LockInfo> lockInfo() async => LockInfo(await _request(OmniRequests.lockInfo(_needKey())));

  Future<void> disconnect() async {
    await _sub?.cancel();
    for (final c in _pending.values) {
      if (!c.isCompleted) c.completeError(StateError('Disconnected'));
    }
    _pending.clear();
    _key = null;
    await device.disconnect();
  }

  int _needKey() => _key ?? (throw StateError('Not connected'));

  Future<OmniFrame> _request(OmniFrame frame) async {
    final w = _write ?? (throw StateError('Not connected'));
    final c = Completer<OmniFrame>();
    _pending[frame.cmd] = c;
    await w.write(frame.encode(), withoutResponse: false);
    return c.future.timeout(replyTimeout, onTimeout: () {
      _pending.remove(frame.cmd);
      throw TimeoutException('No reply from the bike');
    });
  }

  void _onBytes(List<int> bytes) {
    final OmniFrame f;
    try {
      f = OmniFrame.decode(bytes);
    } on FormatException {
      return; // corrupted packet: ignore, the request will time out and can be retried
    }
    if (f.cmd == OmniCmd.error) {
      final err = StateError(omniErrorText(f.data.isEmpty ? 0 : f.data[0]));
      for (final c in _pending.values) {
        if (!c.isCompleted) c.completeError(err);
      }
      _pending.clear();
      return;
    }
    _pending.remove(f.cmd)?.complete(f);
  }
}
