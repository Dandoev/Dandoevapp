import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../data/bike_control.dart';
import '../data/security_models.dart';
import 'find_bike_sheet.dart';

/// Lock and unlock, the alarm, auto-lock, cards, alarm history and "reported stolen".
class SecurityScreen extends ConsumerWidget {
  const SecurityScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final s = ref.watch(securityProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Security')),
      body: switch (s) {
        _ when s.hasValue => RefreshIndicator(onRefresh: () => ref.refresh(securityProvider.future), child: _Body(s.requireValue)),
        AsyncError(:final error) => StateMessage(title: "Couldn't load your bike's security", body: '$error', onRetry: () => ref.invalidate(securityProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

String autoLockLabel(int min) => min == 0 ? 'Off' : 'After $min minutes parked';

class _Body extends ConsumerWidget {
  const _Body(this.s);
  final SecurityInfo s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    if (!s.hasDevice) {
      return ListView(children: const [
        StateMessage(icon: Icons.shield_outlined, title: 'No tracker on this bike', body: 'Locking, alarms and finding your bike need a DandoEv tracker. Call support to have one fitted.'),
      ]);
    }
    final alarmBusy = ref.watch(bikeControlProvider)['alarm'];
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      if (s.stolenAt != null) ...[_StolenBanner(s.stolenAt!), const SizedBox(height: 12)],
      Enter(child: _LockCard(s)),
      const SizedBox(height: 12),
      Enter(
        order: 1,
        child: InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(icon: Icons.location_searching_rounded, title: 'Find my bike', subtitle: 'Make it beep or get directions to it', onTap: () => showFindBike(context)),
            _SwitchRow(
              icon: Icons.notifications_active_outlined,
              title: 'Alarm sound',
              subtitle: 'The bike sounds when it is moved while locked. You get an alert either way.',
              value: alarmBusy != null ? alarmBusy.value == 1 : s.alarmOn,
              busy: alarmBusy != null,
              onChanged: (on) => commandBike(context, ref, 'alarm', value: on ? 1 : 0, done: on ? 'Alarm sound is on.' : 'Alarm sound is off.'),
            ),
            IconRow(divider: true, icon: Icons.timer_outlined, title: 'Lock itself when parked', subtitle: autoLockLabel(s.autoLockMin), onTap: () => _pickAutoLock(context, ref)),
          ]),
        ),
      ),
      const SizedBox(height: 24),
      Text('NFC cards', style: AppText.heading),
      const SizedBox(height: 10),
      InfoCard(
        padding: EdgeInsets.zero,
        child: s.cards.isEmpty
            ? IconRow(icon: Icons.credit_card_rounded, title: 'No cards yet', subtitle: s.cardTap ? 'DandoEv can give you a card that starts a battery swap, and unlocks your bike if it has a card reader.' : 'If your bike has a card reader, DandoEv can give you a card that unlocks it.')
            : Column(children: [
                for (final (i, card) in s.cards.indexed)
                  IconRow(
                    divider: i > 0,
                    icon: Icons.credit_card_rounded,
                    title: '${card.label} · ending ${card.ending}',
                    subtitle: card.lastUsedAt == null ? 'Not used yet' : 'Used ${Fmt.ago(card.lastUsedAt!)}',
                  ),
              ]),
      ),
      if (s.cards.isNotEmpty) ...[
        const SizedBox(height: 8),
        Text('${s.cardTap ? 'Tap your card on a swap cabinet to start a swap. ' : ''}Lost a card? Call support and we will stop it straight away.', style: AppText.caption.copyWith(color: c.caption)),
      ],
      const SizedBox(height: 24),
      Text('Alarm history', style: AppText.heading),
      const SizedBox(height: 10),
      InfoCard(
        padding: EdgeInsets.zero,
        child: s.alarms.isEmpty
            ? const IconRow(icon: Icons.check_rounded, title: 'No alarms', subtitle: 'If your bike is moved while locked, it shows here.')
            : Column(children: [for (final (i, a) in s.alarms.indexed) _AlarmRow(a, divider: i > 0)]),
      ),
      if (s.stolenAt == null) ...[
        const SizedBox(height: 28),
        AppButton('Report bike stolen', kind: AppButtonKind.secondary, icon: Icons.report_gmailerrorred_rounded, onPressed: () => context.push('/security/stolen')),
      ],
    ]);
  }

  Future<void> _pickAutoLock(BuildContext context, WidgetRef ref) async {
    final c = context.colors;
    final messenger = ScaffoldMessenger.of(context);
    final min = await showModalBottomSheet<int>(
      context: context,
      backgroundColor: c.surface,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (sheet) => SafeArea(
        child: SingleChildScrollView(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.start, children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(20, 0, 20, 12),
              child: Text('Your bike locks once it has stood still this long. You unlock it in the app, so keep your phone with you.', style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
            ),
            for (final m in s.autoLockChoices)
              ListTile(
                contentPadding: const EdgeInsets.symmetric(horizontal: 20),
                title: Text(autoLockLabel(m), style: AppText.row),
                trailing: m == s.autoLockMin ? Icon(Icons.check_rounded, color: c.brandOnSurface) : null,
                onTap: () => Navigator.pop(sheet, m),
              ),
          ]),
        ),
      ),
    );
    if (min == null || min == s.autoLockMin || !context.mounted) return;
    try {
      await ref.read(apiClientProvider).post('/api/rider/security/auto-lock', {'minutes': min});
      if (context.mounted) ref.invalidate(securityProvider);
      messenger.showSnackBar(SnackBar(content: Text(min == 0 ? 'Your bike won’t lock itself.' : 'Your bike locks itself after $min minutes parked.')));
    } on ApiException catch (e) {
      messenger.showSnackBar(SnackBar(content: Text(e.message)));
    }
  }
}

