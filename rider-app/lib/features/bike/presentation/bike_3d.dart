import 'dart:async';
import 'dart:convert';

import 'package:material_ui/material_ui.dart';
import 'package:webview_flutter/webview_flutter.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_theme.dart';

/// The bikes we have a 3D model of. A rider only ever sees their own model: any other bike
/// shows its photo instead.
enum Bike3DModel {
  g90,
  x2,
  x4,
  x5,
  x5lite,
  x6;

  /// The bike's picture, lit for the theme: shown until the 3D bike is ready, and in small places.
  String still({required bool dark}) => 'assets/bike3d/$name${dark ? '-dark' : ''}.webp';

  /// From the catalogue name: "DandoEv G90 Lite", "G90_Lite", "g90".
  static Bike3DModel? of(String model) {
    final name = model.toLowerCase().replaceAll(RegExp('dandoev|[^a-z0-9]'), '');
    return name == 'g90lite' ? g90 : values.asNameMap()[name]; // same bike to look at
  }
}

/// The rider's bike in 3D. It turns slowly for a while, then rests; dragging turns it. Drawn by a small
/// page inside the app (assets/bike3d), which stops whenever this screen isn't showing.
/// If the phone can't draw it, the still picture stays.
class Bike3DView extends StatefulWidget {
  const Bike3DView(this.model, {super.key, required this.riding});
  final Bike3DModel model;

  /// Faces forward with its wheels turning.
  final bool riding;

  @override
  State<Bike3DView> createState() => _Bike3DViewState();
}

class _Bike3DViewState extends State<Bike3DView> with AutomaticKeepAliveClientMixin {
  WebViewController? _web;
  late final AppLifecycleListener _app;
  bool _loaded = false, _ready = false, _front = true, _showing = true, _reduced = false, _dark = false;

  /// Scrolling the dashboard must not load the bike again.
  @override
  bool get wantKeepAlive => true;

  @override
  void initState() {
    super.initState();
    _app = AppLifecycleListener(
      onShow: () => _setFront(true),
      onHide: () => _setFront(false),
    );
    if (WebViewPlatform.instance != null) unawaited(_open()); // none in tests: the still picture stays
  }

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    // Off on another tab, or under another screen.
    final showing = TickerMode.valuesOf(context).enabled, reduced = AppMotion.reduced(context);
    if (reduced != _reduced) {
      _reduced = reduced;
      _run('viewer.reduce($reduced)');
    }
    final dark = context.colors.isDark;
    if (dark != _dark) {
      _dark = dark;
      _run('viewer.theme($dark)');
    }
    if (showing != _showing) {
      _showing = showing;
      _run('viewer.pause(${!_showing || !_front})');
    }
  }

  @override
  void didUpdateWidget(Bike3DView old) {
    super.didUpdateWidget(old);
    if (old.riding != widget.riding) _run('viewer.ride(${widget.riding})');
  }

  @override
  void dispose() {
    _app.dispose();
    super.dispose();
  }

  void _setFront(bool front) {
    _front = front;
    _run('viewer.pause(${!_showing || !_front})');
  }

  Future<void> _open() async {
    try {
      final web = WebViewController();
      await web.setJavaScriptMode(JavaScriptMode.unrestricted);
      await web.setBackgroundColor(Colors.transparent);
      await web.addJavaScriptChannel('Bike3D', onMessageReceived: (m) {
        if (mounted) setState(() => _ready = m.message == 'ready');
      });
      await web.setNavigationDelegate(NavigationDelegate(onPageFinished: (_) => _start()));
      if (!mounted) return;
      setState(() => _web = web);
      await web.loadFlutterAsset('assets/bike3d/index.html');
    } catch (_) {
      if (mounted) setState(() => _web = null);
    }
  }

  void _start() {
    if (_loaded || !mounted) return;
    _loaded = true;
    _run('viewer.start(${jsonEncode({'model': widget.model.name, 'dark': _dark, 'riding': widget.riding, 'reduced': _reduced})})');
    if (!_showing || !_front) _run('viewer.pause(true)');
  }

  void _run(String js) {
    if (!_loaded) return; // _start sends the state as it is by then
    unawaited(_web?.runJavaScript(js).catchError((_) {}));
  }

  @override
  Widget build(BuildContext context) {
    super.build(context);
    final web = _web;
    return Semantics(
      image: true,
      label: 'Your bike in 3D',
      hint: _ready ? 'Swipe up or down to turn it' : null,
      onIncrease: _ready ? () => _run('viewer.nudge(0.6)') : null,
      onDecrease: _ready ? () => _run('viewer.nudge(-0.6)') : null,
      excludeSemantics: true,
      child: GestureDetector(
        behavior: HitTestBehavior.opaque,
        // Sideways only, so the dashboard still scrolls from here.
        onHorizontalDragStart: _ready ? (_) => _run('viewer.hold()') : null,
        onHorizontalDragUpdate: _ready ? (d) => _run('viewer.drag(${d.delta.dx.toStringAsFixed(2)})') : null,
        onHorizontalDragEnd: _ready ? (d) => _run('viewer.release(${d.velocity.pixelsPerSecond.dx.round()})') : null,
        onHorizontalDragCancel: _ready ? () => _run('viewer.release(0)') : null,
        child: Stack(fit: StackFit.expand, children: [
          // The picture is square and taken by the same camera, so filling the height puts it exactly under the 3D one.
          if (!_ready)
            OverflowBox(
              minWidth: 0, // or a box wider than it is tall (a tablet) stretches the bike
              maxWidth: double.infinity,
              child: AspectRatio(aspectRatio: 1, child: Image.asset(widget.model.still(dark: _dark), fit: BoxFit.fill, filterQuality: FilterQuality.medium)),
            ),
          if (web != null) IgnorePointer(child: WebViewWidget(controller: web)),
        ]),
      ),
    );
  }
}

/// The 3D bike filling a box of its own, without the ring: Bike information and "This is your bike".
class BikeShowcase extends StatelessWidget {
  const BikeShowcase(this.model, {super.key, required this.height});
  final Bike3DModel model;
  final double height;

  @override
  Widget build(BuildContext context) => SizedBox(
        height: height,
        child: ClipRect(
          // The picture has room around the bike for the ring; cut most of it off.
          child: OverflowBox(
            alignment: const Alignment(0, -0.3),
            minHeight: height * 1.42,
            maxHeight: height * 1.42,
            child: Bike3DView(model, key: ValueKey(model), riding: false),
          ),
        ),
      );
}

/// The bike's still picture, cut close.
class BikeStill extends StatelessWidget {
  const BikeStill(this.model, {super.key, required this.height});
  final Bike3DModel model;
  final double height;

  @override
  Widget build(BuildContext context) => SizedBox(
        height: height,
        width: double.infinity,
        child: ClipRect(
          child: OverflowBox(
            alignment: const Alignment(0, -0.3),
            maxHeight: height * 1.42,
            minWidth: 0,
            minHeight: 0,
            maxWidth: height * 1.42,
            child: Image.asset(model.still(dark: context.colors.isDark), filterQuality: FilterQuality.medium),
          ),
        ),
      );
}
