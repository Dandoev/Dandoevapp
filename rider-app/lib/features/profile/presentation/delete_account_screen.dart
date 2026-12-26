import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';

import '../../../core/network/api_client.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/utils/format.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/account_api.dart';

/// Delete account, as in the DandoEv app (App Store 5.1.1(v), Google Play account
/// deletion): the rider sends a request, staff check nothing is owed, then the
/// account is erased. Requests land in Admin → Account Deletions.
class DeleteAccountScreen extends ConsumerStatefulWidget {
  const DeleteAccountScreen({super.key});

  @override
  ConsumerState<DeleteAccountScreen> createState() => _DeleteAccountScreenState();
}

const _blockerText = {
  'OPEN_LOAN': 'Your bike plan is still running.',
  'OUTSTANDING_BALANCE': 'You have unpaid payments.',
  'DEFAULTED': 'Your plan is in default.',
  'RECOVERY_CASE': 'You have an open recovery case.',
  'WALLET_BALANCE': 'Your wallet still holds money that needs to be paid out.',
};

const _deleted = [
  'Your login: you will no longer be able to sign in to DandoEv or DandoEv Riders',
  'Your profile, contact, employment and bank details',
  'Your BVN, NIN and identity documents not linked to a plan',
  'Your alerts, notifications and sign-in sessions',
];

const _reasons = [
  "I don't need a bike any more",
  'I bought a bike elsewhere',
  'The payments are too high',
  'I had problems using the app',
  "I'm worried about my data or privacy",
  'I have another DandoEv account',
  'Something else',
];

class _DeleteAccountScreenState extends ConsumerState<DeleteAccountScreen> {
  final _note = TextEditingController();
  String _picked = '';
  bool _busy = false;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  /// Sent to staff as one line: the reason picked, then the rider's words.
  String? get _reason {
    final picked = _picked == 'Something else' ? '' : _picked;
    final joined = [picked, _note.text.trim()].where((s) => s.isNotEmpty).join(': ');
    return joined.isNotEmpty ? joined : (_picked.isNotEmpty ? _picked : null);
  }

