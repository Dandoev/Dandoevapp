import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Camera, CircleCheck, ScanFace } from 'lucide-react-native';
import { Banner, Button, Checkbox, IconTile, Note, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { StepDots } from '../components/kyc';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { getPhoto } from '../lib/photo';
import type { KycProgress } from '../lib/types';

const RETURN_URL = 'dandoev://kyc-selfie-done';

type Stage = 'loading' | 'selfie' | 'done';

/**
 * Level 2, step 2 of 2: a live selfie, matched automatically to the photo on the NIN record.
 * That match proves who they are, so no ID card photo is needed. (Step 1, the NIN, is KycLevel1 with kind 'nin'.)
 */
export default function KycLevel2Screen() {
  const c = useTheme();
  const nav = useNav();
  const [stage, setStage] = useState<Stage>('loading');
  const [liveAvailable, setLiveAvailable] = useState(true);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'crit' | 'warn'; text: string } | null>(null);

  const load = async () => {
    const [s, live] = await Promise.all([
      api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data),
      api<{ data: { enabled: boolean } }>('/api/kyc/bytid/liveness').then(r => r.data.enabled).catch(() => false),
    ]);
    setLiveAvailable(live);
    // The selfie is matched to the NIN photo, so the NIN comes first.
    if (s.level1.nin !== 'verified') { nav.replace('KycLevel1', { kind: 'nin' }); return; }
    const selfieDone = s.level2.selfie === 'verified' || s.level2.selfie === 'pending';
    setStage(selfieDone ? 'done' : 'selfie');
  };
  useEffect(() => { load().catch(() => setStage('selfie')); }, []);

  const liveSelfie = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const { data } = await api<{ data: { url: string } }>('/api/kyc/bytid/liveness', { method: 'POST', body: { consent: true, returnTo: 'app' } });
      await WebBrowser.openAuthSessionAsync(data.url, RETURN_URL);
      const r = await api<{ data: { state: 'pending' | 'done'; status?: string; message?: string } }>('/api/kyc/bytid/liveness', { method: 'PATCH' });
      if (r.data.state === 'pending') {
        setMessage({ tone: 'warn', text: "You didn't finish the selfie. Tap the button to try again." });
      } else if (r.data.status === 'clear' || r.data.status === 'attention') {
        setStage('done');
      } else {
        setMessage({ tone: 'crit', text: r.data.message || "Your face didn't match your NIN photo. Try again in good light, with nothing covering your face." });
      }
    } catch (e: any) {
      setMessage({ tone: 'crit', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  /** When the live check isn't switched on: a plain selfie photo. */
  const photoSelfie = async () => {
    const p = await getPhoto('camera', { front: true });
    if (!p?.base64) return;
    setBusy(true);
    try {
      await api('/api/kyc/upload-base64', { method: 'POST', body: { base64: p.base64, type: 'selfie' } });
      setStage('done');
    } catch (e: any) {
      Alert.alert("Couldn't send", e.message);
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'loading') {
    return <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={c.brandOnSurface} /></View></Screen>;
  }

  if (stage === 'done') {
    return (
      <Screen topBar={<TopBar />} footer={<>
        <Button title="Next: Level 3" onPress={() => nav.replace('KycLevel3')} />
        <Button variant="text" title="Later" onPress={nav.back} />
      </>}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Level 2 done">Your NIN and selfie are checked. Your NIN works as your ID, so you don't need to send an ID card.</StatusHeader>
        </Pad>
      </Screen>
    );
  }

  const banner = message ? <View style={{ marginTop: 16 }}><Banner tone={message.tone}>{message.text}</Banner></View> : null;

  return (
    <Screen topBar={<TopBar title="Level 2 · NIN and selfie" onBack={nav.back} />}
      footer={<Button icon={Camera} title={liveAvailable ? 'Start selfie' : 'Take a selfie'} loading={busy}
        disabled={liveAvailable && !consent} onPress={liveAvailable ? liveSelfie : photoSelfie} />}>
      <Pad>
        <StepDots total={2} current={1} />
        <IconTile icon={ScanFace} size={56} />
        <T v="title1" style={{ marginTop: 18 }}>Take a selfie</T>
        <T v="body" style={{ marginTop: 8 }}>
          {liveAvailable ? 'Your camera opens. Look at the screen and do what it says (blink or turn your head).' : 'Your front camera opens. Take a clear photo of your face.'}
        </T>
        <View style={{ marginTop: 18, gap: 10 }}>
          {['Stand in a bright place', 'Remove your cap, hat or glasses', 'Only your face, no one else'].map(tip => (
            <View key={tip} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
              <CircleCheck size={20} color={c.pos} />
              <Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>{tip}</Text>
            </View>
          ))}
        </View>
        {banner}
        {liveAvailable ? (
          <View style={{ marginTop: 22 }}>
            <Checkbox checked={consent} onChange={setConsent}>
              <Text style={{ fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: c.ink2 }}>
                I agree that DandoEV checks my face against the photo on my NIN record.
              </Text>
            </Checkbox>
          </View>
        ) : null}
      </Pad>
    </Screen>
  );
}
