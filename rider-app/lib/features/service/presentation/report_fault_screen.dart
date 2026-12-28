import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:material_ui/material_ui.dart';

import '../../../core/network/api_client.dart';
import '../../../core/storage/drafts.dart';
import '../../../core/support/support_contact.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/cards.dart';
import '../data/repair_models.dart';

/// Report a mechanical or electrical fault, with photos or videos. The report goes first, then
/// each file, so a bad connection never loses the report itself.
class ReportFaultScreen extends ConsumerStatefulWidget {
  const ReportFaultScreen({super.key});
  @override
  ConsumerState<ReportFaultScreen> createState() => _ReportFaultScreenState();
}

class _ReportFaultScreenState extends ConsumerState<ReportFaultScreen> {
  static const _maxFiles = 5, _maxMb = 45;
  static const _draft = 'fault_note';

  late final _note = TextEditingController(text: ref.read(draftsProvider).read(_draft) ?? '');
  String? _area, _part;
  bool? _canRide;
  final _files = <FaultMedia>[]; // still to send
  String _key = ApiClient.newIdempotencyKey(); // the same for every try at this report
  String? _id; // set once the report is in
  String? _busy, _error;

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  bool get _needsNote => _area == 'unsure' || _part == 'other';
  bool get _ready => _area != null && (_area == 'unsure' || _part != null) && (!_needsNote || _note.text.trim().isNotEmpty) && _canRide != null;

  /// A changed report is a new one, not another try at the last.
  void _change(VoidCallback f) => setState(() {
        f();
        _key = ApiClient.newIdempotencyKey();
        _error = null;
      });

