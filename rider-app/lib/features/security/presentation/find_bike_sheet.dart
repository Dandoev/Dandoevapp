import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/directions.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../bike/application/bike_providers.dart';
import '../data/bike_control.dart';

/// Three ways to find the bike: make it beep, walk to it, or see it on the map.
Future<void> showFindBike(BuildContext context) => showModalBottomSheet<void>(
      context: context,
      backgroundColor: context.colors.surface,
      showDragHandle: true,
      isScrollControlled: true,
      builder: (_) => const _FindBike(),
    );

class _FindBike extends ConsumerStatefulWidget {
  const _FindBike();
  @override
  ConsumerState<_FindBike> createState() => _FindBikeState();
}

class _FindBikeState extends ConsumerState<_FindBike> {
  String? _result;

  Future<void> _beep() async {
    setState(() => _result = null);
    final problem = await ref.read(bikeControlProvider.notifier).send('locate');
    if (mounted) setState(() => _result = problem ?? 'Your bike beeped. Tap again if you missed it.');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final b = ref.watch(bikeStatusProvider).value;
    final beeping = ref.watch(bikeControlProvider).containsKey('locate');
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, mainAxisSize: MainAxisSize.min, children: [
          Text('Find your bike', style: AppText.title.copyWith(fontSize: 24)),
          const SizedBox(height: 6),
          Text(
            b?.lat == null ? "Your bike hasn't sent its position yet." : 'Its position is from ${Fmt.ago(b!.lastSeenAt)}.',
            style: AppText.body.copyWith(fontSize: 15, color: c.ink2),
          ),
          const SizedBox(height: 20),
          AppButton('Make it beep', icon: Icons.volume_up_rounded, loading: beeping, onPressed: _beep),
          if (_result != null) ...[
            const SizedBox(height: 10),
            Text(_result!, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
          ],
          const SizedBox(height: 10),
          AppButton('Directions to it', kind: AppButtonKind.secondary, icon: Icons.directions_rounded, onPressed: b?.lat == null ? null : () => openDirections(context, b!.lat!, b.lng!)),
          const SizedBox(height: 6),
          AppButton('Show it on the map', kind: AppButtonKind.quiet, onPressed: () {
            Navigator.of(context).pop();
            context.go('/map');
          }),
        ]),
      ),
    );
  }
}
