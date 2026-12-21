import { Linking, Platform } from 'react-native';
import Constants from 'expo-constants';
import { requireOptionalNativeModule } from 'expo';
import { isNewerVersion } from './version';

// Asks the phone's own store whether a newer DandoEV is out, so nobody has to type build numbers.
//   Android: Google Play in-app updates (package expo-in-app-updates, linked on Android only:
//            its iPhone part needs iOS 16.4 and the app supports 15.1).
//   iPhone:  the public App Store listing; its version is compared with this app's.
type PlayUpdates = {
  checkForUpdate(): Promise<{ updateAvailable: boolean; updateInProgress?: boolean; immediateAllowed?: boolean }>;
  startUpdate(type?: number): Promise<boolean>;
};
/** Play's full-screen update. (The background kind restarts the app by itself, maybe during a payment.) */
const IMMEDIATE = 1;
const PLAY_URL = 'https://play.google.com/store/apps/details?id=com.dandoev.mobile';

// Missing in Expo Go and in builds made before the package was added.
const play = Platform.OS === 'android' ? requireOptionalNativeModule<PlayUpdates>('ExpoInAppUpdates') : null;

let appStoreUrl: string | null = null;

async function appStoreListing(): Promise<{ version: string; trackViewUrl: string } | null> {
  const id = Constants.expoConfig?.ios?.bundleIdentifier;
  if (!id) return null;
  // Nigeria first; without a country Apple answers for the US store.
  for (const country of ['&country=ng', '']) {
    const r = await fetch(`https://itunes.apple.com/lookup?bundleId=${id}${country}&t=${Date.now()}`);
    const app = r.ok ? (await r.json())?.results?.[0] : null;
    if (app?.version) return app;
  }
  return null;
}

/** True when the store has a newer version for this phone. False if it can't tell (e.g. not installed from the store). */
export async function storeHasUpdate(): Promise<boolean> {
  try {
    if (Platform.OS === 'android') return (await play?.checkForUpdate())?.updateAvailable === true;
    if (Platform.OS !== 'ios') return false;
    const app = await appStoreListing();
    if (!app) return false;
    appStoreUrl = app.trackViewUrl ?? null;
    const mine = Constants.expoConfig?.version;
    return !!mine && isNewerVersion(app.version, mine);
  } catch {
    return false;
  }
}

/** Android: Play's update page inside the app, or the Play Store if that can't open. iPhone: the App Store. */
export async function openUpdate(storeUrl?: string | null): Promise<void> {
  if (play) {
    try {
      if (await play.startUpdate(IMMEDIATE)) return;
    } catch { /* open the store instead */ }
  }
  const url = storeUrl || (Platform.OS === 'android' ? PLAY_URL : appStoreUrl);
  if (url) await Linking.openURL(url).catch(() => {});
}
