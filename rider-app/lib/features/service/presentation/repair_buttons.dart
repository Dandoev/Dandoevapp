import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/status_chip.dart';
import '../data/repair_models.dart';

/// "Report a fault" and "Find a service centre", side by side.
class RepairButtons extends StatelessWidget {
  const RepairButtons({super.key});

  @override
  Widget build(BuildContext context) => IntrinsicHeight(
        child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          Expanded(child: _Tile(Icons.build_circle_outlined, 'Report a fault', 'Send photos or a video', () => context.push('/service/fault'))),
          const SizedBox(width: 12),
          Expanded(child: _Tile(Icons.storefront_outlined, 'Find a service centre', 'Nearest one to you', () => context.push('/service/centres'))),
        ]),
      );
}

class _Tile extends StatelessWidget {
  const _Tile(this.icon, this.title, this.note, this.onTap);
  final IconData icon;
  final String title, note;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: true,
      child: InfoCard(
        padding: const EdgeInsets.all(16),
        onTap: onTap,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Icon(icon, size: 26, color: c.brandOnSurface),
          const SizedBox(height: 12),
          Text(title, style: AppText.row.copyWith(fontWeight: FontWeight.w600, height: 1.25)),
          const SizedBox(height: 2),
          Text(note, style: AppText.caption.copyWith(color: c.caption)),
        ]),
      ),
    );
  }
}

/// The rider's fault reports and DandoEv's answers. Nothing when there are none.
class FaultReports extends ConsumerWidget {
  const FaultReports({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final faults = ref.watch(faultsProvider).value ?? const [];
    if (faults.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 12),
      child: InfoCard(
        padding: EdgeInsets.zero,
        child: Column(children: [
          for (final (i, f) in faults.indexed)
            Container(
              padding: const EdgeInsets.all(16),
              decoration: BoxDecoration(border: i > 0 ? Border(top: BorderSide(color: c.lineSoft)) : null),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(f.title, style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                    if (f.reply != null) Text(f.reply!, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
                    const SizedBox(height: 2),
                    Text('You reported this ${Fmt.ago(f.at)}', style: AppText.caption.copyWith(color: c.caption)),
                  ]),
                ),
                const SizedBox(width: 12),
                switch (f.status) {
                  'looking' => const StatusChip('Working on it', tone: ChipTone.attention),
                  'fixed' => const StatusChip('Fixed', tone: ChipTone.good),
                  'closed' => const StatusChip('Closed'),
                  _ => const StatusChip('Sent'),
                },
              ]),
            ),
        ]),
      ),
    );
  }
}
