// Expo config plugin (Android): don't let permissions shrink the list of phones on Google Play.
//
// Asking for a permission such as CAMERA makes Play treat the matching hardware as
// required (e.g. a camera *with autofocus*), so phones without it can't install the app.
// The app works without them (photos can be picked from the gallery, the pickup code can
// be typed), so this declares them optional. It also removes RECORD_AUDIO, which
// expo-camera adds but the app never uses (no video with sound is recorded).
const { withAndroidManifest } = require('@expo/config-plugins');

const OPTIONAL_FEATURES = [
  'android.hardware.camera',
  'android.hardware.camera.any',
  'android.hardware.camera.autofocus',
  'android.hardware.camera.front',
  'android.hardware.camera.flash',
  'android.hardware.microphone',
  'android.hardware.location',
  'android.hardware.location.gps',
  'android.hardware.location.network',
  'android.hardware.fingerprint',
];

const REMOVED_PERMISSIONS = ['android.permission.RECORD_AUDIO'];

module.exports = function withOptionalHardware(config) {
  return withAndroidManifest(config, (cfg) => {
    const manifest = cfg.modResults.manifest;
    manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] || 'http://schemas.android.com/tools';

    const features = (manifest['uses-feature'] = manifest['uses-feature'] || []);
    for (const name of OPTIONAL_FEATURES) {
      const existing = features.find((f) => f.$['android:name'] === name);
      if (existing) existing.$['android:required'] = 'false';
      else features.push({ $: { 'android:name': name, 'android:required': 'false' } });
    }

    const perms = (manifest['uses-permission'] = (manifest['uses-permission'] || []).filter(
      (p) => !REMOVED_PERMISSIONS.includes(p.$['android:name'])
    ));
    // tools:node="remove" also drops it when a library's own manifest adds it.
    for (const name of REMOVED_PERMISSIONS) perms.push({ $: { 'android:name': name, 'tools:node': 'remove' } });

    return cfg;
  });
};
