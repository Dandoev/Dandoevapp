import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/door_grid.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/scan_sheet.dart';
import '../../stations/application/station_providers.dart';
import '../../wallet/data/wallet_api.dart';
import '../application/swap_controller.dart';
import '../data/swap_models.dart';
import 'active_swap_card.dart' show CardTapNote, doorName;

/// One swap, start to finish: check the price, open a door, put the old battery in, take the
/// charged one, receipt. Every step shown is one the cabinet has reported.
class SwapScreen extends ConsumerWidget {
  const SwapScreen({super.key, required this.stationId, this.code});
  final String stationId;

  /// The code scanned on the cabinet, if the rider came from the scanner.
  final String? code;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final view = ref.watch(swapControllerProvider(stationId));
    final ctrl = ref.read(swapControllerProvider(stationId).notifier);
    final swap = view.swap;
    return Scaffold(
      appBar: AppBar(
        leading: IconButton(
          icon: const Icon(Icons.close_rounded),
          tooltip: 'Close',
          onPressed: () => context.canPop() ? context.pop() : context.go('/bike'),
        ),
        title: Text(swap?.stationName ?? 'Swap battery'),
      ),
      body: SafeArea(
        top: false,
        child: AnimatedSwitcher(
          duration: AppMotion.enter,
          switchInCurve: AppMotion.curve,
          child: KeyedSubtree(
            key: ValueKey(switch (swap?.phase) { null => 'start', SwapPhase.complete => 'done', SwapPhase.failed => 'failed', _ => 'live' }),
            child: switch (swap?.phase) {
              null => _Start(stationId: stationId, code: code, view: view, onStart: (c) => ctrl.start(code: c)),
              SwapPhase.complete => _Done(swap: swap!),
              SwapPhase.failed => _Failed(reason: swap!.failureReason, onRetry: ctrl.reset),
              _ => _Live(swap: swap!),
            },
          ),
        ),
      ),
    );
  }
}

/// A page with its main button kept at the bottom, scrolling when the text is large.
class _Page extends StatelessWidget {
  const _Page({required this.children, required this.actions});
  final List<Widget> children, actions;

  @override
  Widget build(BuildContext context) => Column(children: [
        Expanded(child: ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 20), children: children)),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 16),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: actions),
        ),
      ]);
}

/// Before anything opens: what it costs, from which wallet, and that the rider is there.
class _Start extends ConsumerWidget {
  const _Start({required this.stationId, required this.code, required this.view, required this.onStart});
  final String stationId;
  final String? code;
  final SwapView view;
  final void Function(String? code) onStart;

