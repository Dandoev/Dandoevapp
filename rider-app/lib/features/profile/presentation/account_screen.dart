import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/config/env.dart';
import '../../../core/settings/app_prefs.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../auth/application/auth_controller.dart';
import '../../bike/application/bike_providers.dart';
import '../../bike/presentation/bike_3d.dart';
import '../../bike/presentation/bike_photo.dart';
import 'rider_avatar.dart';

/// Light, dark, or whatever the phone is set to.
class _Appearance extends ConsumerWidget {
  const _Appearance();

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final now = ref.watch(themeChoiceProvider);
    return InfoCard(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 16),
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text('Appearance', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
        const SizedBox(height: 10),
        Row(children: [
          for (final (i, (mode, label)) in [(ThemeMode.system, 'Auto'), (ThemeMode.light, 'Light'), (ThemeMode.dark, 'Dark')].indexed) ...[
            if (i > 0) const SizedBox(width: 8),
            Expanded(
              child: Semantics(
                button: true,
                selected: now == mode,
                child: Material(
                  color: now == mode ? c.tint : c.surface,
                  shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.field), side: BorderSide(color: now == mode ? c.brandOnSurface : c.line)),
                  clipBehavior: Clip.antiAlias,
                  child: InkWell(
                    onTap: () => ref.read(themeChoiceProvider.notifier).set(mode),
                    child: Padding(
                      padding: const EdgeInsets.symmetric(vertical: 13),
                      child: Text(label, textAlign: TextAlign.center, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: now == mode ? c.brandOnSurface : c.ink)),
                    ),
                  ),
                ),
              ),
            ),
          ],
        ]),
      ]),
    );
  }
}

/// Account: the bound bike, support, sign out and delete account. Moving the account to another
/// bike or phone is done by DandoEv staff only (BRD REG-05).
/// Apple asks for the privacy policy inside the app too. It lives on the website, so it's always the current one.
Future<void> _openPrivacy(BuildContext context) async {
  var opened = false;
  try {
    opened = await launchUrl(Uri.parse('${Env.apiBaseUrl}/privacy'), mode: LaunchMode.inAppBrowserView);
  } catch (_) {}
  if (!opened && context.mounted) {
    ScaffoldMessenger.of(context).showSnackBar(const SnackBar(content: Text("We couldn't open the privacy policy. Please try again.")));
  }
}

class AccountScreen extends ConsumerWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final support = ref.watch(supportContactProvider);
    final bike = ref.watch(bikeStatusProvider).value;
    final model = bike == null ? null : Bike3DModel.of(bike.model);
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (bike != null) ...[
          Row(children: [
            RiderAvatar(bike.riderPhotoUrl, size: 64),
            const SizedBox(width: 14),
            Expanded(child: Text(bike.riderFirstName, style: AppText.title.copyWith(fontSize: 24))),
          ]),
          const SizedBox(height: 16),
          InfoCard(
            padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
            child: Column(children: [
              // A still picture: one turning bike at a time is enough.
              if (model != null)
                ExcludeSemantics(child: BikeStill(model, height: 150))
              else if (bike.photoUrl case final url?)
                Padding(padding: const EdgeInsets.symmetric(vertical: 12), child: BikePhotoCard(url, height: 150)),
              KeyValueRow('Bike', bike.displayName, first: true),
              KeyValueRow('Chassis', bike.chassis),
            ]),
          ),
        ],
        const SizedBox(height: 16),
        InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(icon: Icons.event_available_outlined, title: 'My plan', subtitle: 'What to pay next and what’s left', onTap: () => context.push('/plan')),
            IconRow(divider: true, icon: Icons.account_balance_wallet_rounded, title: 'Wallet', subtitle: 'Add money, withdraw and see your activity', onTap: () => context.push('/wallet')),
            IconRow(divider: true, icon: Icons.bolt_rounded, title: 'Battery swaps', subtitle: 'Past swaps and receipts', onTap: () => context.push('/swaps')),
            IconRow(divider: true, icon: Icons.sos_rounded, title: 'Emergency contact', subtitle: 'Who we text if you need help', onTap: () => context.push('/emergency/contact')),
          ]),
        ),
        const SizedBox(height: 16),
        const _Appearance(),
        const SizedBox(height: 16),
        InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(
              icon: Icons.support_agent_rounded,
              title: 'Call DandoEv support',
              subtitle: [if (support.hasPhone) support.phone else 'Number not available yet', if (support.hours.isNotEmpty) support.hours].join(' · '),
              onTap: support.hasPhone ? () => ref.read(supportContactProvider.notifier).call() : null,
            ),
            IconRow(divider: true, icon: Icons.phone_android_rounded, title: 'New phone or lost phone?', subtitle: 'Support moves your account after checking it\'s you'),
            IconRow(divider: true, icon: Icons.privacy_tip_outlined, title: 'Privacy policy', subtitle: 'What we collect and why', onTap: () => _openPrivacy(context)),
          ]),
        ),
        const SizedBox(height: 24),
        AppButton('Sign out', kind: AppButtonKind.secondary, onPressed: () => ref.read(authProvider.notifier).signOut()),
        const SizedBox(height: 12),
        Text('Signing out removes your session and drafts from this phone.', style: AppText.caption.copyWith(color: c.caption), textAlign: TextAlign.center),
        const SizedBox(height: 28),
        Center(
          child: TextButton(
            onPressed: () => context.push('/account/delete'),
            child: Text('Delete account', style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: c.crit)),
          ),
        ),
      ]),
    );
  }
}
