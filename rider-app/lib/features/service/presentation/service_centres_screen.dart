import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/directions.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/status_chip.dart';
import '../data/repair_models.dart';

/// Authorised repair centres, nearest first, with directions and a call button.
class ServiceCentresScreen extends ConsumerWidget {
  const ServiceCentresScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final list = ref.watch(serviceCentresProvider);
    final me = ref.watch(riderPositionProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Service centres')),
      body: switch (list) {
        _ when list.hasValue => RefreshIndicator(
            onRefresh: () {
              ref.invalidate(riderPositionProvider);
              return ref.refresh(serviceCentresProvider.future);
            },
            child: _List(nearestFirst(list.requireValue, me.value), finding: me.isLoading, fromPhone: me.value != null),
          ),
        AsyncError(:final error) => StateMessage(title: "Couldn't load the service centres", body: '$error', onRetry: () => ref.invalidate(serviceCentresProvider)),
        _ => const Center(child: CircularProgressIndicator()),
      },
    );
  }
}

class _List extends ConsumerWidget {
  const _List(this.centres, {required this.finding, required this.fromPhone});
  final List<(ServiceCentre, double?)> centres;
  final bool finding, fromPhone;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    if (centres.isEmpty) {
      return ListView(padding: const EdgeInsets.fromLTRB(20, 40, 20, 32), children: [
        const StateMessage(icon: Icons.storefront_outlined, title: 'No service centres listed yet', body: 'Call DandoEv and we’ll tell you where to take the bike.'),
        AppButton('Call DandoEv', icon: Icons.call_outlined, onPressed: () => callSupport(context, ref)),
      ]);
    }
    final known = centres.first.$2 != null;
    return ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
      Text(
        finding ? 'Finding the nearest to you…' : fromPhone ? 'Nearest to you first' : known ? 'Nearest to your bike first. Turn on location to measure from where you are.' : 'Turn on location to see which is nearest.',
        style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
      ),
      const SizedBox(height: 14),
      for (final (i, (centre, km)) in centres.indexed) ...[
        Enter(order: i.clamp(0, 4), child: CentreCard(centre, km, nearest: i == 0 && known && !finding && centres.length > 1)),
        const SizedBox(height: 12),
      ],
    ]);
  }
}

/// One centre: how far, when it opens, directions and a call button.
class CentreCard extends StatelessWidget {
  const CentreCard(this.s, this.km, {super.key, this.nearest = false});
  final ServiceCentre s;
  final double? km;
  final bool nearest;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final far = km == null ? null : '${km! < 10 ? km!.toStringAsFixed(1) : km!.round()} km';
    return InfoCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(s.name, style: AppText.heading)),
          if (far != null) ...[const SizedBox(width: 12), Text(far, style: AppText.number.copyWith(fontSize: 18))],
        ]),
        const SizedBox(height: 4),
        Text(s.address, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
        const SizedBox(height: 12),
        Wrap(spacing: 8, runSpacing: 8, children: [
          if (nearest) const StatusChip('Nearest'),
          StatusChip(s.open ? 'Open now' : 'Closed now', tone: s.open ? ChipTone.good : ChipTone.neutral, dot: true),
        ]),
        const SizedBox(height: 8),
        Text(s.hours, style: AppText.caption.copyWith(color: c.caption)),
        const SizedBox(height: 16),
        Row(children: [
          Expanded(child: AppButton('Directions', kind: nearest ? AppButtonKind.primary : AppButtonKind.secondary, onPressed: () => openDirections(context, s.lat, s.lng))),
          if (s.phone != null) ...[
            const SizedBox(width: 10),
            Expanded(child: AppButton('Call', kind: AppButtonKind.secondary, onPressed: () => _call(context, s.phone!))),
          ],
        ]),
      ]),
    );
  }

  static Future<void> _call(BuildContext context, String phone) async {
    final messenger = ScaffoldMessenger.of(context);
    var opened = false;
    try {
      opened = await launchUrl(Uri(scheme: 'tel', path: phone.replaceAll(RegExp(r'[^0-9+]'), '')));
    } catch (_) {}
    if (!opened) messenger.showSnackBar(SnackBar(content: Text('This phone can’t make the call. The number is $phone.')));
  }
}
