import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_client.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../bike/application/bike_providers.dart';

class RiderAlert {
  RiderAlert.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        kind = j['kind'] as String,
        title = j['title'] as String,
        body = j['body'] as String,
        at = DateTime.parse(j['at'] as String),
        unread = (j['unread'] as bool?) ?? false,
        action = j['action'] as String?;
  final String id, kind, title, body;
  final DateTime at;
  final bool unread;
  final String? action; // "call_support" | "open_station:<id>" | "open_service" | "open_emergency"
}

final alertsProvider = FutureProvider.autoDispose<List<RiderAlert>>((ref) async {
  final j = await ref.watch(apiClientProvider).get('/api/rider/alerts');
  return (j['alerts'] as List).map((a) => RiderAlert.fromJson(a as Map<String, dynamic>)).toList();
});

/// Tells the server the rider has seen their alerts, which clears the dot on the Alerts tab.
/// The dots in the list stay until it next loads, so the rider can see which were new.
Future<void> markAlertsSeen(WidgetRef ref) async {
  try {
    await ref.read(apiClientProvider).post('/api/rider/alerts/read', const {});
    ref.invalidate(bikeStatusProvider);
  } on ApiException {
    // Tried again the next time they look.
  }
}

final _filterProvider = NotifierProvider.autoDispose<_AlertFilter, String>(_AlertFilter.new);

class _AlertFilter extends Notifier<String> {
  @override
  String build() => 'all';
  void set(String f) => state = f;
}

/// Screen 10: road, bike and swap alerts; readable at a glance, nothing to answer
/// while riding (BRD ROAD-04).
class AlertsScreen extends ConsumerStatefulWidget {
  const AlertsScreen({super.key});
  @override
  ConsumerState<AlertsScreen> createState() => _AlertsScreenState();
}

class _AlertsScreenState extends ConsumerState<AlertsScreen> {
  List<RiderAlert>? _seen;

  static const _groups = {'all': null, 'road': ['road'], 'bike': ['battery', 'security', 'service'], 'swaps': ['swap']};

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final f = ref.watch(_filterProvider);
    final alerts = ref.watch(alertsProvider);
    // This tab stays alive behind the others: only count alerts as seen while it's showing.
    final showing = TickerMode.valuesOf(context).enabled;
    if (showing && alerts.hasValue && !alerts.isLoading && alerts.requireValue.any((a) => a.unread) && !identical(_seen, alerts.value)) {
      _seen = alerts.value;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (context.mounted) markAlertsSeen(ref);
      });
    }
    return Scaffold(
      appBar: AppBar(title: Text('Alerts', style: AppText.title.copyWith(fontSize: 28)), centerTitle: false),
      body: Column(children: [
        SizedBox(
          height: 52,
          child: ListView(scrollDirection: Axis.horizontal, padding: const EdgeInsets.symmetric(horizontal: 20, vertical: 8), children: [
            for (final g in _groups.keys)
              Padding(
                padding: const EdgeInsets.only(right: 8),
                child: ChoiceChip(
                  label: Text(g[0].toUpperCase() + g.substring(1)),
                  selected: f == g,
                  showCheckmark: false,
                  onSelected: (_) => ref.read(_filterProvider.notifier).set(g),
                  selectedColor: c.ink,
                  backgroundColor: c.surface,
                  side: BorderSide(color: f == g ? c.ink : c.line),
                  labelStyle: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: f == g ? c.paper : c.ink),
                  shape: const StadiumBorder(),
                ),
              ),
          ]),
        ),
        Expanded(
          child: switch (alerts) {
            AsyncData(:final value) => _List(value.where((a) => _groups[f] == null || _groups[f]!.contains(a.kind)).toList()),
            AsyncError(:final error) => StateMessage(title: "Couldn't load alerts", body: error.toString(), onRetry: () => ref.invalidate(alertsProvider)),
            _ => const Center(child: CircularProgressIndicator()),
          },
        ),
      ]),
    );
  }
}

class _List extends ConsumerWidget {
  const _List(this.items);
  final List<RiderAlert> items;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    if (items.isEmpty) return const StateMessage(title: 'Nothing here', icon: Icons.notifications_none_rounded);
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 24), children: [
      InfoCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          for (final (i, a) in items.indexed)
            Enter(
              order: i,
              child: Container(
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(border: i == 0 ? null : Border(top: BorderSide(color: c.lineSoft))),
                child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  _Icon(a.kind),
                  const SizedBox(width: 14),
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Row(children: [
                        Expanded(child: Text(a.title, style: AppText.row.copyWith(fontWeight: a.unread ? FontWeight.w600 : FontWeight.w500))),
                        if (a.unread) Container(width: 8, height: 8, decoration: BoxDecoration(color: c.brandOnSurface, shape: BoxShape.circle)),
                      ]),
                      const SizedBox(height: 3),
                      Text(a.body, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
                      const SizedBox(height: 6),
                      Row(children: [
                        Text(Fmt.ago(a.at), style: AppText.caption.copyWith(fontSize: 12, color: c.caption)),
                        if (a.action != null) ...[
                          const SizedBox(width: 4),
                          TextButton(
                            style: TextButton.styleFrom(minimumSize: const Size(48, 44), padding: const EdgeInsets.symmetric(horizontal: 8)),
                            onPressed: () => switch (a.action) {
                              'call_support' => callSupport(context, ref),
                              'open_service' => context.push('/service'),
                              'open_emergency' => context.push('/emergency'),
                              _ => context.push('/station/${a.action!.split(':').last}'),
                            },
                            child: Text(switch (a.action) { 'call_support' => 'Call support', 'open_service' => 'See service', 'open_emergency' => 'Answer', _ => 'See station' },
                                style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.brandOnSurface)),
                          ),
                        ],
                      ]),
                    ]),
                  ),
                ]),
              ),
            ),
        ]),
      ),
    ]);
  }
}

class _Icon extends StatelessWidget {
  const _Icon(this.kind);
  final String kind;
  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final (icon, fg, bg) = switch (kind) {
      'road' => (Icons.water_rounded, c.warn, c.warnTint),
      'security' => (Icons.shield_outlined, c.crit, c.critTint),
      'battery' => (Icons.battery_alert_rounded, c.crit, c.critTint),
      'swap' => (Icons.bolt_rounded, c.brandOnSurface, c.tint),
      _ => (Icons.build_outlined, c.ink2, c.stone),
    };
    return Container(width: 40, height: 40, decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(12)), child: Icon(icon, size: 20, color: fg));
  }
}
