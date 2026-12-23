import 'dart:async';

import 'package:material_ui/material_ui.dart';
import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/enter.dart';
import '../application/auth_controller.dart';

/// Screen 2: the 6-digit code sent to the phone on file. A chassis number alone
/// never opens an account (BRD REG-02).
class VerifyScreen extends ConsumerStatefulWidget {
  const VerifyScreen({super.key});
  @override
  ConsumerState<VerifyScreen> createState() => _VerifyScreenState();
}

class _VerifyScreenState extends ConsumerState<VerifyScreen> {
  final _code = TextEditingController();
  final _focus = FocusNode();
  Timer? _timer;
  int _resendIn = 45;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _tick();
  }

  void _tick() {
    _timer?.cancel();
    _resendIn = 45;
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (_resendIn == 0) return t.cancel();
      setState(() => _resendIn--);
    });
  }

  @override
  void dispose() {
    _timer?.cancel();
    _code.dispose();
    _focus.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (_code.text.length != 6 || _busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await ref.read(authProvider.notifier).verify(_code.text);
    } on ApiException catch (e) {
      setState(() => _error = e.message);
      _code.clear();
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _resend() async {
    final AuthState(:chassis, :phone) = ref.read(authProvider);
    final auth = ref.read(authProvider.notifier);
    if (chassis == null && phone == null) return;
    try {
      await (phone != null ? auth.startWithPhone(phone) : auth.start(chassis!));
      _tick();
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final auth = ref.watch(authProvider);
    final code = _code.text;
    return Scaffold(
      appBar: AppBar(leading: BackButton(onPressed: () => ref.read(authProvider.notifier).restart())),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Enter(child: Text('Enter the code we sent', style: AppText.title)),
            const SizedBox(height: 12),
            Enter(
              child: Text.rich(
                TextSpan(text: auth.phone != null ? 'If a DandoEv bike is on ' : 'We texted a 6-digit code to ', children: [
                  TextSpan(text: auth.maskedPhone ?? 'your phone', style: TextStyle(color: c.ink, fontWeight: FontWeight.w600)),
                  TextSpan(text: auth.phone != null ? ', we just texted it a 6-digit code. No text? Go back and use your chassis number.' : ', the number on your DandoEv account.'),
                ]),
                style: AppText.body.copyWith(color: c.ink2),
              ),
            ),
            const SizedBox(height: 28),
            Enter(
              order: 1,
              child: GestureDetector(
                onTap: () => _focus.requestFocus(),
                child: Stack(children: [
                  Row(children: [
                    for (var i = 0; i < 6; i++) ...[
                      if (i > 0) const SizedBox(width: 8),
                      Expanded(
                        child: AnimatedContainer(
                          duration: AppMotion.state,
                          height: 60,
                          alignment: Alignment.center,
                          decoration: BoxDecoration(
                            color: c.surface,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(
                              color: _error != null ? c.crit : i == code.length ? c.brandOnSurface : c.line,
                              width: i == code.length ? 1.5 : 1,
                            ),
                          ),
                          child: Text(i < code.length ? code[i] : '', style: AppText.number.copyWith(fontSize: 26)),
                        ),
                      ),
                    ],
                  ]),
                  // The real input, invisible over the boxes: keeps paste and SMS autofill working.
                  Positioned.fill(
                    child: Opacity(
                      opacity: 0,
                      child: TextField(
                        controller: _code,
                        focusNode: _focus,
                        autofocus: true,
                        keyboardType: TextInputType.number,
                        autofillHints: const [AutofillHints.oneTimeCode],
                        inputFormatters: [FilteringTextInputFormatter.digitsOnly, LengthLimitingTextInputFormatter(6)],
                        onChanged: (v) {
                          setState(() => _error = null);
                          if (v.length == 6) _submit();
                        },
                      ),
                    ),
                  ),
                ]),
              ),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(_error!, style: AppText.caption.copyWith(color: c.crit)),
            ],
            const SizedBox(height: 18),
            Row(children: [
              Expanded(
                child: _resendIn > 0
                    ? Text('Resend in 0:${_resendIn.toString().padLeft(2, '0')}', style: AppText.caption.copyWith(color: c.caption))
                    : GestureDetector(
                        onTap: _resend,
                        child: Text('Send the code again', style: AppText.caption.copyWith(color: c.brandOnSurface, fontWeight: FontWeight.w600)),
                      ),
              ),
            ]),
            const Spacer(),
            Container(
              padding: const EdgeInsets.all(14),
              decoration: BoxDecoration(color: c.surface, borderRadius: BorderRadius.circular(16), border: Border.all(color: c.line)),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Icon(Icons.info_outline_rounded, size: 20, color: c.ink2),
                const SizedBox(width: 12),
                Expanded(
                  child: Text(
                    "Changed your number? Support can update it after checking it's you. A chassis number alone never opens an account.",
                    style: AppText.caption.copyWith(color: c.ink2),
                  ),
                ),
              ]),
            ),
            const SizedBox(height: 16),
            AppButton('Confirm', onPressed: code.length == 6 ? _submit : null, loading: _busy),
          ]),
        ),
      ),
    );
  }
}
