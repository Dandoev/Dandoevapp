import React, { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Modal, Platform, View } from 'react-native';
import Constants from 'expo-constants';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { apiUrl } from '../lib/config';
import { useTheme } from '../theme';
import { Button, T } from './ui';

type Info = { update: 'none' | 'optional' | 'required'; latest: number; minimum: number; storeUrl: string | null; message: string | null };

/** This build's store number: Android version code, iPhone build number (set by Codemagic). */
function thisBuild(): number {
  const cfg = Constants.expoConfig;
  const b = Platform.OS === 'ios' ? cfg?.ios?.buildNumber : cfg?.android?.versionCode;
  return Number(b) || 0;
}

const DISMISSED = 'update_dismissed_build';
const CHECK_EVERY_MS = 6 * 3600_000;
let lastCheck = 0;

/**
 * On open (and when coming back after a while): asks the server whether a newer app is out
 * (Admin → Integrations → App updates). A newer build: "A new version is available" with
 * Update / Later (asked once per new build). Below the minimum: a screen that can't be skipped.
 */
export default function UpdateGate() {
  const c = useTheme();
  const [required, setRequired] = useState<Info | null>(null);

  useEffect(() => {
    const check = async () => {
      if (Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      const build = thisBuild();
      if (!build || (Platform.OS !== 'ios' && Platform.OS !== 'android')) return;
      try {
        const r = await fetch(apiUrl(`/api/app-version?platform=${Platform.OS}&build=${build}`));
        const info = (await r.json())?.data as Info | undefined;
        if (!info || info.update === 'none') { setRequired(null); return; }
        if (info.update === 'required') { setRequired(info); return; }
        if ((await AsyncStorage.getItem(DISMISSED)) === String(info.latest)) return;
        Alert.alert(
          'A new version is available',
          `${info.message ? `${info.message}\n\n` : ''}Update DandoEV to get the latest features and fixes.`,
          [
            { text: 'Later', style: 'cancel', onPress: () => { AsyncStorage.setItem(DISMISSED, String(info.latest)).catch(() => {}); } },
            { text: 'Update', onPress: () => { if (info.storeUrl) Linking.openURL(info.storeUrl).catch(() => {}); } },
          ],
        );
      } catch {
        lastCheck = 0; // offline: try again next time
      }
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
        <Button title="Update now" onPress={() => { if (required.storeUrl) Linking.openURL(required.storeUrl).catch(() => {}); }} />
      </View>
    </Modal>
  );
}
