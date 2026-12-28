import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:geolocator/geolocator.dart';
import 'package:image_picker/image_picker.dart';

import '../../../core/network/api_client.dart';
import '../../emergency/data/emergency.dart' show phonePosition;

/// The kinds of fault and their parts. Same keys as FAULT_PARTS on the server.
const faultAreas = {'mechanical': 'Mechanical', 'electrical': 'Electrical', 'unsure': 'Not sure'};
const faultParts = {
  'mechanical': {'brakes': 'Brakes', 'tyres': 'Tyres or wheels', 'chain': 'Chain', 'steering': 'Steering', 'frame': 'Frame or seat', 'other': 'Something else'},
  'electrical': {'power': 'Won’t switch on', 'battery': 'Battery', 'motor': 'Motor', 'lights': 'Lights or horn', 'display': 'Display', 'other': 'Something else'},
  'unsure': <String, String>{},
};

/// A fault the rider reported, and what DandoEv says about it.
class Fault {
  Fault.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        title = j['title'] as String,
        status = j['status'] as String,
        reply = j['reply'] as String?,
        at = DateTime.parse(j['at'] as String),
        updatedAt = DateTime.parse(j['updatedAt'] as String);
  final String id, title;
  final String status; // sent | looking | fixed | closed
  final String? reply;
  final DateTime at, updatedAt;

  bool get open => status == 'sent' || status == 'looking';
}

/// Open reports, and ones closed in the last week.
final faultsProvider = FutureProvider.autoDispose<List<Fault>>((ref) async {
  final j = await ref.watch(apiClientProvider).get('/api/rider/faults');
  final lastWeek = DateTime.now().subtract(const Duration(days: 7));
  return [
    for (final f in (j['faults'] as List).map((f) => Fault.fromJson(f as Map<String, dynamic>)))
      if (f.open || f.updatedAt.isAfter(lastWeek)) f,
  ];
});

class ServiceCentre {
  ServiceCentre.fromJson(Map<String, dynamic> j)
      : id = j['id'] as String,
        name = j['name'] as String,
        address = j['address'] as String,
        phone = j['phone'] as String?,
        lat = (j['lat'] as num).toDouble(),
        lng = (j['lng'] as num).toDouble(),
        open = j['open'] as bool,
        hours = j['hours'] as String,
        fromBikeKm = (j['distanceKm'] as num?)?.toDouble();
  final String id, name, address, hours;
  final String? phone;
  final double lat, lng;
  final bool open;
  final double? fromBikeKm;
}

final serviceCentresProvider = FutureProvider.autoDispose<List<ServiceCentre>>((ref) async {
  final j = await ref.watch(apiClientProvider).get('/api/rider/service-centres');
  return (j['centres'] as List).map((c) => ServiceCentre.fromJson(c as Map<String, dynamic>)).toList();
});

/// Where the rider is, to put the nearest centre first. Stays on the phone.
final riderPositionProvider = FutureProvider.autoDispose<({double lat, double lng})?>((ref) => phonePosition());

/// Centres nearest first, each with its distance in km (null when it can't be worked out).
List<(ServiceCentre, double?)> nearestFirst(List<ServiceCentre> centres, ({double lat, double lng})? me) => [
      for (final c in centres) (c, me == null ? c.fromBikeKm : Geolocator.distanceBetween(me.lat, me.lng, c.lat, c.lng) / 1000),
    ]..sort((a, b) => (a.$2 ?? double.infinity).compareTo(b.$2 ?? double.infinity));

/// A photo or video picked for a report.
typedef FaultMedia = ({XFile file, bool video});
enum MediaFrom { camera, video, library }

bool _isVideo(XFile f) => (f.mimeType ?? '').startsWith('video/') || RegExp(r'\.(mp4|mov|m4v|3gp|webm|mkv)$', caseSensitive: false).hasMatch(f.name);

/// Opens the camera or the phone's library. Replaced in tests.
final pickMediaProvider = Provider<Future<List<FaultMedia>> Function(MediaFrom from, int room)>((ref) => (from, room) async {
      final picker = ImagePicker();
      switch (from) {
        case MediaFrom.camera:
          final f = await picker.pickImage(source: ImageSource.camera, maxWidth: 1600, imageQuality: 75);
          return [if (f != null) (file: f, video: false)];
        case MediaFrom.video:
          final f = await picker.pickVideo(source: ImageSource.camera, maxDuration: const Duration(seconds: 30));
          return [if (f != null) (file: f, video: true)];
        case MediaFrom.library:
          // With room for one, the system picker needs the single form.
          final files = room == 1
              ? [?await picker.pickMedia(maxWidth: 1600, imageQuality: 75)]
              : await picker.pickMultipleMedia(maxWidth: 1600, imageQuality: 75, limit: room);
          return [for (final f in files) (file: f, video: _isVideo(f))];
      }
    });
