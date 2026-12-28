// Report a fault (with photos and videos) and find a service centre, against the sample backend.
import 'dart:typed_data';

import 'package:dandoev_rider/app.dart';
import 'package:dandoev_rider/core/network/api_client.dart';
import 'package:dandoev_rider/core/network/mock_backend.dart';
import 'package:dandoev_rider/core/router/app_router.dart';
import 'package:dandoev_rider/core/settings/app_prefs.dart';
import 'package:dandoev_rider/core/storage/drafts.dart';
import 'package:dandoev_rider/core/storage/session_store.dart';
import 'package:dandoev_rider/core/widgets/app_button.dart';
import 'package:dandoev_rider/features/service/data/repair_models.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:image_picker/image_picker.dart';
import 'package:material_ui/material_ui.dart';
import 'package:shared_preferences/shared_preferences.dart';

class _Session extends SessionStore {
  @override
  Future<String?> token() async => 'sample-token';
  @override
  Future<void> save(String token) async {}
  @override
  Future<void> clear() async {}
}

FaultMedia media({bool video = false, int size = 200}) => (file: XFile.fromData(Uint8List(size), name: video ? 'v.mp4' : 'p.jpg'), video: video);

Future<void> settle(WidgetTester t, [int n = 8]) async {
  for (var i = 0; i < n; i++) {
    await t.pump(const Duration(milliseconds: 300));
  }
}