  Future<void> _scan(BuildContext context) async {
    final code = await showScanSheet(context, title: 'Scan the cabinet', hint: 'Hold your phone over the code on the swap cabinet.');
    if (code != null) onStart(code);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final station = ref.watch(stationProvider(stationId));
    final s = station.value;
    if (s == null) {
      return station.hasError
          ? Center(child: StateMessage(title: "Couldn't load the station", body: '${station.error}', onRetry: () => ref.invalidate(stationProvider(stationId))))
          : const Center(child: CircularProgressIndicator());
    }
    final balance = ref.watch(walletSummaryProvider).value?.balance;
    final price = s.yourPrice;
    final short = balance == null || price == null ? 0 : (price - balance).ceil();
    final needsMoney = short > 0 || view.code == 'insufficient_funds';
    // Scanning is how a swap starts. Without it, the bike's position has to show it's there.
    final mustScan = view.code == 'too_far' || view.code == 'other_station' || view.code == 'bad_code';
    return _Page(
      actions: needsMoney
          ? [AppButton(short > 0 ? 'Add ${Fmt.naira(short)}' : 'Add money', icon: Icons.add_rounded, onPressed: () => context.push('/wallet/top-up${short > 0 ? '?amount=${short < 100 ? 100 : short}' : ''}'))]
          : mustScan
              ? [AppButton('Scan the cabinet', icon: Icons.qr_code_scanner_rounded, loading: view.starting, onPressed: () => _scan(context))]
              : code != null
                  ? [AppButton('Open a door', loading: view.starting, onPressed: s.canSwap ? () => onStart(code) : null)]
                  : [
                      AppButton('Scan the cabinet', icon: Icons.qr_code_scanner_rounded, loading: view.starting, onPressed: s.canSwap ? () => _scan(context) : null),
                      const SizedBox(height: 4),
                      AppButton("Can't scan? Open a door", kind: AppButtonKind.quiet, onPressed: s.canSwap && !view.starting ? () => onStart(null) : null),
                    ],
      children: [
        Enter(child: Text('Are you at the cabinet?', style: AppText.title.copyWith(fontSize: 28))),
        const SizedBox(height: 8),
        Text(
          s.canSwap ? code != null ? 'A door opens for your battery as soon as you start. Stand at ${s.name} with your battery ready to come off.' : 'Scan the QR code on the cabinet at ${s.name} and a door opens for your battery. Have it ready to come off.' : '${s.name} can’t take a swap right now.',
          style: AppText.body.copyWith(fontSize: 15, color: c.ink2),
        ),
        const SizedBox(height: 20),
        Enter(
          order: 1,
          child: InfoCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 4),
            child: Column(children: [
              KeyValueRow('Batteries ready', '${s.ready}', first: true),
              KeyValueRow('Your battery', s.yourChargePercent == null ? 'Read by the cabinet' : '${s.yourChargePercent}%'),
              KeyValueRow('Price', price == null ? 'Set when you return it' : Fmt.naira(price)),
              if (balance != null) KeyValueRow('Your wallet', Fmt.naira(balance), valueColor: short > 0 ? c.crit : null),
            ]),
          ),
        ),
        const SizedBox(height: 12),
        Text('You pay once, after your new battery is out. If the cabinet reads a different charge, the price follows it.', style: AppText.caption.copyWith(color: c.caption)),
        if (view.error != null) ...[
          const SizedBox(height: 16),
          Semantics(
            liveRegion: true,
            child: Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(color: c.warnTint, borderRadius: BorderRadius.circular(AppRadius.button)),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.info_outline_rounded, size: 20, color: c.warn),
                const SizedBox(width: 12),
                Expanded(child: Text(view.error!, style: AppText.row.copyWith(fontWeight: FontWeight.w400))),
              ]),
            ),
          ),
        ],
        if (s.cardTap) ...[const SizedBox(height: 16), const CardTapNote()],
      ],
    );
  }
}

/// The swap under way: which door to use now, large, and the three steps under it.
class _Live extends ConsumerWidget {
  const _Live({required this.swap});
  final Swap swap;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final step = switch (swap.phase) { SwapPhase.checkingBattery => 1, SwapPhase.collectDoorOpen => 2, _ => 0 };
    final opening = swap.phase == SwapPhase.checkingDoor;
    final back = swap.returnDoor > 0 ? 'door ${doorName(swap.returnDoor)}' : 'the open door';
    final out = swap.collectDoor > 0 ? 'door ${doorName(swap.collectDoor)}' : 'the next door';
    return _Page(
      actions: [
        AppButton("A door won't open or close?", kind: AppButtonKind.quiet, onPressed: () => _doorHelp(context, ref)),
      ],
      children: [
        AnimatedSwitcher(
          duration: AppMotion.enter,
          switchInCurve: AppMotion.curve,
          layoutBuilder: (current, previous) => Stack(children: [...previous, ?current]),
          child: _Now(
            key: ValueKey(swap.phase),
            door: swap.phase == SwapPhase.returnDoorOpen ? swap.returnDoor : swap.phase == SwapPhase.collectDoorOpen ? swap.collectDoor : 0,
            doors: swap.doors,
            title: switch (swap.phase) {
              SwapPhase.checkingDoor => 'Opening a door',
              SwapPhase.returnDoorOpen => 'Put your battery in',
              SwapPhase.checkingBattery => 'Checking your battery',
              _ => 'Take your new battery',
            },
            body: switch (swap.phase) {
              SwapPhase.checkingDoor => 'This takes a few seconds.',
              SwapPhase.checkingBattery => 'The cabinet is reading it, then your charged one is released.',
              _ => null,
            },
          ),
        ),
        const SizedBox(height: 24),
        _Step(
          state: step > 0 ? _S.done : opening ? _S.next : _S.now,
          title: step > 0 ? 'Battery returned' : 'Return your battery to $back',
          points: const ['Slide it all the way in', 'Plug in the cable', 'Close the door until it clicks'],
        ),
        _Step(state: step > 1 ? _S.done : step == 1 ? _S.now : _S.next, title: step > 1 ? 'Battery checked' : 'The cabinet checks it'),
        _Step(
          state: step == 2 ? _S.now : _S.next,
          title: 'Take the charged one from $out',
          points: const ['Unplug it and lift it out', 'Close the door', 'Fit it to your bike'],
          last: true,
        ),
        const SizedBox(height: 8),
        Text('You can close the app: the swap carries on, and we’ll tell you when it’s done.', style: AppText.caption.copyWith(color: c.caption)),
      ],
    );
  }
}

