import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/door_grid.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/scan_sheet.dart';
import '../../../core/support/support_contact.dart';
import '../application/swap_controller.dart';
import '../data/swap_models.dart';

/// Screen 7: swap a battery in three steps, as the cabinet works (supplier video):
/// scan an empty door → put your battery in, plug in, close → take the charged one.
class SwapScreen extends ConsumerWidget {
  const SwapScreen({super.key, required this.stationId});
  final String stationId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final view = ref.watch(swapControllerProvider(stationId));
    final ctrl = ref.read(swapControllerProvider(stationId).notifier);
    final phase = view.swap?.phase;
    final scanning = view.swap == null;
    final bg = scanning ? c.scan : c.paper;
    final fg = scanning ? Colors.white : c.ink;

    final step = switch (phase) {
      null || SwapPhase.checkingDoor => 0,
      SwapPhase.returnDoorOpen || SwapPhase.checkingBattery => 1,
      SwapPhase.collectDoorOpen => 2,
      _ => 3,
    };

    return AnimatedTheme(
      data: Theme.of(context),
      child: Scaffold(
        backgroundColor: bg,
        appBar: AppBar(
          backgroundColor: bg,
          foregroundColor: fg,
          leading: IconButton(icon: const Icon(Icons.close_rounded), tooltip: 'Close', onPressed: () => context.pop()),
          title: _Progress(step: step, dark: scanning),
          titleSpacing: 0,
          actions: const [SizedBox(width: 56)],
        ),
        body: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(20, 12, 20, 20),
            child: AnimatedSwitcher(
              duration: AppMotion.enter,
              switchInCurve: AppMotion.curve,
              child: KeyedSubtree(
                key: ValueKey('${phase ?? 'scan'}-${view.starting}'),
                child: switch (phase) {
                  null => _Scan(starting: view.starting, error: view.error, needsMoney: view.needsMoney, onCode: ctrl.start),
                  SwapPhase.checkingDoor => const _Waiting('Opening a door', 'The cabinet is checking the door is free.'),
                  SwapPhase.returnDoorOpen => _Door(swap: view.swap!, returning: true),
                  SwapPhase.checkingBattery => const _Waiting('Checking your battery', 'The cabinet is reading your battery and reserving a charged one for you.'),
                  SwapPhase.collectDoorOpen => _Door(swap: view.swap!, returning: false),
                  SwapPhase.complete => _Done(swap: view.swap!),
                  SwapPhase.failed => _Failed(reason: view.swap!.failureReason, onRetry: ctrl.reset),
                },
              ),
            ),
          ),
        ),
      ),
    );
  }
}

class _Progress extends StatelessWidget {
  const _Progress({required this.step, required this.dark});
  final int step;
  final bool dark;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Row(children: [
      for (final (i, name) in ['Scan', 'Return', 'Collect'].indexed) ...[
        if (i > 0) const SizedBox(width: 6),
        Expanded(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            ClipRRect(
              borderRadius: BorderRadius.circular(2),
              child: LinearProgressIndicator(
                value: i < step ? 1 : i == step ? 0.5 : 0,
                minHeight: 4,
                color: dark ? const Color(0xFF9A9DF7) : c.brand,
                backgroundColor: dark ? const Color(0xFF34354F) : c.line,
              ),
            ),
            const SizedBox(height: 6),
            Text(name, style: AppText.caption.copyWith(fontSize: 11, fontWeight: FontWeight.w600, color: i <= step ? (dark ? Colors.white : c.ink) : (dark ? const Color(0xFF8C8DA6) : c.caption))),
          ]),
        ),
      ],
    ]);
  }
}

class _Scan extends StatelessWidget {
  const _Scan({required this.starting, required this.error, required this.needsMoney, required this.onCode});
  final bool starting, needsMoney;
  final String? error;
  final Future<void> Function(String) onCode;

