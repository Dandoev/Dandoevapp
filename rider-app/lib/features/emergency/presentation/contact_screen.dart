import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/emergency.dart';

/// Who DandoEv texts when the rider needs help.
class EmergencyContactScreen extends ConsumerStatefulWidget {
  const EmergencyContactScreen({super.key});
  @override
  ConsumerState<EmergencyContactScreen> createState() => _EmergencyContactScreenState();
}

class _EmergencyContactScreenState extends ConsumerState<EmergencyContactScreen> {
  final _name = TextEditingController(), _phone = TextEditingController();
  bool _onFall = true, _filled = false, _busy = false;
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _do(Future<void> Function(EmergencyController c) work, String done) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    final messenger = ScaffoldMessenger.of(context);
    try {
      await work(ref.read(emergencyProvider.notifier));
      messenger.showSnackBar(SnackBar(content: Text(done)));
      if (mounted) context.pop();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final info = ref.watch(emergencyProvider).value;
    if (info != null && !_filled) {
      _filled = true;
      _name.text = info.contactName ?? '';
      _phone.text = info.contactPhone ?? '';
      _onFall = info.tellOnFall;
    }
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency contact')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
        Text('Choose someone who answers their phone, and tell them you’ve added them.', style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
        const SizedBox(height: 20),
        Text('Name', style: AppText.caption.copyWith(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        TextField(key: const ValueKey('name'), controller: _name, textCapitalization: TextCapitalization.words, decoration: const InputDecoration(hintText: 'e.g. Bola')),
        const SizedBox(height: 16),
        Text('Phone number', style: AppText.caption.copyWith(fontWeight: FontWeight.w600)),
        const SizedBox(height: 8),
        TextField(
          key: const ValueKey('phone'),
          controller: _phone,
          keyboardType: TextInputType.phone,
          inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9+ ]'))],
          decoration: InputDecoration(hintText: '0803 000 0000', errorText: _error, errorMaxLines: 3),
        ),
        const SizedBox(height: 16),
        InfoCard(
          padding: const EdgeInsets.all(16),
          child: MergeSemantics(
            child: Row(children: [
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text('Text them if I fall', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                  Text('Only if the bike falls while you’re riding and you don’t answer within about 2 minutes.', style: AppText.caption.copyWith(color: c.caption)),
                ]),
              ),
              const SizedBox(width: 12),
              Switch(value: _onFall, onChanged: (v) => setState(() => _onFall = v)),
            ]),
          ),
        ),
        const SizedBox(height: 20),
        AppButton('Save', loading: _busy, onPressed: () => _do((x) => x.saveContact(_name.text.trim(), _phone.text.trim(), tellOnFall: _onFall), 'Contact saved.')),
        if (info?.hasContact ?? false) ...[
          const SizedBox(height: 8),
          AppButton('Remove contact', kind: AppButtonKind.quiet, onPressed: _busy ? null : () => _do((x) => x.removeContact(), 'Contact removed.')),
        ],
      ]),
    );
  }
}