Future<void> _doorHelp(BuildContext context, WidgetRef ref) {
  final support = ref.read(supportContactProvider);
  return showDialog<void>(
    context: context,
    builder: (context) => AlertDialog(
      title: const Text('Door problem?'),
      content: Text("Push the door firmly once. If it still doesn't move, call DandoEv${support.hasPhone ? ' on ${support.phone}' : ''}. You only pay when you have the new battery."),
      actions: [
        TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK')),
        if (support.hasPhone) TextButton(onPressed: () => ref.read(supportContactProvider.notifier).call(), child: const Text('Call')),
      ],
    ),
  );
}

/// The one thing to do now. Navy, like the bike's display, so it reads at arm's length outdoors.
class _Now extends StatelessWidget {
  const _Now({super.key, required this.door, required this.doors, required this.title, this.body});
  final int door, doors; // door 0: nothing for the rider to do at this moment
  final String title;
  final String? body;

  @override
  Widget build(BuildContext context) {
    const d = AppColors.display;
    return Semantics(
      liveRegion: true,
      container: true,
      label: door > 0 ? '$title. Door $door is open.' : '$title. ${body ?? ''}',
      excludeSemantics: true,
      child: Container(
        width: double.infinity,
        constraints: const BoxConstraints(minHeight: 196),
        padding: const EdgeInsets.all(22),
        decoration: BoxDecoration(color: d.paper, borderRadius: BorderRadius.circular(AppRadius.hero), border: Border.all(color: d.line)),
        child: Theme(
          data: AppTheme.display,
          child: door > 0
              ? Row(children: [
                  Expanded(
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      Text('Door', style: AppText.row.copyWith(color: d.caption)),
                      FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: Text(doorName(door), style: AppText.figure.copyWith(fontSize: 80, color: d.ink))),
                      const SizedBox(height: 10),
                      Text(title, style: AppText.heading.copyWith(fontSize: 18, color: d.ink)),
                    ]),
                  ),
                  const SizedBox(width: 20),
                  SizedBox(
                    width: 104,
                    child: DoorGrid(
                      numbered: true,
                      cellHeight: 26,
                      states: List.generate(doors, (i) => i + 1 == door ? DoorState.open : DoorState.ready),
                    ),
                  ),
                ])
              : Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
                  Text(title, style: AppText.title.copyWith(fontSize: 26, color: d.ink)),
                  if (body != null) ...[const SizedBox(height: 6), Text(body!, style: AppText.body.copyWith(fontSize: 15, color: d.ink2))],
                  const SizedBox(height: 20),
                  LinearProgressIndicator(minHeight: 3, color: d.brandOnSurface, backgroundColor: d.line, borderRadius: BorderRadius.circular(2)),
                ]),
        ),
      ),
    );
  }
}

enum _S { done, now, next }

