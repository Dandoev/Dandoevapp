import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../bike/application/bike_providers.dart';
import '../../stations/application/station_providers.dart';
import '../../wallet/data/wallet_api.dart';
import '../data/swap_models.dart';
import '../presentation/swap_history_screen.dart' show pastSwapsProvider;

class SwapView {
  const SwapView({this.swap, this.starting = false, this.error, this.code});
  final Swap? swap; // null until the rider starts
  final bool starting;
  final String? error;

  /// Why it didn't start: insufficient_funds, too_far, other_station…
  final String? code;
}

/// The rider's swap under way, wherever it was started: this phone, before the app was
/// closed, or an NFC card tapped on the cabinet. Null when there is none.
final activeSwapProvider = FutureProvider.autoDispose<Swap?>((ref) async {
  final timer = Timer(const Duration(seconds: 15), ref.invalidateSelf);
  ref.onDispose(timer.cancel);
  final j = await ref.watch(apiClientProvider).get('/api/rider/swaps/active');
  return j['swap'] == null ? null : Swap.fromJson(j['swap'] as Map<String, dynamic>);
});

/// One swap at one station: starts it, or picks up the one already under way, then follows
/// the cabinet's progress every 1.5 s until it completes or fails.
class SwapController extends Notifier<SwapView> {
  SwapController(this.stationId);
  final String stationId;

  Timer? _poll;
  bool _asking = false;
  String? _idempotencyKey;

  @override
  SwapView build() {
    ref.onDispose(() => _poll?.cancel());
    Future.microtask(_resume);
    return const SwapView();
  }

  ApiClient get _api => ref.read(apiClientProvider);

  Future<void> _resume() async {
    try {
      final j = await _api.get('/api/rider/swaps/active');
      if (!ref.mounted || state.swap != null || j['swap'] == null) return;
      state = SwapView(swap: Swap.fromJson(j['swap'] as Map<String, dynamic>));
      _follow();
    } on ApiException {
      // Nothing to pick up, or offline: starting a swap will say so.
    }
  }

  /// [code]: scanned on the cabinet. It proves the rider is there.
  Future<void> start({String? code}) async {
    if (state.starting || state.swap != null) return;
    // Same key for retries of this attempt: the server makes sure one swap is created, once.
    _idempotencyKey ??= ApiClient.newIdempotencyKey();
    state = const SwapView(starting: true);
    try {
      final j = await _api.post('/api/rider/swaps', {'stationId': stationId, 'doorCode': ?code?.trim()}, idempotencyKey: _idempotencyKey);
      if (!ref.mounted) return;
      state = SwapView(swap: Swap.fromJson(j));
      _follow();
    } on ApiException catch (e) {
      if (!ref.mounted) return;
      state = SwapView(error: e.message, code: e.code);
      if (e.code == 'swap_in_progress') await _resume();
    }
  }

  void _follow() {
    _poll?.cancel();
    if (state.swap!.finished) return _finished();
    _poll = Timer.periodic(const Duration(milliseconds: 1500), (_) async {
      final id = state.swap?.id;
      if (id == null || _asking) return;
      _asking = true;
      try {
        final s = Swap.fromJson(await _api.get('/api/rider/swaps/$id'));
        if (!ref.mounted) return;
        state = SwapView(swap: s);
        if (s.finished) _finished();
      } on ApiException {
        // Keep the last known step on screen; the cabinet finishes the swap even if
        // the phone loses signal, and the next successful poll catches up.
      } finally {
        _asking = false;
      }
    });
  }

  /// The wallet, the bike's charge and the history all changed.
  void _finished() {
    _poll?.cancel();
    ref.invalidate(activeSwapProvider);
    ref.invalidate(walletSummaryProvider);
    ref.invalidate(bikeStatusProvider);
    ref.invalidate(stationListProvider);
    ref.invalidate(pastSwapsProvider);
  }

  /// Back to the start, e.g. after "The door didn't open".
  void reset() {
    _poll?.cancel();
    _idempotencyKey = null;
    state = const SwapView();
  }
}

final swapControllerProvider = NotifierProvider.autoDispose.family<SwapController, SwapView, String>(SwapController.new);