  Future<void> _typeDoor(BuildContext context) async {
    final ctrl = TextEditingController();
    final v = await showDialog<String>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Door number'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          keyboardType: TextInputType.number,
          inputFormatters: [FilteringTextInputFormatter.digitsOnly],
          decoration: const InputDecoration(hintText: 'e.g. 05'),
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(context, ctrl.text), child: const Text('Open door')),
        ],
      ),
    );
    if (v != null && v.isNotEmpty) onCode('door:$v');
  }

  @override
  Widget build(BuildContext context) {
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('Scan an empty door', style: AppText.title.copyWith(color: Colors.white, fontSize: 28)),
      const SizedBox(height: 8),
      Text('Each door has a code on it. Pick one with no battery inside.', style: AppText.body.copyWith(fontSize: 15, color: const Color(0xFFB4B5C6))),
      if (error != null) ...[
        const SizedBox(height: 14),
        Text(error!, style: AppText.caption.copyWith(color: const Color(0xFFF5A193))),
        if (needsMoney)
          Align(
            alignment: Alignment.centerLeft,
            child: TextButton(
              onPressed: () => context.push('/wallet/top-up'),
              style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(48, 44)),
              child: Text('Add money by card or transfer', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: const Color(0xFFC9CAF5))),
            ),
          ),
      ],
      const Spacer(),
      Center(
        child: Container(
          width: 220,
          height: 220,
          decoration: BoxDecoration(border: Border.all(color: Colors.white, width: 3), borderRadius: BorderRadius.circular(24)),
          child: const Icon(Icons.qr_code_2_rounded, size: 80, color: Color(0xFF34354F)),
        ),
      ),
      const Spacer(),
      AppButton(
        'Scan door code',
        icon: Icons.qr_code_scanner_rounded,
        loading: starting,
        onPressed: () async {
          final code = await showScanSheet(context, title: 'Scan an empty door', hint: 'Hold the phone over the code on the door.');
          if (code != null) onCode(code);
        },
      ),
      const SizedBox(height: 6),
      TextButton(
        onPressed: starting ? null : () => _typeDoor(context),
        child: Text('Type the door number instead', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: const Color(0xFFC9CAF5))),
      ),
    ]);
  }
}

class _Waiting extends StatelessWidget {
  const _Waiting(this.title, this.body);
  final String title, body;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Center(
      child: Column(mainAxisSize: MainAxisSize.min, children: [
        SizedBox(width: 160, child: LinearProgressIndicator(minHeight: 3, color: c.brand, backgroundColor: c.line, borderRadius: BorderRadius.circular(2))),
        const SizedBox(height: 20),
        Text(title, style: AppText.heading.copyWith(fontSize: 20)),
        const SizedBox(height: 8),
        SizedBox(width: 280, child: Text(body, style: AppText.body.copyWith(fontSize: 15, color: c.ink2), textAlign: TextAlign.center)),
      ]),
    );
  }
}

