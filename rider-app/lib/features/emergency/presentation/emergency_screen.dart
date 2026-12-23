import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../../core/network/api_client.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../../bike/application/bike_providers.dart';
import '../data/emergency.dart';

/// Emergency: call 112, or send for help. Everything important is on the first screen, big,
/// and calling works with no internet.
class EmergencyScreen extends ConsumerStatefulWidget {
  const EmergencyScreen({super.key});
  @override
  ConsumerState<EmergencyScreen> createState() => _EmergencyScreenState();
}

class _EmergencyScreenState extends ConsumerState<EmergencyScreen> {
  static const _countFrom = 5;
  Timer? _timer;
  int? _left; // seconds before help is sent; null when not counting
  bool _busy = false;
  String? _error;
  ({double lat, double lng})? _at;

  @override
  void dispose() {
    _timer?.cancel();
    super.dispose();
  }

  void _start() {
    HapticFeedback.heavyImpact();
    setState(() {
      _left = _countFrom;
      _error = null;
    });
    // Look for the phone while counting, so sending isn't held up by it.
    final position = phonePosition();
    _timer = Timer.periodic(const Duration(seconds: 1), (t) {
      if (_left! > 1) return setState(() => _left = _left! - 1);
      t.cancel();
      setState(() => _left = null);
      _send(position);
    });
  }

  void _stop() {
    _timer?.cancel();
    setState(() => _left = null);
  }

  Future<void> _run(Future<void> Function() work, String failed) async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await work();
    } on ApiException catch (e) {
      if (mounted) setState(() => _error = e.isOffline ? failed : e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _send(Future<({double lat, double lng})?> position) => _run(() async {
        _at = await position;
        await ref.read(emergencyProvider.notifier).sendForHelp(_at);
        HapticFeedback.heavyImpact();
      }, 'No internet, so this wasn’t sent. Call instead, or text your contact below.');

  Future<void> _dial(String number) => launchUrl(Uri(scheme: 'tel', path: number));

  /// With no internet, the phone's own text message still works.
  Future<void> _text(String phone) {
    final bike = ref.read(bikeStatusProvider).value;
    final lat = _at?.lat ?? bike?.lat, lng = _at?.lng ?? bike?.lng;
    final where = lat == null || lng == null ? '' : ' I am here: https://maps.google.com/?q=${lat.toStringAsFixed(5)},${lng.toStringAsFixed(5)}';
    return launchUrl(Uri.parse('sms:$phone?body=${Uri.encodeComponent('I need help.$where')}'));
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final info = ref.watch(emergencyProvider).value ?? const EmergencyInfo();
    final open = info.open;
    return Scaffold(
      appBar: AppBar(title: const Text('Emergency')),
      body: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 32), children: [
        if (open != null) ...[_OpenCard(open, info, busy: _busy, onOk: () => _run(ref.read(emergencyProvider.notifier).imOk, 'No internet. Try again, or call to say you’re OK.')), const SizedBox(height: 16)],
        _BigButton('Call 112', 'Police, ambulance and fire', Icons.call_rounded, onTap: () => _dial('112')),
        const SizedBox(height: 12),
        InfoCard(
          padding: const EdgeInsets.all(18),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(_left != null ? 'Sending in $_left' : 'Send for help', style: AppText.heading),
            const SizedBox(height: 2),
            Text(
              info.hasContact
                  ? 'We text ${info.contactName} and the DandoEv team where you are.'
                  : 'We text the DandoEv team where you are. Add a contact below and we’ll text them too.',
              style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
            ),
            const SizedBox(height: 14),
            if (_left != null)
              AppButton('Cancel', kind: AppButtonKind.secondary, onPressed: _stop)
            else
              AppButton(open?.status == 'active' ? 'Send again' : 'Send for help', icon: Icons.sos_rounded, loading: _busy, onPressed: _start),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Semantics(liveRegion: true, child: Text(_error!, style: AppText.caption.copyWith(fontSize: 14, color: c.crit))),
              if (info.hasContact) ...[const SizedBox(height: 10), AppButton('Text ${info.contactName}', kind: AppButtonKind.secondary, icon: Icons.sms_outlined, onPressed: () => _text(info.contactPhone!))],
            ],
          ]),
        ),
        const SizedBox(height: 12),
        InfoCard(
          padding: EdgeInsets.zero,
          child: Column(children: [
            IconRow(icon: Icons.support_agent_rounded, title: 'Call DandoEv', subtitle: 'For the bike, or if you’re stranded', onTap: () => callSupport(context, ref)),
            if (info.hasContact) IconRow(divider: true, icon: Icons.person_outline_rounded, title: 'Call ${info.contactName}', subtitle: info.contactPhone, onTap: () => _dial(info.contactPhone!)),
          ]),
        ),
        const SizedBox(height: 24),
        Text('Emergency contact', style: AppText.heading),
        const SizedBox(height: 10),
        InfoCard(
          padding: EdgeInsets.zero,
          child: IconRow(
            icon: info.hasContact ? Icons.edit_outlined : Icons.person_add_alt_rounded,
            title: info.hasContact ? '${info.contactName} · ${info.contactPhone}' : 'Add someone you trust',
            subtitle: !info.hasContact
                ? 'We text them if you ask for help, or if you fall and don’t answer'
                : info.tellOnFall ? 'Also texted if you fall while riding and don’t answer' : 'Texted only when you ask for help',
            onTap: () => context.push('/emergency/contact'),
          ),
        ),
      ]),
    );
  }
}

