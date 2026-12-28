import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/status_chip.dart';
import '../../bike/application/bike_providers.dart';
import '../../bike/presentation/bike_panel.dart';
import '../data/repair_models.dart';
import '../data/service_models.dart';
import 'repair_buttons.dart';

/// How the bike is, when it's next due, and everything done to it so far.
class ServiceScreen extends ConsumerWidget {
  const ServiceScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(serviceProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Service & Maintenance')),
      body: switch (s) {
        _ when s.hasValue => RefreshIndicator(onRefresh: () {
            ref.invalidate(faultsProvider);
            return ref.refresh(serviceProvider.future);
          }, child: _Body(s.requireValue)),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your service details", body: '$error', onRetry: () => ref.invalidate(serviceProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _Body extends ConsumerWidget {
  const _Body(this.s);
  final ServiceInfo s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final bike = ref.watch(bikeStatusProvider).value;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      if (bike != null) ...[Enter(child: BikePanel(bike)), const SizedBox(height: 12)],
      Enter(child: _DueCard(s)),
      const SizedBox(height: 12),
      if (s.booking case final b?) _BookingCard(b) else AppButton('Book a service', icon: Icons.build_outlined, onPressed: () => context.push('/service/book')),
      const SizedBox(height: 12),
      const Enter(order: 1, child: RepairButtons()),
      const FaultReports(),
      const SizedBox(height: 24),
      Text('Bike condition', style: AppText.heading),
      const SizedBox(height: 10),
      Enter(
        order: 1,
        child: InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            _Condition('Motor', Icons.settings_outlined, first: true,
                state: s.faultCode != null ? 'problem' : s.motorReporting ? 'ok' : null,
                note: s.faultCode != null ? 'The bike reported fault ${s.faultCode}. Book a service or call DandoEv.' : s.motorReporting ? 'No fault reported by the bike' : 'The bike hasn’t reported yet'),
            for (final (key, name, icon) in _parts) _Condition(name, icon, state: s.checked[key], note: s.checkedAt == null ? 'Not checked yet' : 'You checked ${Fmt.ago(s.checkedAt!)}'),
          ]),
        ),
      ),
      const SizedBox(height: 8),
      Text('The bike can’t feel its own tyres, brakes, lights or chain. A one-minute check from you keeps them right.', style: AppText.caption.copyWith(color: c.caption)),
      const SizedBox(height: 12),
      AppButton('Start bike inspection', kind: AppButtonKind.secondary, icon: Icons.checklist_rounded, onPressed: () => context.push('/service/check')),
      const SizedBox(height: 24),
      Text('Service & Repair History', style: AppText.heading),
      const SizedBox(height: 10),
      InfoCard(
        padding: EdgeInsets.zero,
        child: s.history.isEmpty
            ? const IconRow(icon: Icons.history_rounded, title: 'No service records yet', subtitle: 'Work DandoEv does on your bike shows here, with the cost.')
            : Column(children: [for (final (i, h) in s.history.indexed) _HistoryRow(h, divider: i > 0)]),
      ),
    ]);
  }
}

const _parts = [
  ('tyres', 'Tyres', Icons.tire_repair_outlined),
  ('brakes', 'Brakes', Icons.do_not_disturb_on_outlined),
  ('lights', 'Lights', Icons.lightbulb_outline_rounded),
  ('chain', 'Chain', Icons.link_rounded),
];