  Future<void> _run(Future<String> Function() call, String title) async {
    setState(() => _busy = true);
    try {
      final message = await call();
      if (!mounted) return;
      ref.invalidate(deletionStatusProvider);
      await showDialog<void>(
        context: context,
        builder: (context) => AlertDialog(
          title: Text(title),
          content: Text(message),
          actions: [TextButton(onPressed: () => Navigator.pop(context), child: const Text('OK'))],
        ),
      );
    } on ApiException catch (e) {
      if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(e.message)));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _confirmRequest(int reviewDays) async {
    final c = context.colors;
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Delete your account?'),
        content: Text(
          'Your account will be permanently deleted within $reviewDays days, once our team confirms nothing is owed on your bike plan. This cannot be undone.',
        ),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('Cancel')),
          TextButton(onPressed: () => Navigator.pop(context, true), child: Text('Delete', style: TextStyle(color: c.crit, fontWeight: FontWeight.w600))),
        ],
      ),
    );
    if (yes == true) await _run(() => ref.read(accountApiProvider).requestDeletion(_reason), 'Request sent');
  }

  Future<void> _confirmCancel() async {
    final yes = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text('Cancel your request?'),
        content: const Text('Your account will be kept.'),
        actions: [
          TextButton(onPressed: () => Navigator.pop(context, false), child: const Text('No')),
          TextButton(onPressed: () => Navigator.pop(context, true), child: const Text('Yes, keep my account')),
        ],
      ),
    );
    if (yes == true) await _run(() => ref.read(accountApiProvider).cancelDeletion(), 'Request cancelled');
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final status = ref.watch(deletionStatusProvider);
    return Scaffold(
      appBar: AppBar(title: const Text('Delete account')),
      body: status.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => StateMessage(title: "Couldn't load your account", body: e.toString(), onRetry: () => ref.invalidate(deletionStatusProvider)),
        data: (s) {
          final request = s.request;
          if (request != null && request.pending) return _pending(c, request, s.reviewDays);
          return SafeArea(
            top: false,
            child: Column(children: [
              Expanded(
                child: ListView(padding: const EdgeInsets.fromLTRB(20, 8, 20, 20), children: [
                  if (request?.status == 'rejected')
                    _Banner(
                      color: c.critTint,
                      iconColor: c.crit,
                      icon: Icons.error_outline_rounded,
                      title: "Your last request wasn't approved",
                      body: '${request!.rejectionReason ?? 'Please call support for details.'} Once this is sorted you can send a new request.',
                    ),
                  if (s.blockers.isNotEmpty)
                    _Banner(
                      color: c.critTint,
                      iconColor: c.crit,
                      icon: Icons.lock_outline_rounded,
                      title: 'Before we can approve',
                      body:
                          '${s.blockers.map((b) => _blockerText[b] ?? 'Your account has an open item to resolve.').join(' ')} You can still send a request, but it can only be approved once these are resolved.',
                    ),
                  _Overline('How it works'),
                  InfoCard(
                    padding: const EdgeInsets.all(18),
                    child: Column(children: [
                      for (final (i, t) in [
                        'You send a deletion request.',
                        "We check nothing is owed on your bike plan and you're not in default.",
                        'Your account is deleted within ${s.reviewDays} days and we confirm by SMS or email.',
                      ].indexed)
                        Padding(
                          padding: EdgeInsets.only(top: i == 0 ? 0 : 12),
                          child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                            Container(
                              width: 22,
                              height: 22,
                              alignment: Alignment.center,
                              decoration: BoxDecoration(shape: BoxShape.circle, border: Border.all(color: c.line, width: 1.5)),
                              child: Text('${i + 1}', style: AppText.caption.copyWith(fontSize: 11, fontWeight: FontWeight.w600, color: c.ink)),
                            ),
                            const SizedBox(width: 12),
                            Expanded(child: Text(t, style: AppText.body.copyWith(fontSize: 14))),
                          ]),
                        ),
                    ]),
                  ),
                  _Overline('What gets deleted'),
                  for (final t in _deleted)
                    Padding(
                      padding: const EdgeInsets.fromLTRB(4, 0, 4, 8),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Padding(padding: const EdgeInsets.only(top: 2), child: Icon(Icons.close_rounded, size: 16, color: c.ink2)),
                        const SizedBox(width: 10),
                        Expanded(child: Text(t, style: AppText.caption.copyWith(fontSize: 13.5, color: c.ink2))),
                      ]),
                    ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(4, 4, 4, 0),
                    child: Text(
                      'Records of your bike, plan, payments and swaps are kept in de-identified form, as Nigerian financial record-keeping rules require.',
                      style: AppText.caption.copyWith(fontSize: 12.5, color: c.caption),
                    ),
                  ),
                  _Overline('Why are you leaving?'),
                  Wrap(spacing: 8, runSpacing: 8, children: [
                    for (final r in _reasons)
                      ChoiceChip(
                        label: Text(r),
                        selected: _picked == r,
                        showCheckmark: false,
                        onSelected: _busy ? null : (_) => setState(() => _picked = _picked == r ? '' : r),
                        selectedColor: c.tint,
                        backgroundColor: c.surface,
                        side: BorderSide(color: _picked == r ? c.brandOnSurface : c.line, width: _picked == r ? 1.5 : 1),
                        labelStyle: AppText.caption.copyWith(fontSize: 13.5, color: _picked == r ? c.brandOnSurface : c.ink, fontWeight: _picked == r ? FontWeight.w600 : FontWeight.w400),
                        shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(999)),
                      ),
                  ]),
                  const SizedBox(height: 12),
                  TextField(
                    controller: _note,
                    enabled: !_busy,
                    minLines: 3,
                    maxLines: 5,
                    maxLength: 1000,
                    decoration: InputDecoration(hintText: _picked == 'Something else' ? 'Tell us why' : 'Anything else you want to tell us (optional)'),
                  ),
                ]),
              ),
              Padding(
                padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
                child: Column(children: [
                  AppButton('Keep my account', onPressed: _busy ? null : () => context.pop()),
                  const SizedBox(height: 8),
                  AppButton('Request deletion', kind: AppButtonKind.quiet, loading: _busy, onPressed: _busy ? null : () => _confirmRequest(s.reviewDays)),
                ]),
              ),
            ]),
          );
        },
      ),
    );
  }

  Widget _pending(AppColors c, DeletionRequest request, int reviewDays) {
    final due = request.requestedAt.add(Duration(days: reviewDays));
    return SafeArea(
      top: false,
      child: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 24, 20, 20), children: [
            Container(
              width: 56,
              height: 56,
              decoration: BoxDecoration(color: c.warnTint, shape: BoxShape.circle),
              child: Icon(Icons.schedule_rounded, color: c.warn, size: 28),
            ),
            const SizedBox(height: 20),
            Text('Request under review', style: AppText.title.copyWith(fontSize: 26)),
            const SizedBox(height: 10),
            Text(
              "You asked us to delete your account on ${Fmt.day(request.requestedAt)}. We'll check your account and finish within $reviewDays days, then confirm by SMS or email.",
              style: AppText.body.copyWith(color: c.ink2),
            ),
            const SizedBox(height: 24),
            InfoCard(
              padding: const EdgeInsets.all(20),
              child: Column(children: [
                _Step('Request sent', Fmt.day(request.requestedAt), done: true),
                _Step('Account review', 'Checking nothing is owed', now: true),
                _Step('Deleted', 'By ${Fmt.day(due)}', last: true),
              ]),
            ),
            const SizedBox(height: 16),
            Text('You can keep using DandoEv Riders until then.', style: AppText.caption.copyWith(color: c.caption)),
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
          child: AppButton('Cancel deletion request', kind: AppButtonKind.secondary, loading: _busy, onPressed: _busy ? null : _confirmCancel),
        ),
      ]),
    );
  }
}