  Future<void> _add() async {
    FocusScope.of(context).unfocus();
    final from = await showModalBottomSheet<MediaFrom>(
      context: context,
      builder: (s) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          const SizedBox(height: 8),
          IconRow(icon: Icons.photo_camera_outlined, title: 'Take a photo', onTap: () => Navigator.pop(s, MediaFrom.camera)),
          IconRow(divider: true, icon: Icons.videocam_outlined, title: 'Record a video', subtitle: 'Up to 30 seconds', onTap: () => Navigator.pop(s, MediaFrom.video)),
          IconRow(divider: true, icon: Icons.photo_library_outlined, title: 'Choose from your phone', onTap: () => Navigator.pop(s, MediaFrom.library)),
        ]),
      ),
    );
    if (from == null || !mounted) return;
    try {
      final room = _maxFiles - _files.length;
      final picked = await ref.read(pickMediaProvider)(from, room);
      final fits = <FaultMedia>[];
      for (final m in picked.take(room)) {
        if (await m.file.length() <= _maxMb * 1024 * 1024) fits.add(m);
      }
      if (!mounted) return;
      setState(() {
        _files.addAll(fits);
        _error = picked.length > room
            ? 'You can add up to $_maxFiles photos and videos.'
            : fits.length < picked.length ? 'That video is too large. Record a shorter one, up to 30 seconds.' : null;
      });
    } on PlatformException catch (e) {
      if (!mounted) return;
      setState(() => _error = e.code.contains('denied') ? 'Allow DandoEv Riders to use your camera and photos in your phone’s settings.' : 'Couldn’t open your camera or photos. Please try again.');
    }
  }

  Future<void> _send() async {
    FocusScope.of(context).unfocus();
    final api = ref.read(apiClientProvider);
    setState(() {
      _busy = 'Sending your report…';
      _error = null;
    });
    try {
      if (_id == null) {
        final note = _note.text.trim();
        final r = await api.post('/api/rider/faults', {'area': _area, 'part': _part, 'note': note.isEmpty ? null : note, 'canRide': _canRide}, idempotencyKey: _key);
        _id = r['id'] as String;
        await ref.read(draftsProvider).clear(_draft);
      }
      final total = _files.length;
      while (_files.isNotEmpty) {
        final m = _files.first;
        final n = total - _files.length + 1;
        void show(int percent) {
          if (mounted) setState(() => _busy = 'Sending ${m.video ? 'video' : 'photo'} $n of $total · $percent%');
        }

        show(0);
        await api.upload('/api/rider/faults/$_id/files', m.file.openRead, await m.file.length(), onProgress: (p) => show((p * 100).floor()));
        _files.removeAt(0);
      }
    } on ApiException catch (e) {
      _error = e.message;
    } catch (_) {
      _error = 'Couldn’t read that file. Remove it and try again.';
    } finally {
      if (mounted) {
        ref.invalidate(faultsProvider);
        setState(() => _busy = null);
      }
    }
  }

  @override
  Widget build(BuildContext context) => PopScope(
        canPop: _busy == null, // leaving now would drop what is still being sent
        child: Scaffold(
          appBar: AppBar(title: Text(_id == null ? 'Report a fault' : '')),
          body: SafeArea(top: false, child: _id == null ? _form(context) : _sent(context)),
        ),
      );

  Widget _form(BuildContext context) {
    final c = context.colors;
    final parts = faultParts[_area] ?? const <String, String>{};
    return AbsorbPointer(
      absorbing: _busy != null,
      child: Column(children: [
        Expanded(
          child: ListView(padding: const EdgeInsets.fromLTRB(20, 4, 20, 20), children: [
            _Label('What kind of fault is it?'),
            _Choices(faultAreas, _area, (v) => _change(() {
                  if (v != _area) _part = null;
                  _area = v;
                })),
            if (parts.isNotEmpty) ...[
              const SizedBox(height: 24),
              _Label('Which part?'),
              _Choices(parts, _part, (v) => _change(() => _part = v)),
            ],
            const SizedBox(height: 24),
            _Label(_needsNote ? 'What is wrong?' : 'What is wrong? (optional)'),
            TextField(
              controller: _note,
              maxLines: 3,
              maxLength: 500,
              textCapitalization: TextCapitalization.sentences,
              decoration: const InputDecoration(hintText: 'e.g. The front brake squeals and stops slowly'),
              onChanged: (v) {
                ref.read(draftsProvider).write(_draft, v);
                _change(() {});
              },
            ),
            const SizedBox(height: 16),
            _Label('Photos and videos (optional)'),
            _MediaGrid(_files, onAdd: _files.length < _maxFiles ? _add : null, onRemove: (m) => setState(() => _files.remove(m))),
            const SizedBox(height: 24),
            _Label('Is it safe to ride?'),
            _Choices(const {'yes': 'Yes', 'no': 'No'}, _canRide == null ? null : _canRide! ? 'yes' : 'no', (v) => _change(() => _canRide = v == 'yes')),
            if (_canRide == false) ...[
              const SizedBox(height: 14),
              InfoCard(
                padding: EdgeInsets.zero,
                child: IconRow(icon: Icons.warning_amber_rounded, tileColor: c.critTint, iconColor: c.crit, title: 'Please don’t ride it', subtitle: 'Send this report, then call DandoEv for help.'),
              ),
            ],
          ]),
        ),
        Padding(
          padding: const EdgeInsets.fromLTRB(20, 8, 20, 16),
          child: Column(children: [
            if (_busy ?? _error case final t?) ...[
              Semantics(liveRegion: true, child: Text(t, textAlign: TextAlign.center, style: AppText.caption.copyWith(fontSize: 14, color: _busy == null ? c.crit : c.ink2))),
              const SizedBox(height: 10),
            ],
            AppButton('Send report', loading: _busy != null, onPressed: _ready ? _send : null),
          ]),
        ),
      ]),
    );
  }

  Widget _sent(BuildContext context) {
    final c = context.colors;
    final left = _files.length;
    final some = left == 1 ? '1 photo or video' : '$left photos and videos';
    return ListView(padding: const EdgeInsets.fromLTRB(20, 24, 20, 32), children: [
      Align(
        alignment: Alignment.centerLeft,
        child: Container(width: 64, height: 64, decoration: BoxDecoration(color: c.posTint, shape: BoxShape.circle), child: Icon(Icons.check_rounded, size: 32, color: c.pos)),
      ),
      const SizedBox(height: 24),
      Text('Report sent', style: AppText.title.copyWith(fontSize: 28)),
      const SizedBox(height: 8),
      Text(
        '${_canRide == false ? 'Please don’t ride the bike. Call DandoEv so we can help you now.' : 'DandoEv will look at it and answer you in the app.'} You can follow it under Service & Maintenance.',
        style: AppText.body.copyWith(fontSize: 15, color: c.ink2),
      ),
      const SizedBox(height: 24),
      if (left > 0) ...[
        InfoCard(
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(_busy ?? '$some didn’t send', style: AppText.heading),
            if (_busy == null) ...[
              const SizedBox(height: 4),
              Text(_error ?? 'Check your connection and try again.', style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
            ],
            const SizedBox(height: 14),
            _MediaGrid(_files, onRemove: _busy != null ? null : (m) => setState(() => _files.remove(m))),
            const SizedBox(height: 14),
            AppButton('Try again', loading: _busy != null, onPressed: _send),
          ]),
        ),
        const SizedBox(height: 16),
      ],
      if (_canRide == false) ...[
        AppButton('Call DandoEv', icon: Icons.call_outlined, onPressed: () => callSupport(context, ref)),
        const SizedBox(height: 10),
      ],
      AppButton('Find a service centre', kind: AppButtonKind.secondary, icon: Icons.storefront_outlined, onPressed: () => context.push('/service/centres')),
      const SizedBox(height: 10),
      AppButton('Done', kind: AppButtonKind.quiet, onPressed: _busy != null ? null : () => context.canPop() ? context.pop() : context.go('/bike')),
    ]);
  }
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;
  @override
  Widget build(BuildContext context) => Padding(padding: const EdgeInsets.only(bottom: 10), child: Text(text, style: AppText.heading));
}

