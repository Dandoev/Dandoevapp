import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../application/auth_controller.dart';

/// Shown instead of the app when too many plan payments are missed. They pay in the main DandoEv
/// app, which stays open to them; coming back here checks again. Emergency help always works.
class LockedOutScreen extends ConsumerStatefulWidget {
  const LockedOutScreen({super.key});
  @override
  ConsumerState<LockedOutScreen> createState() => _LockedOutScreenState();
}

class _LockedOutScreenState extends ConsumerState<LockedOutScreen> {
  late final AppLifecycleListener _app;
  bool _busy = false;
  String? _note;

  @override
  void initState() {
    super.initState();
    _app = AppLifecycleListener(onResume: () {
      // Not while they're on the emergency screen, which opens over this one.
      if (mounted && (ModalRoute.of(context)?.isCurrent ?? false)) _check(quiet: true);
    });
  }

  @override
  void dispose() {
    _app.dispose();
    super.dispose();
  }

  Future<void> _check({bool quiet = false}) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _note = null;
    });
    try {
      await ref.read(authProvider.notifier).recheckLock(); // the router then opens the app
    } on ApiException catch (e) {
      if (mounted && !quiet) setState(() => _note = e.code == 'payments_locked' ? 'Still locked. If you’ve just paid, wait a minute and check again.' : e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      body: SafeArea(
        child: ListView(padding: const EdgeInsets.fromLTRB(24, 40, 24, 24), children: [
          Align(
            alignment: Alignment.centerLeft,
            child: Container(
              width: 64,
              height: 64,
              decoration: BoxDecoration(color: c.tint, shape: BoxShape.circle),
              child: Icon(Icons.lock_outline_rounded, color: c.crit, size: 32),
            ),
          ),
          const SizedBox(height: 28),
          Text('Pay to open this app', style: AppText.title),
          const SizedBox(height: 12),
          Text(ref.watch(authProvider).lockedOut ?? '', style: AppText.body.copyWith(color: c.ink2)),
          const SizedBox(height: 28),
          AppButton('I’ve paid, check again', loading: _busy, onPressed: _check),
          if (_note != null) ...[
            const SizedBox(height: 10),
            Semantics(liveRegion: true, child: Text(_note!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit))),
          ],
          const SizedBox(height: 12),
          AppButton('Call DandoEv', kind: AppButtonKind.secondary, icon: Icons.call_rounded, onPressed: () => callSupport(context, ref)),
          const SizedBox(height: 12),
          AppButton('Emergency help', kind: AppButtonKind.secondary, icon: Icons.sos_rounded, onPressed: () => context.push('/emergency')),
          const SizedBox(height: 12),
          AppButton('Sign out', kind: AppButtonKind.quiet, onPressed: () => ref.read(authProvider.notifier).signOut()),
        ]),
      ),
    );
  }
}
