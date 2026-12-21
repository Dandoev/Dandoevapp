import React, { useEffect, useState } from 'react';
import { Alert, AppState, Modal, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import { apiUrl } from '../lib/config';
import { openUpdate, storeHasUpdate } from '../lib/store-update';
import { useTheme } from '../theme';
import { Button, T } from './ui';

type Info = { update: 'none' | 'optional' | 'required'; storeUrl: string | null; message: string | null };

/** This build's store number: Android version code, iPhone build number (set by Codemagic). */
function thisBuild(): number {
  const cfg = Constants.expoConfig;
  const b = Platform.OS === 'ios' ? cfg?.ios?.buildNumber : cfg?.android?.versionCode;
  return Number(b) || 0;
}

/** Admin → Integrations → App updates: the emergency minimum build and the "what's new" line. */
async function serverInfo(): Promise<Info | null> {
  const build = thisBuild();
  if (!build) return null;
  try {
    const r = await fetch(apiUrl(`/api/app-version?platform=${Platform.OS}&build=${build}`));
    return ((await r.json())?.data as Info | undefined) ?? null;
  } catch {
    return null;
  }
}

const CHECK_EVERY_MS = 6 * 3600_000;
let lastCheck = 0;
let asking = false;

/**
 * Each time the app opens (and when it comes back after 6 hours): asks Google Play or the App Store
 * whether a newer version is out, and if so says so with Update now / Later.
 * Builds below the admin's emergency minimum get a screen that can't be skipped.
 */
export default function UpdateGate() {
  const c = useTheme();
  const [required, setRequired] = useState<Info | null>(null);

  useEffect(() => {
    const check = async () => {
      if (Platform.OS !== 'ios' && Platform.OS !== 'android') return;
      if (asking || Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      const [info, newer] = await Promise.all([serverInfo(), storeHasUpdate()]);
      if (info?.update === 'required') { setRequired(info); return; }
      if (info) setRequired(null);
      else if (!newer) lastCheck = 0; // offline: try again next time
      if (!newer) return;
      asking = true;
      Alert.alert(
        'Please update DandoEV',
        `${info?.message ? `${info.message}\n\n` : ''}A new version is available. Update now to get the latest features and fixes.`,
        [
          { text: 'Later', style: 'cancel', onPress: () => { asking = false; } },
          { text: 'Update now', onPress: () => { asking = false; openUpdate(info?.storeUrl); } },
        ],
        { cancelable: false },
      );
    };
    check();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') check(); });
    return () => sub.remove();
  }, []);

  if (!required) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={() => {}}>
      <View style={{ flex: 1, backgroundColor: c.paper, justifyContent: 'center', padding: 28 }}>
        <T v="title" style={{ marginBottom: 12 }}>Please update to continue</T>
        <T v="body" style={{ marginBottom: 28 }}>
          {`${required.message ? `${required.message}\n\n` : ''}This version of DandoEV is no longer supported. Update it from the ${Platform.OS === 'ios' ? 'App Store' : 'Play Store'} to keep using the app.`}
        </T>
        <Button title="Update now" onPress={() => { openUpdate(required.storeUrl); }} />
      </View>
    </Modal>
  );
}