class _Door extends ConsumerWidget {
  const _Door({required this.swap, required this.returning});
  final Swap swap;
  final bool returning;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final support = ref.watch(supportContactProvider);
    final door = returning ? swap.returnDoor : swap.collectDoor;
    final steps = returning
        ? const ['Slide your battery all the way in', 'Plug in the charging cable', 'Close the door firmly']
        : const ['Unplug the cable and lift the battery out', 'Close the door', 'Fit the battery to your bike'];
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      Text('DOOR ${door.toString().padLeft(2, '0')} IS OPEN', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, letterSpacing: 0.6, color: c.brandOnSurface)),
      const SizedBox(height: 6),
      Text(returning ? 'Put your battery in' : 'Take your new battery', style: AppText.title.copyWith(fontSize: 28)),
      const SizedBox(height: 20),
      Center(
        child: SizedBox(
          width: 220,
          child: InfoCard(
            padding: const EdgeInsets.all(14),
            radius: 18,
            child: DoorGrid(
              numbered: true,
              states: List.generate(swap.doors, (i) => i + 1 == door ? DoorState.open : DoorState.ready),
            ),
          ),
        ),
      ),
      const SizedBox(height: 24),
      for (final (i, s) in steps.indexed)
        Enter(
          order: i,
          child: Padding(
            padding: const EdgeInsets.only(bottom: 14),
            child: Row(children: [
              Container(
                width: 28,
                height: 28,
                alignment: Alignment.center,
                decoration: BoxDecoration(color: c.tint, shape: BoxShape.circle),
                child: Text('${i + 1}', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.brandOnSurface)),
              ),
              const SizedBox(width: 14),
              Expanded(child: Text(s, style: AppText.body)),
            ]),
          ),
        ),
      const Spacer(),
      Row(mainAxisAlignment: MainAxisAlignment.center, children: [
        SizedBox(width: 48, child: LinearProgressIndicator(minHeight: 3, color: c.brand, backgroundColor: c.line, borderRadius: BorderRadius.circular(2))),
        const SizedBox(width: 10),
        Text('Waiting for the door to close', style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
      ]),
      const SizedBox(height: 8),
      TextButton(
        onPressed: () => showDialog<void>(
          context: context,
          builder: (context) => AlertDialog(
            title: const Text('Door problem?'),
            content: Text("Call DandoEv${support.hasPhone ? ' on ${support.phone}' : ''}. You won't be charged for a swap that doesn't finish."),
            actions: [
              TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK')),
              if (support.hasPhone) TextButton(onPressed: () => ref.read(supportContactProvider.notifier).call(), child: const Text('Call')),
            ],
          ),
        ),
        child: Text("Door didn't open or won't close?", style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.brandOnSurface)),
      ),
    ]);
  }
}

class _Done extends StatelessWidget {
  const _Done({required this.swap});
  final Swap swap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final r = swap.receipt!;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 24),
      Align(
        alignment: Alignment.centerLeft,
        child: Container(width: 64, height: 64, decoration: BoxDecoration(color: c.posTint, shape: BoxShape.circle), child: Icon(Icons.check_rounded, color: c.pos, size: 32)),
      ),
      const SizedBox(height: 24),
      Text('Swap complete', style: AppText.title.copyWith(fontSize: 28)),
      const SizedBox(height: 8),
      Text('Fit the new battery and switch on. Your charge updates once the bike reports in.', style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
      const SizedBox(height: 24),
      InfoCard(
        padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
        child: Column(children: [
          KeyValueRow('New battery', '${r.newChargePercent}% charged', first: true),
          KeyValueRow('Charged to wallet', Fmt.naira(r.charged)),
          KeyValueRow('Battery returned at', '${r.returnedChargePercent}%'),
          KeyValueRow('Station', '${swap.stationName} · ${Fmt.dayTime(r.completedAt)}'),
          KeyValueRow('Receipt', r.number),
        ]),
      ),
      const Spacer(),
      AppButton('Done', onPressed: () => context.go('/bike')),
    ]);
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
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const Spacer(),
      Icon(Icons.error_outline_rounded, size: 40, color: c.crit),
      const SizedBox(height: 16),
      Text("The swap didn't finish", style: AppText.title.copyWith(fontSize: 26), textAlign: TextAlign.center),
      const SizedBox(height: 8),
      Text(
        reason ?? "You haven't been charged. If your battery is still in the cabinet, call DandoEv and we'll sort it out.",
        style: AppText.body.copyWith(fontSize: 15, color: c.ink2),
        textAlign: TextAlign.center,
      ),
      const Spacer(),
      AppButton('Try another door', onPressed: onRetry),
      const SizedBox(height: 8),
      if (support.hasPhone) AppButton('Call ${support.phone}', kind: AppButtonKind.quiet, onPressed: () => ref.read(supportContactProvider.notifier).call()),
    ]);
  }
}