class _Choices extends StatelessWidget {
  const _Choices(this.options, this.value, this.onPick);
  final Map<String, String> options;
  final String? value;
  final ValueChanged<String> onPick;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Wrap(spacing: 8, runSpacing: 4, children: [
      for (final o in options.entries)
        ChoiceChip(
          label: Text(o.value),
          selected: value == o.key,
          showCheckmark: false,
          onSelected: (_) => onPick(o.key),
          selectedColor: c.ink,
          backgroundColor: c.surface,
          side: BorderSide(color: value == o.key ? c.ink : c.line),
          labelStyle: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: value == o.key ? c.paper : c.ink),
          shape: const StadiumBorder(),
        ),
    ]);
  }
}

class _MediaGrid extends StatelessWidget {
  const _MediaGrid(this.files, {this.onAdd, this.onRemove});
  final List<FaultMedia> files;
  final VoidCallback? onAdd;
  final ValueChanged<FaultMedia>? onRemove;
  static const _size = 92.0;

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    final shape = RoundedRectangleBorder(borderRadius: BorderRadius.circular(16), side: BorderSide(color: c.line));
    return Wrap(spacing: 10, runSpacing: 10, children: [
      for (final m in files)
        SizedBox.square(
          dimension: _size,
          child: Stack(fit: StackFit.expand, children: [
            Material(
              color: c.stone,
              shape: shape,
              clipBehavior: Clip.antiAlias,
              child: m.video
                  ? Icon(Icons.play_circle_outline_rounded, size: 34, color: c.ink2, semanticLabel: 'Video')
                  : Image.file(File(m.file.path), fit: BoxFit.cover, cacheWidth: 300, semanticLabel: 'Photo', errorBuilder: (_, _, _) => Icon(Icons.image_outlined, size: 30, color: c.ink2, semanticLabel: 'Photo')),
            ),
            if (onRemove != null)
              Positioned(
                top: 0,
                right: 0,
                child: IconButton(
                  tooltip: 'Remove',
                  onPressed: () => onRemove!(m),
                  icon: Container(padding: const EdgeInsets.all(4), decoration: const BoxDecoration(color: Color(0xB3000000), shape: BoxShape.circle), child: const Icon(Icons.close_rounded, size: 16, color: Colors.white)),
                ),
              ),
          ]),
        ),
      if (onAdd != null)
        SizedBox.square(
          dimension: _size,
          child: Material(
            color: c.surface,
            shape: shape,
            clipBehavior: Clip.antiAlias,
            child: Semantics(
              button: true,
              label: 'Add a photo or video',
              excludeSemantics: true,
              onTap: onAdd,
              child: InkWell(
                onTap: onAdd,
                child: FittedBox(
                  fit: BoxFit.scaleDown,
                  child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
                    Icon(Icons.add_a_photo_outlined, color: c.brandOnSurface),
                    const SizedBox(height: 6),
                    Text('Add', style: AppText.caption.copyWith(fontSize: 14, fontWeight: FontWeight.w600, color: c.brandOnSurface)),
                  ]),
                ),
              ),
            ),
          ),
        ),
    ]);
  }
}
