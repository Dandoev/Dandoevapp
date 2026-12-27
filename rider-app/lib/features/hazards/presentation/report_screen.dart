import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:go_router/go_router.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/network/api_client.dart';
import '../../../core/storage/drafts.dart';
import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';
import '../../../core/widgets/app_button.dart';
import '../../../core/widgets/enter.dart';
import '../../bike/application/bike_providers.dart';
import 'hazard_map.dart';

/// Screen 9: report a road hazard after stopping safely (BRD ROAD-01). Staff review
/// it before anyone is alerted; the reporter is never shown to other riders.
class ReportScreen extends ConsumerStatefulWidget {
  const ReportScreen({super.key});
  @override
  ConsumerState<ReportScreen> createState() => _ReportScreenState();
}

class _ReportScreenState extends ConsumerState<ReportScreen> {
  static const _kinds = {'crash': 'Crash', 'obstruction': 'Obstruction', 'road_closed': 'Road closed', 'flooding': 'Flooding', 'other': 'Something else'};

  String? _kind;
  late final _note = TextEditingController(text: ref.read(draftsProvider).read('hazard_note') ?? '');
  XFile? _photo;
  HazardSpot? _at; // where the pin is
  bool _locating = true, _busy = false, _sent = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _locate();
  }

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  Future<void> _locate() async {
    final at = await _where();
    if (!mounted) return;
    setState(() {
      _at = at;
      _locating = false;
    });
  }

  Future<HazardSpot?> _where() async {
    // Prefer the phone's own fix; fall back to the bike's last position.
    try {
      var perm = await Geolocator.checkPermission();
      if (perm == LocationPermission.denied) perm = await Geolocator.requestPermission();
      if (perm == LocationPermission.always || perm == LocationPermission.whileInUse) {
        final p = await Geolocator.getCurrentPosition(locationSettings: const LocationSettings(timeLimit: Duration(seconds: 8)));
        return (lat: p.latitude, lng: p.longitude);
      }
    } catch (_) {}
    final b = ref.read(bikeStatusProvider).value;
    return b?.lat == null ? null : (lat: b!.lat!, lng: b.lng!);
  }

  Future<void> _send() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final at = _at;
      if (at == null) throw ApiException('Tap the map to show where the hazard is.');
      await ref.read(apiClientProvider).post('/api/rider/hazards', {
        'type': _kind,
        'lat': at.lat,
        'lng': at.lng,
        'note': _note.text.trim().isEmpty ? null : _note.text.trim(),
        'hasPhoto': _photo != null, // photo uploads separately once the report exists
      });
      await ref.read(draftsProvider).clear('hazard_note');
      setState(() => _sent = true);
    } on ApiException catch (e) {
      setState(() => _error = e.message);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      appBar: AppBar(leading: IconButton(icon: const Icon(Icons.close_rounded), tooltip: 'Close', onPressed: () => context.pop())),
      body: SafeArea(
        top: false,
        child: Padding(
          padding: const EdgeInsets.fromLTRB(20, 0, 20, 20),
          child: _sent ? _Sent() : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Expanded(
              child: ListView(children: [
                Enter(child: Text("What's on the road?", style: AppText.title.copyWith(fontSize: 28))),
                const SizedBox(height: 6),
                Text("Report only once you've stopped somewhere safe.", style: AppText.caption.copyWith(fontSize: 14, color: c.ink2)),
                const SizedBox(height: 18),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final e in _kinds.entries)
                    ChoiceChip(
                      label: Text(e.value),
                      selected: _kind == e.key,
                      showCheckmark: false,
                      onSelected: (_) => setState(() => _kind = e.key),
                      selectedColor: c.tint,
                      backgroundColor: c.surface,
                      side: BorderSide(color: _kind == e.key ? c.brandOnSurface : c.line, width: _kind == e.key ? 1.5 : 1),
                      labelStyle: AppText.row.copyWith(fontWeight: FontWeight.w600),
                      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 10),
                      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14)),
                    ),
                ]),
                const SizedBox(height: 16),
                Text('Where is it?', style: AppText.caption.copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 8),
                ClipRRect(
                  borderRadius: BorderRadius.circular(16),
                  child: SizedBox(
                    height: 200,
                    child: _locating
                        ? ColoredBox(color: c.surface, child: const Center(child: CircularProgressIndicator()))
                        : HazardMap(
                            at: _at,
                            onMoved: (p) => setState(() {
                              _at = p;
                              _error = null;
                            }),
                          ),
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  _locating
                      ? 'Finding where you are…'
                      : _at == null
                          ? "We couldn't find where you are. Tap the map to show where the hazard is."
                          : 'Pin in the wrong place? Tap the right spot, or hold the pin and drag it.',
                  style: AppText.caption.copyWith(color: c.ink2),
                ),
                const SizedBox(height: 16),
                Text('Add a note (optional)', style: AppText.caption.copyWith(fontWeight: FontWeight.w600)),
                const SizedBox(height: 8),
                TextField(
                  controller: _note,
                  maxLength: 140,
                  maxLines: 2,
                  decoration: const InputDecoration(hintText: 'e.g. Water up to the kerb on both lanes'),
                  onChanged: (v) => ref.read(draftsProvider).write('hazard_note', v),
                ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton.icon(
                    onPressed: () async {
                      final p = await ImagePicker().pickImage(source: ImageSource.camera, maxWidth: 1600, imageQuality: 70);
                      if (p != null) setState(() => _photo = p);
                    },
                    icon: Icon(_photo == null ? Icons.photo_camera_outlined : Icons.check_rounded, size: 18),
                    label: Text(_photo == null ? 'Add a photo' : 'Photo added'),
                  ),
                ),
                if (_error != null) Padding(padding: const EdgeInsets.only(top: 10), child: Text(_error!, style: AppText.caption.copyWith(color: c.crit))),
              ]),
            ),
            Text('DandoEv checks every report before other riders are alerted. Your name is never shown. In an emergency, call 112.',
                style: AppText.caption.copyWith(fontSize: 12, color: c.caption), textAlign: TextAlign.center),
            const SizedBox(height: 12),
            AppButton('Send report', onPressed: _kind == null || _locating ? null : _send, loading: _busy),
          ]),
        ),
      ),
    );
  }
}

class _Sent extends StatelessWidget {
  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
      const SizedBox(height: 40),
      Align(
        alignment: Alignment.centerLeft,
        child: Container(width: 64, height: 64, decoration: BoxDecoration(color: c.tint, shape: BoxShape.circle), child: Icon(Icons.send_rounded, color: c.brandOnSurface)),
      ),
      const SizedBox(height: 24),
      Text('Thanks, report sent', style: AppText.title.copyWith(fontSize: 28)),
      const SizedBox(height: 8),
      Text("Our team checks it now. Once confirmed, riders nearby get a short alert, and it leaves the map when it's cleared.",
          style: AppText.body.copyWith(fontSize: 15, color: c.ink2)),
      const Spacer(),
      AppButton('Back to map', onPressed: () => context.pop()),
    ]);
  }
}
