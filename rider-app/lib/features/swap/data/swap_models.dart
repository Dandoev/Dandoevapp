/// Where a swap is, as the cabinet reports it (BRD SWAP-03–05). The app never
/// moves a swap on by itself: every step comes from cabinet evidence on the server.
enum SwapPhase { checkingDoor, returnDoorOpen, checkingBattery, collectDoorOpen, complete, failed }

SwapPhase _phase(String s) => switch (s) {
      'checking_door' => SwapPhase.checkingDoor,
      'return_door_open' => SwapPhase.returnDoorOpen,
      'checking_battery' => SwapPhase.checkingBattery,
      'collect_door_open' => SwapPhase.collectDoorOpen,
      'complete' => SwapPhase.complete,
      _ => SwapPhase.failed,
    };

class SwapReceipt {
  SwapReceipt.fromJson(Map<String, dynamic> j)
      : number = j['number'] as String,
        returnedChargePercent = j['returnedChargePercent'] as int,
        newChargePercent = j['newChargePercent'] as int,
        charged = (j['charged'] as num).toInt(),
        owed = (j['owed'] as num?)?.toInt() ?? 0,
        completedAt = DateTime.parse(j['completedAt'] as String);
  final String number;
  final int returnedChargePercent, newChargePercent, charged;

  /// Couldn't be taken from the wallet: paid later.
  final int owed;
  final DateTime completedAt;
}

class Swap {
  Swap.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        stationId = j['stationId'] as String?,
        stationName = j['stationName'] as String,
        phase = _phase(j['status'] as String),
        byCard = j['via'] == 'card',
        returnDoor = j['returnDoor'] as int,
        collectDoor = j['collectDoor'] as int,
        doors = (j['doors'] as int?) ?? 12,
        failureReason = j['failureReason'] as String?,
        receipt = j['receipt'] == null ? null : SwapReceipt.fromJson(j['receipt'] as Map<String, dynamic>);

  final String id, stationName;
  final String? stationId;

  /// Started by tapping an NFC card on the cabinet.
  final bool byCard;
  final SwapPhase phase;

  /// Door numbers; 0 until the cabinet has picked them.
  final int returnDoor, collectDoor, doors;
  final String? failureReason;
  final SwapReceipt? receipt;

  bool get finished => phase == SwapPhase.complete || phase == SwapPhase.failed;
}
