import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';

class PastSwap {
  PastSwap.fromJson(Map<String, dynamic> j)
      : number = j['number'] as String,
        station = j['stationName'] as String,
        at = DateTime.parse(j['at'] as String),
        returned = j['returnedChargePercent'] as int?,
        collected = j['newChargePercent'] as int?,
        charged = (j['charged'] as num?) ?? 0,
        owed = (j['owed'] as num?) ?? 0;
  final String number, station;
  final DateTime at;
  final int? returned, collected;
  final num charged, owed;
}

final pastSwapsProvider = FutureProvider.autoDispose<List<PastSwap>>((ref) async {
  final j = await ref.watch(apiClientProvider).get('/api/rider/swaps');
  return (j['swaps'] as List).map((s) => PastSwap.fromJson(s as Map<String, dynamic>)).toList();
});

class SwapHistoryScreen extends ConsumerWidget {
  const SwapHistoryScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final swaps = ref.watch(pastSwapsProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Battery swaps')),
      body: switch (swaps) {
        AsyncData(:final value) when value.isEmpty => const StateMessage(icon: Icons.bolt_rounded, title: 'No swaps yet', body: 'Each battery you swap shows here with its receipt.'),
        AsyncData(:final value) => ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
            InfoCard(
              padding: EdgeInsets.zero,
              child: Column(children: [
                for (final (i, s) in value.indexed)
                  PastSwapRow(s, first: i == 0),
              ]),
            ),
          ]),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your swaps", body: '$error', onRetry: () => ref.invalidate(pastSwapsProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

/// One past swap: where and when, the charge out and in, and what it cost.
class PastSwapRow extends StatelessWidget {
  const PastSwapRow(this.s, {super.key, this.first = false, this.receipt = true});
  final PastSwap s;
  final bool first, receipt;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 14),
      decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: c.lineSoft))),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(s.station, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            const SizedBox(height: 2),
            Text('${Fmt.dayTime(s.at)} · ${s.returned ?? '—'}% to ${s.collected ?? '—'}%', style: AppText.caption.copyWith(color: c.caption)),
            if (receipt) Text('Receipt ${s.number}', style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        const SizedBox(width: 12),
        Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
          Text(s.owed > 0 ? Fmt.naira(s.owed) : s.charged > 0 ? Fmt.naira(s.charged) : 'Free', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
          if (s.owed > 0) Text('Not paid', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.crit)),
        ]),
      ]),
    );
  }
}