void main() {
  late ProviderContainer c;
  var picks = <FaultMedia>[];
  setUp(() {
    MockBackend.debugFaultFileFails = 0;
    picks = [media(), media(video: true)];
  });
  tearDown(() => MockBackend.debugFaultFileFails = 0);

  Future<void> open(WidgetTester t, String route, {({double lat, double lng})? me, double text = 1, Size size = const Size(390, 2400)}) async {
    SharedPreferences.setMockInitialValues({'intro_seen': true});
    final prefs = await SharedPreferences.getInstance();
    t.view.physicalSize = size;
    t.view.devicePixelRatio = 1;
    t.platformDispatcher.textScaleFactorTestValue = text;
    addTearDown(t.view.reset);
    addTearDown(t.platformDispatcher.clearTextScaleFactorTestValue);
    c = ProviderContainer(overrides: [
      sessionStoreProvider.overrideWithValue(_Session()),
      apiClientProvider.overrideWith((ref) => ApiClient(ref.watch(sessionStoreProvider), mock: true)),
      draftsProvider.overrideWithValue(Drafts(prefs)),
      appPrefsProvider.overrideWithValue(prefs),
      riderPositionProvider.overrideWith((ref) async => me),
      pickMediaProvider.overrideWithValue((from, room) async => picks),
    ]);
    await t.pumpWidget(UncontrolledProviderScope(container: c, child: const RiderApp()));
    await settle(t);
    c.read(routerProvider).go(route);
    await settle(t);
  }

  Future<void> close(WidgetTester t) async {
    await t.pumpWidget(const SizedBox());
    c.dispose();
    await t.pump(const Duration(minutes: 5));
  }

  Future<void> tap(WidgetTester t, String text) async {
    await t.tap(find.text(text));
    await settle(t);
  }

  AppButton send(WidgetTester t) => t.widget(find.widgetWithText(AppButton, 'Send report'));

  Future<void> addFiles(WidgetTester t) async {
    await tap(t, 'Add');
    await tap(t, 'Choose from your phone');
  }

  testWidgets('both buttons are on My bike and on Service & Maintenance', (t) async {
    await open(t, '/bike');
    await tap(t, 'Report a fault');
    expect(find.text('What kind of fault is it?'), findsOneWidget);
    c.read(routerProvider).go('/service');
    await settle(t);
    await tap(t, 'Find a service centre');
    expect(find.text('Service centres'), findsOneWidget);
    await close(t);
  });

  testWidgets('send needs every answer; the report and its files go, and it shows under Service', (t) async {
    await open(t, '/service');
    await tap(t, 'Report a fault');
    expect(send(t).onPressed, isNull);
    await tap(t, 'Mechanical');
    await tap(t, 'Brakes');
    await addFiles(t);
    expect(find.byTooltip('Remove'), findsNWidgets(2));
    expect(send(t).onPressed, isNull);
    await tap(t, 'Yes');
    await tap(t, 'Send report');
    await settle(t);
    expect(find.text('Report sent'), findsOneWidget);
    expect(find.textContaining('didn’t send'), findsNothing);
    expect(find.text('Call DandoEv'), findsNothing);
    await tap(t, 'Done');
    expect(find.text('Sent'), findsOneWidget);
    expect((await t.runAsync(() async => c.read(faultsProvider).value))!.length, 1);
    await close(t);
  });

  testWidgets('"Not sure" and "Something else" need a few words; changing the kind clears the part', (t) async {
    await open(t, '/service/fault');
    await tap(t, 'Electrical');
    await tap(t, 'Something else');
    await tap(t, 'No');
    expect(send(t).onPressed, isNull);
    expect(find.text('Please don’t ride it'), findsOneWidget);
    await t.enterText(find.byType(TextField), 'It smells of burning');
    await settle(t, 2);
    expect(send(t).onPressed, isNotNull);
    await tap(t, 'Mechanical');
    expect(send(t).onPressed, isNull);
    await tap(t, 'Not sure');
    expect(find.text('Which part?'), findsNothing);
    await tap(t, 'Send report');
    expect(find.text('Report sent'), findsOneWidget);
    expect(find.text('Call DandoEv'), findsOneWidget);
    await close(t);
  });

  testWidgets('a file that fails is kept to try again, without reporting twice', (t) async {
    MockBackend.debugFaultFileFails = 1;
    await open(t, '/service/fault');
    await tap(t, 'Mechanical');
    await tap(t, 'Chain');
    await tap(t, 'Yes');
    await addFiles(t);
    await tap(t, 'Send report');
    await settle(t);
    expect(find.text('Report sent'), findsOneWidget);
    expect(find.text('2 photos and videos didn’t send'), findsOneWidget);
    await tap(t, 'Try again');
    await settle(t);
    expect(find.textContaining('didn’t send'), findsNothing);
    c.read(routerProvider).go('/service');
    await settle(t);
    expect(find.text('Sent'), findsOneWidget); // one report
    await close(t);
  });

  testWidgets('five files at most, and none over 45 MB', (t) async {
    await open(t, '/service/fault');
    picks = [media(video: true, size: 46 * 1024 * 1024)];
    await addFiles(t);
    expect(find.textContaining('too large'), findsOneWidget);
    expect(find.byTooltip('Remove'), findsNothing);
    picks = [for (var i = 0; i < 6; i++) media()];
    await addFiles(t);
    expect(find.byTooltip('Remove'), findsNWidgets(5));
    expect(find.text('Add'), findsNothing);
    await close(t);
  });

  testWidgets('centres: nearest to the phone first, or to the bike without location', (t) async {
    double y(String s) => t.getTopLeft(find.text(s)).dy;
    await open(t, '/service/centres');
    expect(find.textContaining('Nearest to your bike'), findsOneWidget);
    expect(y('DandoEv Service, Yaba'), lessThan(y('DandoEv Service, Ikeja')));
    await close(t);
    await open(t, '/service/centres', me: (lat: 6.60, lng: 3.35));
    expect(find.text('Nearest to you first'), findsOneWidget);
    expect(y('DandoEv Service, Ikeja'), lessThan(y('DandoEv Service, Yaba')));
    expect(find.text('Nearest'), findsOneWidget);
    await close(t);
  });

  testWidgets('fits a small phone with large text', (t) async {
    for (final r in ['/bike', '/service', '/service/fault', '/service/centres']) {
      await open(t, r, text: 1.6, size: const Size(320, 640));
      expect(t.takeException(), isNull, reason: r);
      await close(t);
    }
  });
}
