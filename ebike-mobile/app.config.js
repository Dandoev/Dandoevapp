// Extends app.json with settings that depend on files or environment.
//
// Firebase (Android push): Expo delivers Android notifications through
// Firebase Cloud Messaging. Download google-services.json from your Firebase
// project (Android app, package com.dandoev.app) and put it next to this
// file; it's picked up automatically. Without it the app still builds, but
// Android phones won't receive push notifications.
//
// EAS project: run `eas init` once, then either paste the project ID into
// app.json under expo.extra.eas.projectId or set EAS_PROJECT_ID.
const fs = require('fs');
const path = require('path');

module.exports = ({ config }) => {
  const has = (file) => fs.existsSync(path.join(__dirname, file));
  const projectId = process.env.EAS_PROJECT_ID || config.extra?.eas?.projectId;
  // Set by CI (see codemagic.yaml): one more than the last build uploaded,
  // so every upload gets a new number without editing app.json.
  const buildNumber = /^\d+$/.test(process.env.BUILD_NUMBER ?? '') ? process.env.BUILD_NUMBER : undefined;

  return {
    ...config,
    android: {
      ...config.android,
      ...(buildNumber ? { versionCode: Number(buildNumber) } : {}),
      ...(has('google-services.json') ? { googleServicesFile: './google-services.json' } : {}),
    },
    // iPhone pushes go through Apple (APNs); the Firebase file is included so
    // Firebase services work on iOS too if you add them later.
    ios: {
      ...config.ios,
      ...(buildNumber ? { buildNumber } : {}),
      infoPlist: {
        ...config.ios?.infoPlist,
        // Only standard HTTPS encryption: skips the export-compliance question on every TestFlight upload.
        ITSAppUsesNonExemptEncryption: false,
      },
      // Only if it was downloaded for this iOS bundle ID (Firebase iOS app com.dandoev.mobile).
      ...(has('GoogleService-Info.plist') && fs.readFileSync(path.join(__dirname, 'GoogleService-Info.plist'), 'utf8').includes(`<string>${config.ios?.bundleIdentifier}</string>`)
        ? { googleServicesFile: './GoogleService-Info.plist' }
        : {}),
    },
    extra: {
      ...config.extra,
      eas: { ...(config.extra?.eas ?? {}), ...(projectId ? { projectId } : {}) },
    },
  };
};