class _DueCard extends StatelessWidget {
  const _DueCard(this.s);
  final ServiceInfo s;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final left = s.kmLeft;
    final (title, tone, label) = switch (s.due) {
      'due' => ('Service due now', ChipTone.critical, 'Due'),
      'soon' => ('Service due soon', ChipTone.attention, 'Soon'),
      _ => ('Next scheduled service', ChipTone.good, 'On track'),
    };
    return InfoCard(
      radius: AppRadius.hero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Expanded(child: Text(title, style: AppText.title.copyWith(fontSize: 22))),
          const SizedBox(width: 8),
          StatusChip(label, tone: tone),
        ]),
        const SizedBox(height: 6),
        Text(
          'Due at ${Fmt.km(s.nextKm)} or ${Fmt.day(s.nextOn)}, whichever comes first',
          style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
        ),
        if (left != null) ...[
          const SizedBox(height: 16),
          ClipRRect(
            borderRadius: BorderRadius.circular(4),
            child: LinearProgressIndicator(
              value: (1 - left / s.everyKm).clamp(0.0, 1.0),
              minHeight: 8,
              color: s.due == 'due' ? c.crit : s.due == 'soon' ? c.warn : c.brandOnSurface,
              backgroundColor: c.stone,
              semanticsLabel: 'Distance since the last service',
            ),
          ),
          const SizedBox(height: 8),
          Text(s.lastServiceAt == null ? 'No service recorded yet' : 'Last serviced ${Fmt.day(s.lastServiceAt!)}', style: AppText.caption.copyWith(color: c.caption)),
        ],
      ]),
    );
  }
}

class _BookingCard extends ConsumerStatefulWidget {
  const _BookingCard(this.b);
  final ServiceItem b;
  @override
  ConsumerState<_BookingCard> createState() => _BookingCardState();
}

class _BookingCardState extends ConsumerState<_BookingCard> {
  bool _busy = false;

  Future<void> _cancel() async {
    final messenger = ScaffoldMessenger.of(context);
    final sure = await showDialog<bool>(
      context: context,
      builder: (d) => AlertDialog(
        title: const Text('Cancel this service?'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(d, false), child: const Text('Keep it')),
          TextButton(onPressed: () => Navigator.pop(d, true), child: const Text('Cancel service')),
        ],
      ),
    );
    if (sure != true || !mounted) return;
    setState(() => _busy = true);
    try {
      await ref.read(apiClientProvider).delete('/api/rider/service/book');
      if (mounted) ref.invalidate(serviceProvider);
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final b = widget.b;
    final booked = b.status == 'booked' && b.scheduledAt != null;
    return InfoCard(
      padding: const EdgeInsets.fromLTRB(18, 16, 8, 8),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(booked ? 'Booked for ${Fmt.dayTime(b.scheduledAt!)}' : 'Service requested', style: AppText.heading),
        const SizedBox(height: 2),
        Text(
          booked ? '${b.type} at ${b.place ?? 'DandoEv'}' : '${b.type}${b.preferredOn == null ? '' : ', you asked for ${Fmt.day(b.preferredOn!)}'}. We’ll confirm a time.',
          style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
        ),
        Align(
          alignment: Alignment.centerRight,
          child: TextButton(onPressed: _busy ? null : _cancel, child: Text('Cancel', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.crit))),
        ),
      ]),
    );
  }
}

class _Condition extends StatelessWidget {
  const _Condition(this.name, this.icon, {required this.state, required this.note, this.first = false});
  final String name, note;
  final IconData icon;
  final String? state; // ok | problem | null = unknown
  final bool first;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(border: first ? null : Border(top: BorderSide(color: c.lineSoft))),
      child: Row(children: [
        Icon(icon, size: 22, color: c.ink2),
        const SizedBox(width: 14),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(name, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            Text(note, style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        const SizedBox(width: 12),
        switch (state) {
          'ok' => const StatusChip('Good', tone: ChipTone.good),
          'problem' => const StatusChip('Problem', tone: ChipTone.critical),
          _ => const StatusChip('Pending inspection'),
        },
      ]),
    );
  }
}

class _HistoryRow extends StatelessWidget {
  const _HistoryRow(this.h, {required this.divider});
  final ServiceItem h;
  final bool divider;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(border: divider ? Border(top: BorderSide(color: c.lineSoft)) : null),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(h.type, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            if (h.workDone != null) Text(h.workDone!, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
            const SizedBox(height: 2),
            Text([if (h.completedAt != null) Fmt.day(h.completedAt!), if (h.odometerKm != null) Fmt.km(h.odometerKm!)].join(' · '), style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        const SizedBox(width: 12),
        if (h.cost != null) Text(h.cost == 0 ? 'Free' : Fmt.naira(h.cost!), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
      ]),
    );
  }
}
