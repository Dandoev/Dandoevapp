import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/service_models.dart';

/// Four things to look at with the bike standing still.
class CheckScreen extends ConsumerStatefulWidget {
  const CheckScreen({super.key});
  @override
  ConsumerState<CheckScreen> createState() => _CheckScreenState();
}

class _CheckScreenState extends ConsumerState<CheckScreen> {
  static const _items = [
    ('tyres', 'Tyres', 'Press each one with your thumb. It should feel hard, with no cuts or nails.'),
    ('brakes', 'Brakes', 'Squeeze each brake and push the bike. It should not roll.'),
    ('lights', 'Lights', 'Switch them on. Front and back should both shine.'),
    ('chain', 'Chain', 'Turn the pedals backwards. It should run quietly without slipping.'),
  ];
  final _answers = <String, String>{};
  bool _busy = false;
  String? _error;

  Future<void> _save() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final bad = _answers.containsValue('problem');
    final messenger = ScaffoldMessenger.of(context);
    try {
      await ref.read(apiClientProvider).post('/api/rider/service/check', {'items': _answers});
      if (!mounted) return;
      ref.invalidate(serviceProvider);
      messenger.showSnackBar(SnackBar(content: Text(bad ? 'Saved. DandoEv has been told. Book a service before you ride far.' : 'Saved. Your bike looks good.')));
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
      appBar: AppBar(title: const Text('Bike inspection')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
        for (final (key, name, how) in _items) ...[
          InfoCard(
            padding: const EdgeInsets.all(18),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, style: AppText.heading),
              const SizedBox(height: 2),
              Text(how, style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
              const SizedBox(height: 14),
              Row(children: [
                Expanded(child: _Answer('Good', Icons.check_rounded, c.pos, c.posTint, _answers[key] == 'ok', () => setState(() => _answers[key] = 'ok'))),
                const SizedBox(width: 8),
                Expanded(child: _Answer('Problem', Icons.priority_high_rounded, c.crit, c.critTint, _answers[key] == 'problem', () => setState(() => _answers[key] = 'problem'))),
              ]),
            ]),
          ),
          const SizedBox(height: 12),
        ],
        if (_answers['brakes'] == 'problem') ...[
          Text('Don’t ride with a brake that doesn’t hold. Call DandoEv or book a service.', style: AppText.row.copyWith(color: c.crit)),
          const SizedBox(height: 12),
        ],
        if (_error != null) ...[Text(_error!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit)), const SizedBox(height: 12)],
        AppButton('Save check', loading: _busy, onPressed: _answers.length == _items.length ? _save : null),
      ]),
    );
  }
}

class _Answer extends StatelessWidget {
  const _Answer(this.label, this.icon, this.color, this.tint, this.on, this.onTap);
  final String label;
  final IconData icon;
  final Color color, tint;
  final bool on;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Semantics(
      button: true,
      selected: on,
      child: Material(
        color: on ? tint : c.surface,
        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(AppRadius.field), side: BorderSide(color: on ? color : c.line)),
        clipBehavior: Clip.antiAlias,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 48),
            child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
              Icon(icon, size: 18, color: on ? color : c.caption),
              const SizedBox(width: 6),
              Flexible(child: Text(label, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: on ? color : c.ink))),
            ]),
          ),
        ),
      ),
    );
  }
}
