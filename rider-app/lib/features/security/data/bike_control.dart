import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../bike/application/bike_providers.dart';
import '../../ride/data/live_ride.dart';
import 'security_models.dart';

final securityProvider = FutureProvider.autoDispose<SecurityInfo>((ref) async {
  final timer = Timer(const Duration(seconds: 60), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  return SecurityInfo.fromJson(await ref.watch(apiClientProvider).get('/api/rider/security'));
});

/// What the rider has asked the bike to do and is still waiting on, by slot
/// (lock and unlock share one). Follows each request until the bike confirms it.
class BikeControl extends Notifier<Map<String, BikeCommand>> {
  static const _every = Duration(seconds: 2), _giveUp = Duration(seconds: 150);

  @override
  Map<String, BikeCommand> build() => const {};

  static String slotOf(String kind) => kind == 'unlock' ? 'lock' : kind;

  /// Null when the bike did it; otherwise what to tell the rider.
  Future<String?> send(String kind, {int? value}) async {
    final slot = slotOf(kind);
    if (state.containsKey(slot)) return 'Your bike is still working on the last request.';
    final api = ref.read(apiClientProvider);
    state = {...state, slot: BikeCommand(id: '', kind: kind, value: value)};
    final started = DateTime.now();
    try {
      var c = BikeCommand.fromJson(await api.post('/api/rider/commands', {'kind': kind, 'value': ?value}));
      while (c.state == CommandState.pending) {
        if (DateTime.now().difference(started) > _giveUp) return "Your bike didn't answer. Check it before you walk away.";
        state = {...state, slot: c};
        await Future<void>.delayed(_every);
        if (!ref.mounted) return null;
        try {
          c = BikeCommand.fromJson(await api.get('/api/rider/commands/${c.id}'));
        } on ApiException catch (e) {
          if (!e.isOffline) rethrow; // lost signal for a moment: keep asking
        }
      }
      if (c.state == CommandState.failed) return c.message ?? "That didn't work. Try again.";
      await _refresh();
      return null;
    } on ApiException catch (e) {
      return e.message;
    } finally {
      if (ref.mounted) state = {...state}..remove(slot);
    }
  }

  /// The new state is on screen before the button stops spinning.
  Future<void> _refresh() async {
    if (!ref.mounted) return;
    ref.invalidate(bikeStatusProvider);
    ref.invalidate(securityProvider);
    ref.invalidate(liveRideProvider);
    try {
      await ref.read(bikeStatusProvider.future).timeout(const Duration(seconds: 6));
    } catch (_) {}
  }
}

final bikeControlProvider = NotifierProvider<BikeControl, Map<String, BikeCommand>>(BikeControl.new);

/// Asks the bike, then says how it went. [done] is said once the bike has confirmed.
Future<void> commandBike(BuildContext context, WidgetRef ref, String kind, {int? value, required String done}) async {
  final messenger = ScaffoldMessenger.of(context);
  final problem = await ref.read(bikeControlProvider.notifier).send(kind, value: value);
  HapticFeedback.mediumImpact();
  messenger
    ..hideCurrentSnackBar()
    ..showSnackBar(SnackBar(content: Text(problem ?? done)));
}

/// Locks an unlocked bike, unlocks a locked one.
Future<void> toggleLock(BuildContext context, WidgetRef ref, {required bool locked}) =>
    commandBike(context, ref, locked ? 'unlock' : 'lock', done: locked ? 'Your bike is unlocked.' : 'Your bike is locked.');
