import 'package:material_ui/material_ui.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../core/storage/drafts.dart';
import '../../core/theme/app_colors.dart';
import '../../core/theme/app_theme.dart';
import '../../core/widgets/app_button.dart';

/// True once the rider has finished or skipped the walkthrough on this phone.
class IntroSeen extends Notifier<bool> {
  @override
  bool build() => ref.read(draftsProvider).introSeen;

  Future<void> done() async {
    await ref.read(draftsProvider).markIntroSeen();
    state = true;
  }
}

final introSeenProvider = NotifierProvider<IntroSeen, bool>(IntroSeen.new);

class _Page {
  const _Page(this.title, this.body, this.photo, this.art);
  final String title;
  final String body;
  final String photo; // assets/intro/…; the drawing is shown until it's added
  final Widget Function(AppColors c) art;
}

final _pages = [
  _Page('Your bike, live', 'See your charge, how far you can go, and where your bike is parked.', 'assets/intro/1-bike.jpg', (c) => _BikeArt(c)),
  _Page('Swap in minutes', 'Find a station with ready batteries, scan the cabinet and swap.', 'assets/intro/2-swap.jpg', (c) => _SwapArt(c)),
  _Page('Stay safe', 'Get alerts for road hazards near you, low battery and your bike’s security.', 'assets/intro/3-safe.jpg', (c) => _AlertsArt(c)),
  _Page('Help when you need it', 'Report a problem on the road, or call DandoEv support from the app.', 'assets/intro/4-help.jpg', (c) => _HelpArt(c)),
];

/// First-run walkthrough: four pages, shown once before sign-in.
class IntroScreen extends ConsumerStatefulWidget {
  const IntroScreen({super.key});
  @override
  ConsumerState<IntroScreen> createState() => _IntroScreenState();
}

class _IntroScreenState extends ConsumerState<IntroScreen> {
  final _pager = PageController();
  int _at = 0;

  @override
  void dispose() {
    _pager.dispose();
    super.dispose();
  }

  bool get _last => _at == _pages.length - 1;

  void _next() {
    if (_last) {
      ref.read(introSeenProvider.notifier).done();
    } else {
      _pager.nextPage(
        duration: AppMotion.reduced(context) ? const Duration(milliseconds: 1) : const Duration(milliseconds: 320),
        curve: AppMotion.curve,
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      body: SafeArea(
        child: Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
          const SizedBox(height: 24),
          Expanded(
            child: PageView.builder(
              controller: _pager,
              itemCount: _pages.length,
              onPageChanged: (i) => setState(() => _at = i),
              itemBuilder: (context, i) {
                final p = _pages[i];
                return LayoutBuilder(builder: (context, box) {
                  final artHeight = (box.maxHeight * 0.58).clamp(200.0, 380.0);
                  return SingleChildScrollView(
                    padding: const EdgeInsets.symmetric(horizontal: 24),
                    child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                      SizedBox(height: artHeight, width: double.infinity, child: _Stage(c: c, photo: p.photo, child: p.art(c))),
                      const SizedBox(height: 28),
                      Semantics(header: true, child: Text(p.title, style: AppText.title)),
                      const SizedBox(height: 10),
                      Text(p.body, style: AppText.body.copyWith(color: c.ink2)),
                    ]),
                  );
                });
              },
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(24, 12, 24, 24),
            child: Column(children: [
              Semantics(
                label: 'Page ${_at + 1} of ${_pages.length}',
                child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
                  for (var i = 0; i < _pages.length; i++)
                    AnimatedContainer(
                      duration: AppMotion.state,
                      margin: const EdgeInsets.symmetric(horizontal: 4),
                      width: i == _at ? 22 : 8,
                      height: 8,
                      decoration: BoxDecoration(color: i == _at ? c.brandOnSurface : c.line, borderRadius: BorderRadius.circular(4)),
                    ),
                ]),
              ),
              const SizedBox(height: 20),
              if (_last)
                AppButton('Get started', onPressed: _next)
              else
                Row(children: [
                  Expanded(
                    child: AppButton('Skip', kind: AppButtonKind.secondary, onPressed: () => ref.read(introSeenProvider.notifier).done()),
                  ),
                  const SizedBox(width: 12),
                  Expanded(flex: 2, child: AppButton('Next', onPressed: _next)),
                ]),
            ]),
          ),
        ]),
      ),
    );
  }
}

// ---- Illustrations, drawn in the app's own colours (no image files) ----

/// The page's rider photo, filling a rounded panel. If the photo isn't in the app,
/// the drawing ([child]) is shown on a soft panel instead.
class _Stage extends StatelessWidget {
  const _Stage({required this.c, required this.photo, required this.child});
  final AppColors c;
  final String photo;
  final Widget child;

