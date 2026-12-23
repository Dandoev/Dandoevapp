import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../auth/application/auth_controller.dart';
import '../../bike/application/bike_providers.dart';

/// Account: the bound bike, support, sign out and delete account. Moving the account to another
/// bike or phone is done by DandoEv staff only (BRD REG-05).
class AccountScreen extends ConsumerWidget {
  const AccountScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final support = ref.watch(supportContactProvider);
    final bike = ref.watch(bikeStatusProvider).value;
    return Scaffold(
      appBar: AppBar(title: const Text('Account')),
      body: ListView(padding: const EdgeInsets.all(20), children: [
        if (bike != null)
          InfoCard(
            padding: const EdgeInsets.fromLTRB(18, 4, 18, 4),
            child: Column(children: [
              KeyValueRow('Bike', bike.displayName, first: true),
              KeyValueRow('Chassis', bike.chassis),
              KeyValueRow('Rider', bike.riderFirstName),
            ]),
          ),
        const SizedBox(height: 16),
        InfoCard(
          padding: EdgeInsets.zero,
          child: IconRow(icon: Icons.account_balance_wallet_rounded, title: 'Wallet', subtitle: 'Add money, withdraw and see your activity', onTap: () => context.push('/wallet')),
        ),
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
