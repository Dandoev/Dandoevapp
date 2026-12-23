import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

/// Opens directions in Google Maps (the app if it's installed, else the browser).
Future<void> openDirections(BuildContext context, double lat, double lng) async {
  final messenger = ScaffoldMessenger.of(context);
  final url = Uri.https('www.google.com', '/maps/dir/', {'api': '1', 'destination': '$lat,$lng'});
  var opened = false;
  try {
    opened = await launchUrl(url, mode: LaunchMode.externalApplication);
  } catch (_) {}
  if (!opened) messenger.showSnackBar(const SnackBar(content: Text("Couldn't open Google Maps on this phone.")));
}