class _Overline extends StatelessWidget {
  const _Overline(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.fromLTRB(4, 22, 4, 10),
        child: Text(text.toUpperCase(), style: AppText.caption.copyWith(fontSize: 12, fontWeight: FontWeight.w600, letterSpacing: 0.6, color: context.colors.caption)),
      );
}

class _Banner extends StatelessWidget {
  const _Banner({required this.color, required this.iconColor, required this.icon, required this.title, required this.body});
  final Color color, iconColor;
  final IconData icon;
  final String title, body;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(color: color, borderRadius: BorderRadius.circular(AppRadius.card)),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Icon(icon, color: iconColor),
        const SizedBox(width: 12),
        Expanded(
          child: Text.rich(
            TextSpan(children: [TextSpan(text: '$title. ', style: TextStyle(fontWeight: FontWeight.w600, color: c.ink)), TextSpan(text: body)]),
            style: AppText.caption.copyWith(fontSize: 14, color: c.ink2),
          ),
        ),
      ]),
    );
  }
}

/// One step of the review timeline.
class _Step extends StatelessWidget {
  const _Step(this.title, this.subtitle, {this.done = false, this.now = false, this.last = false});
  final String title, subtitle;
  final bool done, now, last;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final dot = done ? c.pos : (now ? c.warn : c.line);
    return IntrinsicHeight(
      child: Row(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
        Column(children: [
          Container(
            width: 14,
            height: 14,
            margin: const EdgeInsets.only(top: 3),
            decoration: BoxDecoration(shape: BoxShape.circle, color: done || now ? dot : Colors.transparent, border: Border.all(color: dot, width: 2)),
          ),
          if (!last) Expanded(child: Container(width: 2, margin: const EdgeInsets.symmetric(vertical: 4), color: c.lineSoft)),
        ]),
        const SizedBox(width: 14),
        Expanded(
          child: Padding(
            padding: EdgeInsets.only(bottom: last ? 0 : 18),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(title, style: AppText.row.copyWith(fontWeight: FontWeight.w600, color: done || now ? c.ink : c.caption)),
              const SizedBox(height: 2),
              Text(subtitle, style: AppText.caption.copyWith(color: c.caption)),
            ]),
          ),
        ),
      ]),
    );
  }
}