class _OpenCard extends StatelessWidget {
  const _OpenCard(this.e, this.info, {required this.busy, required this.onOk});
  final OpenEmergency e;
  final EmergencyInfo info;
  final bool busy;
  final VoidCallback onOk;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final contact = info.contactName ?? 'your contact';
    final at = Fmt.time(e.at);
    return InfoCard(
      radius: AppRadius.hero,
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Text(e.asking ? 'Are you OK?' : 'Your request is in', style: AppText.title.copyWith(fontSize: 24, color: c.crit)),
        const SizedBox(height: 4),
        Text(
          e.asking
              ? 'Your bike fell at ${Fmt.time(e.at)}. If you don’t answer, we send for help about 2 minutes after the fall.'
              : [
                  if (e.contactTold && e.teamTold)
                    'We texted $contact and the DandoEv team at $at.'
                  else if (e.contactTold)
                    'We texted $contact at $at, and it’s logged for the DandoEv team.'
                  else
                    e.teamTold ? 'We texted the DandoEv team at $at.' : 'It’s logged for the DandoEv team.',
                  if (!e.contactTold && info.hasContact && (e.source != 'fall' || info.tellOnFall))
                    'The text to $contact didn’t go. Call them, or call 112.'
                  else
                    'If you’re hurt, call 112 now.',
                ].join(' '),
          style: AppText.body.copyWith(fontSize: 15, color: c.ink2),
        ),
        const SizedBox(height: 16),
        AppButton('I’m OK', icon: Icons.check_rounded, loading: busy, onPressed: onOk),
      ]),
    );
  }
}

class _BigButton extends StatelessWidget {
  const _BigButton(this.label, this.sub, this.icon, {required this.onTap});
  final String label, sub;
  final IconData icon;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) => Material(
        color: const Color(0xFFB83A27), // white text reads on it in light and dark
        borderRadius: BorderRadius.circular(AppRadius.hero),
        child: InkWell(
          borderRadius: BorderRadius.circular(AppRadius.hero),
          onTap: onTap,
          child: Padding(
            padding: const EdgeInsets.all(22),
            child: Row(children: [
              Icon(icon, size: 32, color: Colors.white),
              const SizedBox(width: 18),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(label, style: AppText.title.copyWith(fontSize: 24, color: Colors.white)),
                  Text(sub, style: AppText.caption.copyWith(fontSize: 14, color: Colors.white)),
                ]),
              ),
            ]),
          ),
        ),
      );
}
