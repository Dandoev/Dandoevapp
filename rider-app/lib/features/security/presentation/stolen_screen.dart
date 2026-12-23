import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../bike/application/bike_providers.dart';
import '../data/bike_control.dart';

/// Says what will happen before it happens: only DandoEv can undo it.
class StolenScreen extends ConsumerStatefulWidget {
  const StolenScreen({super.key});
  @override
  ConsumerState<StolenScreen> createState() => _StolenScreenState();
}

class _StolenScreenState extends ConsumerState<StolenScreen> {
  final _note = TextEditingController();
  bool _busy = false;
  String? _error;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(apiClientProvider).post('/api/rider/security/stolen', {'note': _note.text.trim()});
      if (!mounted) return;
      ref.invalidate(securityProvider);
      ref.invalidate(bikeStatusProvider);
      messenger.showSnackBar(const SnackBar(content: Text('DandoEv has your report and is tracking the bike.')));
      context.pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      appBar: AppBar(title: const Text('Report bike stolen')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
        Text('What happens next', style: AppText.heading),
        const SizedBox(height: 10),
        const InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(icon: Icons.support_agent_rounded, title: 'Our team is alerted', subtitle: 'They see where the bike is and follow it'),
            IconRow(divider: true, icon: Icons.lock_rounded, title: 'The bike locks when it stops', subtitle: 'Never while someone is riding it'),
            IconRow(divider: true, icon: Icons.verified_user_outlined, title: 'Only DandoEv can unlock it', subtitle: 'Call us when you have it back'),
          ]),
        ),
        const SizedBox(height: 20),
        Text('Anything that helps (optional)', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
        const SizedBox(height: 8),
        TextField(controller: _note, maxLines: 3, maxLength: 300, decoration: const InputDecoration(hintText: 'Where and when you last had it')),
        Text('Don’t go after it yourself. If you are in danger, call 112.', style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
        if (_error != null) ...[const SizedBox(height: 12), Text(_error!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit))],
        const SizedBox(height: 20),
        AppButton('Report it stolen', loading: _busy, onPressed: _send),
      ]),
    );
  }
}
