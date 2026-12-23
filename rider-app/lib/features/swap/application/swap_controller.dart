import 'dart:async';

import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../data/swap_models.dart';

class SwapView {
  const SwapView({this.swap, this.starting = false, this.error, this.needsMoney = false});
  final Swap? swap; // null while the rider is still scanning
  final bool starting;
  final String? error;

  /// The wallet can't cover this swap.
  final bool needsMoney;
}

/// Runs one swap at one station: start it with the scanned door code, then follow
/// the cabinet's progress every 1.5 s until it completes or fails.
class SwapController extends Notifier<SwapView> {
  SwapController(this.stationId);
  final String stationId;

  Timer? _poll;
  String? _idempotencyKey;

  @override
  SwapView build() {
    ref.onDispose(() => _poll?.cancel());
    return const SwapView();
  }

  ApiClient get _api => ref.read(apiClientProvider);

  Future<void> start(String doorCode) async {
    if (state.starting) return;
    // Same key for retries of this attempt: the server makes sure one swap is created, once.
    _idempotencyKey ??= ApiClient.newIdempotencyKey();
    state = const SwapView(starting: true);
    try {
      final j = await _api.post('/api/rider/swaps', {'stationId': stationId, 'doorCode': doorCode.trim()}, idempotencyKey: _idempotencyKey);
      state = SwapView(swap: Swap.fromJson(j));
      _follow();
    } on ApiException catch (e) {
      state = SwapView(error: e.message, needsMoney: e.code == 'insufficient_funds');
    }
  }

  void _follow() {
    _poll?.cancel();
    _poll = Timer.periodic(const Duration(milliseconds: 1500), (_) async {
      final id = state.swap?.id;
      if (id == null) return;
      try {
        final s = Swap.fromJson(await _api.get('/api/rider/swaps/$id'));
        state = SwapView(swap: s);
        if (s.finished) _poll?.cancel();
      } on ApiException {
        // Keep the last known step on screen; the cabinet finishes the swap even if
        // the phone loses signal, and the next successful poll catches up.
      }
    });
  }

  /// Back to scanning, e.g. after "Door didn't open".
  void reset() {
    _poll?.cancel();
    _idempotencyKey = null;
    state = const SwapView();
  }
}

final swapControllerProvider = NotifierProvider.autoDispose.family<SwapController, SwapView, String>(SwapController.new);
