// Firebase settings for the DandoEv Riders app (project "dandoev"), the same
// values as android/app/google-services.json and ios/Runner/GoogleService-Info.plist.
// These are app identifiers, not secrets. Regenerate if the Firebase apps change.
import 'package:firebase_core/firebase_core.dart';
import 'package:flutter/foundation.dart';

abstract final class RiderFirebaseOptions {
  static FirebaseOptions? get currentPlatform => switch (defaultTargetPlatform) {
        TargetPlatform.android => android,
        TargetPlatform.iOS => ios,
        _ => null,
      };

  static const android = FirebaseOptions(
    apiKey: 'AIzaSyAGxqwKovqHYCMmgTGzGRanzFLbHZOeq7U',
    appId: '1:922750137872:android:26ab6b4a09f60ed165fc95',
    messagingSenderId: '922750137872',
    projectId: 'dandoev',
    storageBucket: 'dandoev.firebasestorage.app',
  );

  static const ios = FirebaseOptions(
    apiKey: 'AIzaSyDXtyaE70MKAYPPSOgqXyOFT9LpkQBLMOE',
    appId: '1:922750137872:ios:0c80c3e3f4fd3a0565fc95',
    messagingSenderId: '922750137872',
    projectId: 'dandoev',
    storageBucket: 'dandoev.firebasestorage.app',
    iosBundleId: 'com.dandoev.riderapp',
  );
}