  Widget _drawing() => Stack(children: [
        Positioned(right: -40, top: -40, child: _Blob(c.brand.withValues(alpha: 0.08), 160)),
        Positioned(left: -30, bottom: -50, child: _Blob(c.brand.withValues(alpha: 0.06), 140)),
        Center(child: Padding(padding: const EdgeInsets.all(20), child: FittedBox(child: child))),
      ]);

  @override
  Widget build(BuildContext context) => ExcludeSemantics(
        child: Container(
          decoration: BoxDecoration(color: c.tint, borderRadius: BorderRadius.circular(AppRadius.hero)),
          clipBehavior: Clip.antiAlias,
          child: Image.asset(
            photo,
            fit: BoxFit.cover,
            width: double.infinity,
            height: double.infinity,
            errorBuilder: (_, _, _) => _drawing(),
          ),
        ),
      );
}

class _Blob extends StatelessWidget {
  const _Blob(this.color, this.size);
  final Color color;
  final double size;
  @override
  Widget build(BuildContext context) => Container(width: size, height: size, decoration: BoxDecoration(color: color, shape: BoxShape.circle));
}

/// A white card like the ones in the app.
class _Card extends StatelessWidget {
  const _Card({required this.c, required this.child, this.width, this.padding = const EdgeInsets.all(14)});
  final AppColors c;
  final Widget child;
  final double? width;
  final EdgeInsets padding;
  @override
  Widget build(BuildContext context) => Container(
        width: width,
        padding: padding,
        decoration: BoxDecoration(
          color: c.surface,
          borderRadius: BorderRadius.circular(AppRadius.card),
          border: Border.all(color: c.line),
          boxShadow: [BoxShadow(color: c.brand.withValues(alpha: 0.10), blurRadius: 24, offset: const Offset(0, 10))],
        ),
        child: child,
      );
}

class _Tile extends StatelessWidget {
  const _Tile(this.icon, {required this.bg, required this.fg, this.size = 40});
  final IconData icon;
  final Color bg, fg;
  final double size;
  @override
  Widget build(BuildContext context) => Container(
        width: size,
        height: size,
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(size * 0.3)),
        child: Icon(icon, color: fg, size: size * 0.55),
      );
}

class _BikeArt extends StatelessWidget {
  const _BikeArt(this.c);
  final AppColors c;
  @override
  Widget build(BuildContext context) => SizedBox(
        width: 300,
        height: 250,
        child: Stack(clipBehavior: Clip.none, children: [
          Positioned(
            left: 10,
            top: 10,
            child: _Card(
              c: c,
              width: 230,
              padding: const EdgeInsets.all(18),
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  _Tile(Icons.pedal_bike_rounded, bg: c.tint, fg: c.brandOnSurface, size: 34),
                  const SizedBox(width: 10),
                  Text('My bike', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
                ]),
                const SizedBox(height: 14),
                Row(crossAxisAlignment: CrossAxisAlignment.end, children: [
                  Text('82', style: AppText.figure.copyWith(fontSize: 56, color: c.ink)),
                  Padding(padding: const EdgeInsets.only(bottom: 8, left: 2), child: Text('%', style: AppText.number.copyWith(color: c.ink2))),
                ]),
                const SizedBox(height: 10),
                Row(children: [
                  for (var i = 0; i < 10; i++)
                    Expanded(
                      child: Container(
                        height: 8,
                        margin: const EdgeInsets.only(right: 3),
                        decoration: BoxDecoration(color: i < 8 ? c.pos : c.stone, borderRadius: BorderRadius.circular(3)),
                      ),
                    ),
                ]),
                const SizedBox(height: 10),
                Text('About 58 km left', style: AppText.caption.copyWith(color: c.ink2)),
              ]),
            ),
          ),
          Positioned(
            right: 0,
            bottom: 6,
            child: _Card(
              c: c,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.location_on_rounded, color: c.crit, size: 22),
                const SizedBox(width: 6),
                Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  Text('Parked', style: AppText.caption.copyWith(color: c.caption, fontSize: 11)),
                  Text('Near Yaba', style: AppText.row.copyWith(fontSize: 14, fontWeight: FontWeight.w600)),
                ]),
              ]),
            ),
          ),
        ]),
      );
}

class _SwapArt extends StatelessWidget {
  const _SwapArt(this.c);
  final AppColors c;
  @override
  Widget build(BuildContext context) {
    const ready = {0, 2, 3, 5, 7};
    const charging = {1, 4};
    Widget door(int i) {
      final isReady = ready.contains(i), isCharging = charging.contains(i);
      return Container(
        width: 52,
        height: 52,
        decoration: BoxDecoration(
          color: isReady ? c.posTint : isCharging ? c.charging.withValues(alpha: 0.5) : c.stone,
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: isReady ? c.pos.withValues(alpha: 0.5) : c.line),
        ),
        child: Icon(
          isReady ? Icons.battery_full_rounded : isCharging ? Icons.battery_charging_full_rounded : Icons.remove_rounded,
          color: isReady ? c.pos : isCharging ? c.brandOnSurface : c.caption,
          size: 24,
        ),
      );
    }

