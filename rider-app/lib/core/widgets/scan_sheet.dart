import 'package:material_ui/material_ui.dart';
import 'package:mobile_scanner/mobile_scanner.dart';

import '../theme/app_colors.dart';
import '../theme/app_theme.dart';

/// Full-screen QR scanner on the dark scan colour, used for the chassis plate and
/// cabinet doors. Returns the scanned text, or null if the rider closes it.
Future<String?> showScanSheet(BuildContext context, {required String title, required String hint}) {
  return Navigator.of(context).push<String>(MaterialPageRoute(fullscreenDialog: true, builder: (_) => _ScanPage(title: title, hint: hint)));
}

class _ScanPage extends StatefulWidget {
  const _ScanPage({required this.title, required this.hint});
  final String title, hint;

  @override
  State<_ScanPage> createState() => _ScanPageState();
}

class _ScanPageState extends State<_ScanPage> {
  final _controller = MobileScannerController(detectionSpeed: DetectionSpeed.noDuplicates, formats: [BarcodeFormat.qrCode]);
  bool _done = false;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final c = context.colors;
    return Scaffold(
      backgroundColor: c.scan,
      appBar: AppBar(
        backgroundColor: c.scan,
        foregroundColor: Colors.white,
        leading: IconButton(icon: const Icon(Icons.close_rounded), tooltip: 'Close', onPressed: () => Navigator.pop(context)),
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(24, 8, 24, 24),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text(widget.title, style: AppText.title.copyWith(color: Colors.white, fontSize: 28)),
            const SizedBox(height: 8),
            Text(widget.hint, style: AppText.body.copyWith(color: const Color(0xFFB4B5C6), fontSize: 15)),
            const SizedBox(height: 28),
            Expanded(
              child: ClipRRect(
                borderRadius: BorderRadius.circular(28),
                child: Stack(fit: StackFit.expand, children: [
                  MobileScanner(
                    controller: _controller,
                    onDetect: (capture) {
                      final value = capture.barcodes.firstOrNull?.rawValue;
                      if (value == null || _done) return;
                      _done = true;
                      Navigator.pop(context, value);
                    },
                  ),
                  const Center(child: _Frame()),
                ]),
              ),
            ),
          ]),
        ),
      ),
    );
  }
}

class _Frame extends StatelessWidget {
  const _Frame();
  @override
  Widget build(BuildContext context) => Container(
        width: 220,
        height: 220,
        decoration: BoxDecoration(
          borderRadius: BorderRadius.circular(24),
          border: Border.all(color: Colors.white, width: 3),
        ),
      );
}
