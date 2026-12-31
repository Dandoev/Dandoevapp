import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/widgets/cards.dart';
import '../application/swap_controller.dart';
import '../data/swap_models.dart';

String doorName(int door) => door.toString().padLeft(2, '0');

/// A swap under way: tap to go on with it. Takes no space when there is none.
class ActiveSwapCard extends ConsumerWidget {
  const ActiveSwapCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final s = ref.watch(activeSwapProvider).value;
    if (s == null || s.finished) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: InfoCard(
        padding: EdgeInsets.zero,
        child: IconRow(
          icon: Icons.bolt_rounded,
          tileColor: c.tint,
          iconColor: c.brandOnSurface,
          title: 'Swap in progress at ${s.stationName}',
          subtitle: switch (s.phase) {
            SwapPhase.returnDoorOpen => 'Put your battery in door ${doorName(s.returnDoor)}',
            SwapPhase.collectDoorOpen => 'Take your new battery from door ${doorName(s.collectDoor)}',
            _ => 'The cabinet is working. Tap to follow it.',
          },
          onTap: () => context.push('/swap/${s.stationId ?? 'active'}'),
        ),
      ),
    );
  }
}

/// For riders with an NFC card, at cabinets that read it. Off until staff turn it on: today's
/// cabinets take QR codes only.
class CardTapNote extends StatelessWidget {
  const CardTapNote({super.key});

  @override
  Widget build(BuildContext context) => const InfoCard(
        padding: EdgeInsets.zero,
        child: IconRow(
          icon: Icons.contactless_outlined,
          title: 'Or tap your DandoEv card',
          subtitle: 'Hold it to the reader on the cabinet and a door opens. It’s paid from your wallet.',
        ),
      );
}
