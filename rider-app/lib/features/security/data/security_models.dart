/// Why something can't be done now, in words for the rider.
class ControlBlock {
  ControlBlock.fromJson(Map<String, dynamic> j) : code = j['code'] as String, message = j['message'] as String;
  final String code, message;
}

enum CommandState { pending, done, failed }

/// Something the rider asked the bike to do. Only [CommandState.done] once the bike confirms it.
class BikeCommand {
  const BikeCommand({required this.id, required this.kind, this.value, this.state = CommandState.pending, this.message});
  BikeCommand.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        kind = j['kind'] as String,
        value = j['value'] as int?,
        state = CommandState.values.byName(j['state'] as String),
        message = j['message'] as String?;
  final String id, kind;
  final int? value;
  final CommandState state;
  final String? message;
}

class BikeAlarm {
  BikeAlarm.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        title = j['title'] as String,
        at = DateTime.parse(j['at'] as String),
        falseAlarm = (j['falseAlarm'] as bool?) ?? false,
        canDismiss = (j['canDismiss'] as bool?) ?? false;
  final String id, title;
  final DateTime at;
  final bool falseAlarm, canDismiss;
}

class NfcCard {
  NfcCard.fromJson(Map<String, dynamic> j)
      : label = j['label'] as String,
        ending = j['ending'] as String,
        lastUsedAt = j['lastUsedAt'] == null ? null : DateTime.parse(j['lastUsedAt'] as String);
  final String label, ending;
  final DateTime? lastUsedAt;
}

class SecurityInfo {
  SecurityInfo.fromJson(Map<String, dynamic> j)
      : hasDevice = j['hasDevice'] as bool,
        locked = (j['locked'] as bool?) ?? false,
        lockedBy = j['lockedBy'] as String?,
        block = j['lockBlock'] == null ? null : ControlBlock.fromJson(j['lockBlock'] as Map<String, dynamic>),
        alarmOn = (j['alarmOn'] as bool?) ?? true,
        autoLockMin = (j['autoLockMin'] as int?) ?? 0,
        autoLockChoices = ((j['autoLockChoices'] as List?) ?? const [0]).cast<int>(),
        stolenAt = j['stolenAt'] == null ? null : DateTime.parse(j['stolenAt'] as String),
        cards = ((j['cards'] as List?) ?? const []).map((c) => NfcCard.fromJson(c as Map<String, dynamic>)).toList(),
        cardTap = j['cardTap'] == true,
        alarms = ((j['alarms'] as List?) ?? const []).map((a) => BikeAlarm.fromJson(a as Map<String, dynamic>)).toList();
  final bool hasDevice, locked, alarmOn;
  final String? lockedBy; // staff | rider | auto | card
  final ControlBlock? block;
  final int autoLockMin;
  final List<int> autoLockChoices;
  final DateTime? stolenAt;
  final List<NfcCard> cards;

  /// Swap cabinets read these cards too.
  final bool cardTap;
  final List<BikeAlarm> alarms;
}