    return SizedBox(
      width: 300,
      height: 250,
      child: Stack(clipBehavior: Clip.none, children: [
        Positioned(
          left: 20,
          top: 6,
          child: _Card(
            c: c,
            padding: const EdgeInsets.all(16),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text('Yaba station', style: AppText.row.copyWith(fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text('5 batteries ready', style: AppText.caption.copyWith(color: c.pos, fontWeight: FontWeight.w600)),
              const SizedBox(height: 12),
              for (final row in const [[0, 1, 2], [3, 4, 5], [6, 7, 8]])
                Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(children: [for (final i in row) Padding(padding: const EdgeInsets.only(right: 8), child: door(i))]),
                ),
            ]),
          ),
        ),
        Positioned(
          right: 4,
          bottom: 20,
          child: Container(
            width: 76,
            height: 76,
            decoration: BoxDecoration(
              color: c.primaryButton,
              shape: BoxShape.circle,
              boxShadow: [BoxShadow(color: c.brand.withValues(alpha: 0.3), blurRadius: 20, offset: const Offset(0, 8))],
            ),
            child: const Icon(Icons.qr_code_scanner_rounded, color: Colors.white, size: 36),
          ),
        ),
      ]),
    );
  }
}

class _AlertsArt extends StatelessWidget {
  const _AlertsArt(this.c);
  final AppColors c;
  @override
  Widget build(BuildContext context) {
    Widget alert(IconData icon, Color bg, Color fg, String title, String body) => _Card(
          c: c,
          width: 270,
          padding: const EdgeInsets.all(12),
          child: Row(children: [
            _Tile(icon, bg: bg, fg: fg, size: 38),
            const SizedBox(width: 12),
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text(title, style: AppText.row.copyWith(fontSize: 14, fontWeight: FontWeight.w600)),
                Text(body, style: AppText.caption.copyWith(color: c.ink2, fontSize: 12), maxLines: 1, overflow: TextOverflow.ellipsis),
              ]),
            ),
          ]),
        );
    return SizedBox(
      width: 300,
      height: 250,
      child: Column(mainAxisAlignment: MainAxisAlignment.center, children: [
        Transform.translate(offset: const Offset(-10, 0), child: alert(Icons.warning_amber_rounded, c.warnTint, c.warn, 'Pothole ahead', 'Reported 400 m ahead on your route')),
        const SizedBox(height: 10),
        Transform.translate(offset: const Offset(10, 0), child: alert(Icons.battery_alert_rounded, c.critTint, c.crit, 'Battery low', 'Charge at 18%. Yaba is 1.2 km away')),
        const SizedBox(height: 10),
        Transform.translate(offset: const Offset(-4, 0), child: alert(Icons.shield_rounded, c.tint, c.brandOnSurface, 'Bike moved while parked', 'Call DandoEv if this wasn’t you')),
      ]),
    );
  }
}

class _HelpArt extends StatelessWidget {
  const _HelpArt(this.c);
  final AppColors c;
  @override
  Widget build(BuildContext context) => SizedBox(
        width: 300,
        height: 250,
        child: Stack(clipBehavior: Clip.none, alignment: Alignment.center, children: [
          Container(
            width: 120,
            height: 120,
            decoration: BoxDecoration(
              color: c.primaryButton,
              shape: BoxShape.circle,
              boxShadow: [BoxShadow(color: c.brand.withValues(alpha: 0.3), blurRadius: 28, offset: const Offset(0, 10))],
            ),
            child: const Icon(Icons.support_agent_rounded, color: Colors.white, size: 60),
          ),
          Positioned(
            left: 0,
            top: 14,
            child: _Card(
              c: c,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.report_rounded, color: c.warn, size: 20),
                const SizedBox(width: 8),
                Text('Report a problem', style: AppText.row.copyWith(fontSize: 14, fontWeight: FontWeight.w600)),
              ]),
            ),
          ),
          Positioned(
            right: 0,
            bottom: 18,
            child: _Card(
              c: c,
              padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
              child: Row(mainAxisSize: MainAxisSize.min, children: [
                Icon(Icons.call_rounded, color: c.pos, size: 20),
                const SizedBox(width: 8),
                Text('Call support', style: AppText.row.copyWith(fontSize: 14, fontWeight: FontWeight.w600)),
              ]),
            ),
          ),
        ]),
      );
}
