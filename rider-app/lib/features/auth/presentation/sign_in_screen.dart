import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/storage/drafts.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../../core/widgets/enter.dart';
import '../../../core/widgets/scan_sheet.dart';
import '../application/auth_controller.dart';

/// Screen 1: sign in with the bike's chassis number (BRD REG-01, REG-02), or the phone
/// number on the account.
class SignInScreen extends ConsumerStatefulWidget {
  const SignInScreen({super.key});
  @override
  ConsumerState<SignInScreen> createState() => _SignInScreenState();
}

class _SignInScreenState extends ConsumerState<SignInScreen> {
  late final TextEditingController _chassis = TextEditingController(text: ref.read(draftsProvider).read('chassis') ?? '');
  final _phone = TextEditingController();
  bool _byPhone = false;
  bool _busy = false;
  String? _error;

  bool get _ready => _byPhone ? _phone.text.replaceAll(RegExp(r'\D'), '').length >= 10 : _chassis.text.trim().length >= 8;

  @override
  void dispose() {
    _chassis.dispose();
    _phone.dispose();
    super.dispose();
  }

  Future<void> _continue() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final auth = ref.read(authProvider.notifier);
      await (_byPhone ? auth.startWithPhone(_phone.text) : auth.start(_chassis.text));
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _scan() async {
    final v = await showScanSheet(context, title: 'Scan the chassis plate', hint: 'Point at the code on the plate under the seat.');
    if (v == null) return;
    _chassis.text = v.trim().toUpperCase();
    setState(() {});
    if (_ready) _continue();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final support = ref.watch(supportContactProvider);
    return Scaffold(
      body: SafeArea(
        // Fills the screen when it fits, scrolls when it doesn't (small phone, large text, keyboard).
        child: CustomScrollView(slivers: [SliverFillRemaining(hasScrollBody: false, child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 24, 24, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Enter(child: Row(children: [
              Container(
                width: 28,
                height: 28,
                decoration: BoxDecoration(color: c.brand, borderRadius: BorderRadius.circular(8)),
                child: const Center(child: Text('D', style: TextStyle(color: Colors.white, fontWeight: FontWeight.w700))),
              ),
              const SizedBox(width: 10),
              Text.rich(TextSpan(children: [
                const TextSpan(text: 'DandoEv '),
                TextSpan(text: 'Riders', style: TextStyle(color: c.caption, fontWeight: FontWeight.w500)),
              ]), style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
            ])),
            const SizedBox(height: 40),
            Enter(order: 1, child: Text(_byPhone ? 'Sign in with your phone' : 'Sign in with your bike', style: AppText.title)),
            const SizedBox(height: 12),
            Enter(
              order: 1,
              child: Text(
                _byPhone
                    ? "Enter the phone number on your DandoEv account. We'll text it a code."
                    : "Enter the chassis number of the bike DandoEv assigned to you. We'll text a code to the phone number we already have for you.",
                style: AppText.body.copyWith(color: c.ink2),
              ),
            ),
            const SizedBox(height: 28),
            Enter(
              order: 2,
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(_byPhone ? 'Phone number' : 'Chassis number', style: AppText.caption.copyWith(fontWeight: FontWeight.w600, color: c.ink)),
                const SizedBox(height: 8),
                if (_byPhone) TextField(
                  key: const ValueKey('phone'),
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  autofillHints: const [AutofillHints.telephoneNumber],
                  inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[0-9+ ]'))],
                  style: AppText.row.copyWith(fontSize: 18, letterSpacing: 0.6),
                  decoration: InputDecoration(hintText: '0803 000 0000', errorText: _error, errorMaxLines: 3),
                  onChanged: (_) => setState(() => _error = null),
                  onSubmitted: (_) => _ready ? _continue() : null,
                ) else TextField(
                  key: const ValueKey('chassis'),
                  controller: _chassis,
                  textCapitalization: TextCapitalization.characters,
                  autocorrect: false,
                  inputFormatters: [FilteringTextInputFormatter.allow(RegExp(r'[A-Za-z0-9]')), _Upper()],
                  style: AppText.row.copyWith(fontSize: 18, letterSpacing: 1.4),
                  decoration: InputDecoration(hintText: 'e.g. DEV24A0018732', errorText: _error, errorMaxLines: 3),
                  onChanged: (v) {
                    ref.read(draftsProvider).write('chassis', v);
                    setState(() => _error = null);
                  },
                  onSubmitted: (_) => _ready ? _continue() : null,
                ),
                const SizedBox(height: 4),
                TextButton(
                  onPressed: _busy ? null : () => setState(() {
                    _byPhone = !_byPhone;
                    _error = null;
                  }),
                  style: TextButton.styleFrom(padding: EdgeInsets.zero, minimumSize: const Size(48, 44)),
                  child: Text(_byPhone ? 'Use my chassis number' : 'Use my phone number instead', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.brandOnSurface)),
                ),
                const SizedBox(height: 4),
                if (!_byPhone) InfoCard(
                  padding: const EdgeInsets.all(16),
                  radius: 16,
                  child: Row(children: [
                    Icon(Icons.pedal_bike_rounded, size: 40, color: c.brandOnSurface),
                    const SizedBox(width: 16),
                    Expanded(
                      child: Text(
                        "It's stamped on the frame under the seat, and printed on your handover receipt.",
                        style: AppText.caption.copyWith(color: c.ink2),
                      ),
                    ),
                  ]),
                ),
              ]),
            ),
            const Spacer(),
            AppButton('Continue', onPressed: _ready ? _continue : null, loading: _busy),
            const SizedBox(height: 12),
            if (!_byPhone) AppButton('Scan the chassis plate instead', kind: AppButtonKind.secondary, icon: Icons.qr_code_scanner_rounded, onPressed: _busy ? null : _scan),
            const SizedBox(height: 12),
            if (support.hasPhone)
              Center(
                child: GestureDetector(
                  onTap: () => ref.read(supportContactProvider.notifier).call(),
                  child: Text.rich(
                    TextSpan(text: "Can't sign in? ", children: [
                      TextSpan(text: 'Call ${support.phone}', style: TextStyle(color: c.brandOnSurface, fontWeight: FontWeight.w600)),
                    ]),
                    style: AppText.caption.copyWith(color: c.caption),
                  ),
                ),
              ),
          ]),
        ))]),
      ),
    );
  }
}

class _Upper extends TextInputFormatter {
  @override
  TextEditingValue formatEditUpdate(TextEditingValue oldValue, TextEditingValue newValue) =>
      newValue.copyWith(text: newValue.text.toUpperCase());
}