class _LockCard extends ConsumerWidget {
  const _LockCard(this.s);
  final SecurityInfo s;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final busy = ref.watch(bikeControlProvider)['lock'];
    final who = switch (s.lockedBy) {
      'staff' => 'Locked by DandoEv',
      'rider' => 'Locked by you',
      'auto' => 'Locked itself while parked',
      _ => 'The motor is off and the alarm is watching',
    };
    final title = busy != null ? (busy.kind == 'lock' ? 'Locking…' : 'Unlocking…') : s.locked ? 'Locked' : 'Unlocked';
    final sub = busy != null ? (busy.message ?? 'Waiting for your bike to confirm') : s.block?.message ?? (s.locked ? who : 'Ready to ride');
    return InfoCard(
      radius: AppRadius.hero,
      child: Column(children: [
        AnimatedContainer(
          duration: AppMotion.state,
          width: 88,
          height: 88,
          decoration: BoxDecoration(color: s.locked ? c.tint : c.stone, shape: BoxShape.circle),
          child: AnimatedSwitcher(
            duration: AppMotion.state,
            child: Icon(s.locked ? Icons.lock_rounded : Icons.lock_open_rounded, key: ValueKey(s.locked), size: 36, color: s.locked ? c.brandOnSurface : c.ink),
          ),
        ),
        const SizedBox(height: 16),
        Semantics(liveRegion: true, child: Text(title, style: AppText.title.copyWith(fontSize: 26))),
        const SizedBox(height: 4),
        Text(sub, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
        const SizedBox(height: 20),
        if (s.block?.code == 'staff_hold' || s.block?.code == 'lost')
          AppButton('Call support', icon: Icons.call_outlined, onPressed: () => callSupport(context, ref))
        else
          AppButton(
            s.locked ? 'Unlock' : 'Lock',
            icon: s.locked ? Icons.lock_open_rounded : Icons.lock_rounded,
            loading: busy != null,
            onPressed: s.block != null ? null : () => toggleLock(context, ref, locked: s.locked),
          ),
      ]),
    );
  }
}

class _StolenBanner extends ConsumerWidget {
  const _StolenBanner(this.at);
  final DateTime at;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    return InfoCard(
      padding: const EdgeInsets.all(18),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Reported stolen', style: AppText.heading.copyWith(color: c.crit)),
        const SizedBox(height: 4),
        Text('Reported ${Fmt.dayTime(at)}. DandoEv is tracking it, and it locks once it stops. If you have it back, call us and we will clear this.', style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
        const SizedBox(height: 14),
        AppButton('Call DandoEv', kind: AppButtonKind.secondary, icon: Icons.call_outlined, onPressed: () => callSupport(context, ref)),
      ]),
    );
  }
}

class _SwitchRow extends StatelessWidget {
  const _SwitchRow({required this.icon, required this.title, required this.subtitle, required this.value, required this.busy, required this.onChanged});
  final IconData icon;
  final String title, subtitle;
  final bool value, busy;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return MergeSemantics(
      child: InkWell(
        onTap: busy ? null : () => onChanged(!value),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(border: Border(top: BorderSide(color: c.lineSoft))),
          child: Row(children: [
            Container(width: 40, height: 40, decoration: BoxDecoration(color: c.stone, borderRadius: BorderRadius.circular(12)), child: Icon(icon, size: 20, color: c.ink)),
            const SizedBox(width: 14),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 2),
                Text(busy ? 'Waiting for your bike to confirm' : subtitle, style: AppText.caption.copyWith(color: c.caption)),
              ]),
            ),
            const SizedBox(width: 12),
            Switch(value: value, onChanged: busy ? null : onChanged),
          ]),
        ),
      ),
    );
  }
}

class _AlarmRow extends ConsumerStatefulWidget {
  const _AlarmRow(this.a, {required this.divider});
  final BikeAlarm a;
  final bool divider;
  @override
  ConsumerState<_AlarmRow> createState() => _AlarmRowState();
}

class _AlarmRowState extends ConsumerState<_AlarmRow> {
  bool _busy = false;

  Future<void> _dismiss() async {
    setState(() => _busy = true);
    try {
      await ref.read(apiClientProvider).post('/api/rider/security/alarms/${widget.a.id}/dismiss', const {});
      if (mounted) ref.invalidate(securityProvider);
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final a = widget.a;
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 12, 8, 12),
      constraints: const BoxConstraints(minHeight: 68),
      decoration: BoxDecoration(border: widget.divider ? Border(top: BorderSide(color: c.lineSoft)) : null),
      child: Row(children: [
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(a.title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            Text([Fmt.dayTime(a.at), if (a.falseAlarm) 'You said it was you'].join(' · '), style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        if (a.canDismiss)
          TextButton(
            onPressed: _busy ? null : _dismiss,
            style: TextButton.styleFrom(minimumSize: const Size(48, 44)),
            child: Text('It was me', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.brandOnSurface)),
          ),
      ]),
    );
  }
}
