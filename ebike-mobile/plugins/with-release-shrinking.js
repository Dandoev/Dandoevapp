// Expo config plugin (Android): shrink release builds with R8 (ProGuard).
//
// Makes the app smaller, and the App Bundle then carries the mapping file Google Play
// uses to make crash reports readable (clears the "no deobfuscation file" warning).
// Shrinking removes code that looks unused, so the rules below keep what React Native
// and Expo load by name at runtime. If a release build crashes on start or a feature
// stops working, add a -keep rule for that library here (or set ENABLED to false).
const { withGradleProperties, withDangerousMod } = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const ENABLED = true;

const RULES = `
# ---- Added by plugins/with-release-shrinking.js ----
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,Exceptions,SourceFile,LineNumberTable
# React Native / Hermes / JNI: called from native code and by name.
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.soloader.** { *; }
-keep class com.facebook.proguard.annotations.** { *; }
-keepclassmembers class * { @com.facebook.react.bridge.ReactMethod *; @com.facebook.proguard.annotations.DoNotStrip *; }
# Expo modules: found and called by name.
-keep class expo.modules.** { *; }
-keep class * extends expo.modules.kotlin.modules.Module { *; }
# Firebase / Google Play services (push notifications).
-keep class com.google.firebase.** { *; }
-keep class com.google.android.gms.** { *; }
# Kotlin metadata used by Expo's module system.
-keep class kotlin.Metadata { *; }
-dontwarn com.facebook.**
-dontwarn expo.modules.**
-dontwarn javax.annotation.**
# Firebase Kotlin extensions (ktx) are referenced but not shipped: nothing calls them.
-dontwarn com.google.firebase.ktx.**
-dontwarn com.google.firebase.**
-dontwarn com.google.android.gms.**
`;

function setProp(props, key, value) {
  const found = props.find((p) => p.type === 'property' && p.key === key);
  if (found) found.value = value;
  else props.push({ type: 'property', key, value });
}

module.exports = function withReleaseShrinking(config) {
  if (!ENABLED) return config;
  config = withGradleProperties(config, (cfg) => {
    setProp(cfg.modResults, 'android.enableMinifyInReleaseBuilds', 'true');
    return cfg;
  });
  return withDangerousMod(config, [
    'android',
    async (cfg) => {
      const file = path.join(cfg.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro');
      const current = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
      if (!current.includes('with-release-shrinking')) fs.writeFileSync(file, current + RULES);
      return cfg;
    },
  ]);
};