class _Step extends StatelessWidget {
  const _Step({required this.state, required this.title, this.points = const [], this.last = false});
  final _S state;
  final String title;
  final List<String> points;
  final bool last;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final now = state == _S.now, done = state == _S.done;
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Column(children: [
          AnimatedContainer(
            duration: AppMotion.state,
            width: 22,
            height: 22,
            decoration: BoxDecoration(
              shape: BoxShape.circle,
              color: done ? c.pos : null,
              border: done ? null : Border.all(color: now ? c.brandOnSurface : c.line, width: now ? 6 : 2),
            ),
            child: done ? Icon(Icons.check_rounded, size: 15, color: c.surface) : null,
          ),
          if (!last) Expanded(child: Container(width: 2, margin: const EdgeInsets.symmetric(vertical: 4), color: done ? c.pos : c.line)),
        ]),
        const SizedBox(width: 14),
        Expanded(
          child: Padding(
            padding: const EdgeInsets.only(bottom: 20),
            child: AnimatedSize(
              duration: AppMotion.reduced(context) ? Duration.zero : AppMotion.enter,
              curve: AppMotion.curve,
              alignment: Alignment.topLeft,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: AppText.row.copyWith(fontSize: 16, fontWeight: now ? FontWeight.w600 : FontWeight.w500, color: now ? c.ink : c.ink2)),
                if (now)
                  for (final p in points)
                    Padding(padding: const EdgeInsets.only(top: 6), child: Text(p, style: AppText.body.copyWith(fontSize: 15, height: 1.35, color: c.ink2))),
              ]),
            ),
          ),
        ),
      ]),
    );
  }
}

class _Done extends StatelessWidget {
  const _Done({required this.swap});
  final Swap swap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final r = swap.receipt!;
    return _Page(
      actions: [
        if (r.owed > 0) ...[AppButton('Add ${Fmt.naira(r.owed)}', onPressed: () => context.push('/wallet/top-up?amount=${r.owed}')), const SizedBox(height: 4)],
        AppButton('Done', kind: r.owed > 0 ? AppButtonKind.quiet : AppButtonKind.primary, onPressed: () => context.go('/bike')),
      ],
      children: [
        const SizedBox(height: 8),
        Align(
          alignment: Alignment.centerLeft,
          child: Container(width: 52, height: 52, decoration: BoxDecoration(color: c.posTint, shape: BoxShape.circle), child: Icon(Icons.check_rounded, color: c.pos, size: 28)),
        ),
        const SizedBox(height: 18),
        Text('Your new battery is at ${r.newChargePercent}%', style: AppText.title.copyWith(fontSize: 28)),
        const SizedBox(height: 8),
        Text('Fit the battery and switch on. The app shows the new charge once your bike reports in.', style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
        const SizedBox(height: 24),
        Enter(
          child: InfoCard(
            padding: const EdgeInsets.symmetric(horizontal: 18, vertical: 4),
            child: Column(children: [
              KeyValueRow(r.owed > 0 ? 'Still to pay' : 'Paid from your wallet', r.owed > 0 ? Fmt.naira(r.owed) : r.charged > 0 ? Fmt.naira(r.charged) : 'Free', first: true, valueColor: r.owed > 0 ? c.crit : null),
              KeyValueRow('Battery returned at', '${r.returnedChargePercent}%'),
              KeyValueRow('Station', swap.stationName),
              KeyValueRow('Time', Fmt.dayTime(r.completedAt)),
              KeyValueRow('Receipt', r.number),
            ]),
          ),
        ),
      ],
    );
  }
}

class _Failed extends ConsumerWidget {
  const _Failed({required this.reason, required this.onRetry});
  final String? reason;
  final VoidCallback onRetry;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final support = ref.watch(supportContactProvider);
    return _Page(
      actions: [
        AppButton('Try again', onPressed: onRetry),
        if (support.hasPhone) ...[const SizedBox(height: 4), AppButton('Call ${support.phone}', kind: AppButtonKind.quiet, onPressed: () => ref.read(supportContactProvider.notifier).call())],
      ],
      children: [
        const SizedBox(height: 8),
        Align(
          alignment: Alignment.centerLeft,
          child: Container(width: 52, height: 52, decoration: BoxDecoration(color: c.critTint, shape: BoxShape.circle), child: Icon(Icons.priority_high_rounded, color: c.crit, size: 26)),
        ),
        const SizedBox(height: 18),
        Text("The swap didn't finish", style: AppText.title.copyWith(fontSize: 28)),
        const SizedBox(height: 8),
        Text(
          reason ?? "You haven't been charged. If your battery is still in the cabinet, call DandoEv and we'll sort it out.",
          style: AppText.body.copyWith(color: c.ink2),
        ),
      ],
    );
  }
}
