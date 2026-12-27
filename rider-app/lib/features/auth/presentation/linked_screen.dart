import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../bike/presentation/bike_3d.dart';
import '../application/auth_controller.dart';

/// Screen 3: "This is your bike", shown once after sign-in (BRD REG-04).
class LinkedScreen extends ConsumerWidget {
  const LinkedScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final c = context.colors;
    final bike = ref.watch(authProvider).bike;
    final model = bike == null ? null : Bike3DModel.of(bike.model);
    return Scaffold(
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 40, 24, 24),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              // Scrolls on short phones (e.g. 360x720) so nothing overflows; the button stays put.
              Expanded(
                child: SingleChildScrollView(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Align(
                        alignment: Alignment.centerLeft,
                        child: Enter(
                          child: Container(
                            width: 64,
                            height: 64,
                            decoration: BoxDecoration(color: c.posTint, shape: BoxShape.circle),
                            child: Icon(Icons.check_rounded, color: c.pos, size: 32),
                          ),
                        ),
                      ),
                      const SizedBox(height: 28),
                      Enter(order: 1, child: Text('This is your bike', style: AppText.title)),
                      const SizedBox(height: 12),
                      Enter(
                        order: 1,
                        child: Text("You'll stay signed in on this phone. Next time, just open the app.", style: AppText.body.copyWith(color: c.ink2)),
                      ),
                      const SizedBox(height: 24),
                      if (bike != null)
                        Enter(
                          order: 2,
                          child: InfoCard(
                            padding: const EdgeInsets.fromLTRB(20, 20, 20, 6),
                            child: Column(
                              children: [
                                if (model != null) ...[BikeShowcase(model, height: 200), const SizedBox(height: 12)],
                                Row(
                                  children: [
                                    if (model == null) ...[
                                      Container(
                                        width: 56,
                                        height: 56,
                                        decoration: BoxDecoration(color: c.tint, borderRadius: BorderRadius.circular(16)),
                                        child: Icon(Icons.pedal_bike_rounded, color: c.brandOnSurface, size: 30),
                                      ),
                                      const SizedBox(width: 16),
                                    ],
                                    Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Text('Your bike', style: AppText.caption.copyWith(color: c.caption)),
                                        Text(bike.model, style: AppText.heading.copyWith(fontSize: 20)),
                                      ],
                                    ),
                                  ],
                                ),
                                const SizedBox(height: 12),
                                KeyValueRow('Chassis', bike.chassis),
                                KeyValueRow('Rider', bike.riderFirstName),
                              ],
                            ),
                          ),
                        ),
                      const SizedBox(height: 24),
                      Enter(
                        order: 3,
                        child: Column(
                          children: const [
                            _Point(Icons.battery_5_bar_rounded, 'See your charge and range', 'any time, with how recent each reading is.'),
                            _Point(Icons.bolt_rounded, 'Swap at any DandoEv station.', 'Scan, return, collect: about a minute.'),
                            _Point(Icons.lock_outline_rounded, 'DandoEv looks after the lock.', "If your bike is locked when it shouldn't be, call support."),
                          ],
                        ),
                      ),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 16),
              AppButton('Go to my bike', onPressed: () => context.go('/bike')),
            ],
          ),
        ),
      ),
    );
  }
}

class _Point extends StatelessWidget {
  const _Point(this.icon, this.bold, this.rest);
  final IconData icon;
  final String bold, rest;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Padding(
      padding: const EdgeInsets.only(bottom: 16),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 22, color: c.brandOnSurface),
          const SizedBox(width: 14),
          Expanded(
            child: Text.rich(
              TextSpan(
                children: [
                  TextSpan(
                    text: '$bold ',
                    style: TextStyle(color: c.ink, fontWeight: FontWeight.w600),
                  ),
                  TextSpan(text: rest),
                ],
              ),
              style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
            ),
          ),
        ],
      ),
    );
  }
}
