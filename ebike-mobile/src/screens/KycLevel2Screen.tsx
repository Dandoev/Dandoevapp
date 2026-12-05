import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Linking, Platform, Text, TextInput, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Camera, CircleCheck, Phone, ScanFace } from 'lucide-react-native';
import { Banner, Button, Checkbox, IconTile, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { StepDots } from '../components/kyc';
import { font, radius, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';
import { getPhoto } from '../lib/photo';
import type { KycProgress } from '../lib/types';

const RETURN_URL = 'dandoev://kyc-selfie-done';

type Stage = 'loading' | 'selfie' | 'done';

/**
 * KYC step: Selfie & NIN via Mono Prove.
 * The rider enters their 11-digit NIN, opens Mono Prove's live selfie check, and returns
 * once verified. Falls back to photo upload + Mono NIN Lookup if Prove is unavailable.
 */
export default function KycLevel2Screen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'KycLevel2'>();
  const bike = params?.bike;
  const [stage, setStage] = useState<Stage>('loading');
  const [liveAvailable, setLiveAvailable] = useState(true);
  const [nin, setNin] = useState('');
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'crit' | 'warn'; text: string } | null>(null);

  const load = async () => {
    const [s, live] = await Promise.all([
      api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data),
      api<{ data: { enabled: boolean } }>('/api/kyc/mono/liveness').then(r => r.data.enabled).catch(() => false),
    ]);
    setLiveAvailable(live);
    if (s.level2.state === 'verified') {
      await advanceKyc(nav.replace, bike);
      return;
    }
    setStage('selfie');
  };
  useEffect(() => { load().catch(() => setStage('selfie')); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const liveSelfie = async () => {
    if (!/^\d{11}$/.test(nin)) {
      setMessage({ tone: 'crit', text: 'Enter your 11-digit NIN first.' });
      return;
    }
    setBusy(true);
    setMessage(null);
    try {
      const { data } = await api<{ data: { url: string } }>('/api/kyc/mono/liveness', {
        method: 'POST',
        body: { nin, consent: true, returnTo: 'app' },
      });
      const browserResult = await WebBrowser.openAuthSessionAsync(data.url, RETURN_URL);
      let r = await api<{ data: { state: 'pending' | 'done'; status?: string; message?: string } }>('/api/kyc/mono/liveness', {
        method: 'PATCH',
      });
      for (let i = 0; i < 4 && r.data.state === 'pending' && browserResult.type === 'success'; i++) {
        await new Promise(resolve => setTimeout(resolve, 2500));
        r = await api('/api/kyc/mono/liveness', { method: 'PATCH' });
      }
      if (r.data.state === 'pending') {
        setMessage({ tone: 'warn', text: "You didn't finish the Mono selfie check. Tap the button to continue." });
      } else if (r.data.status === 'clear' || r.data.status === 'attention') {
        await advanceKyc(nav.replace, bike);
      } else {
        setMessage({
          tone: 'crit',
          text: r.data.message || "Mono couldn't verify your selfie against your NIN. Try again in good light.",
        });
      }
    } catch (e: any) {
      setMessage({ tone: 'crit', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  /** Fallback when Mono Prove is not switched on: take a selfie and look up NIN directly with Mono. */
  const photoSelfie = async () => {
    const p = await getPhoto('camera', { front: true });
    if (!p?.base64) return;
    setBusy(true);
    try {
      await api('/api/kyc/upload-base64', { method: 'POST', body: { base64: p.base64, type: 'selfie' } });
      nav.replace('KycLevel1', { kind: 'nin', withSelfie: false, ...(bike ? { bike } : {}) });
    } catch (e: any) {
      Alert.alert("Couldn't send", e.message);
    } finally {
      setBusy(false);
    }
  };

  if (stage === 'loading') {
    return (
      <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={c.brandOnSurface} />
        </View>
      </Screen>
    );
  }

  if (stage === 'done') {
    return (
      <Screen
        topBar={<TopBar />}
        footer={
          <>
            <Button title="Continue" onPress={() => advanceKyc(nav.replace, bike)} />
            <Button variant="text" title="Later" onPress={nav.back} />
          </>
        }
      >
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Selfie and NIN done">
            Your face and NIN were verified via Mono. Let&apos;s finish the rest of your KYC.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  const readyLive = /^\d{11}$/.test(nin) && consent;

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title="KYC · Selfie & NIN" onBack={nav.back} />}
        footer={
          <Button
            icon={Camera}
            title={liveAvailable ? 'Start Mono live selfie' : 'Take a selfie'}
            loading={busy}
            disabled={liveAvailable && !readyLive}
            onPress={liveAvailable ? liveSelfie : photoSelfie}
          />
        }
      >
        <Pad>
          <StepDots total={5} current={2} />
          <IconTile icon={ScanFace} size={56} />
          <T v="title1" style={{ marginTop: 18 }}>
            {liveAvailable ? 'NIN & live selfie' : 'Take a selfie'}
          </T>
          <T v="body" style={{ marginTop: 8 }}>
            {liveAvailable
              ? 'Enter your 11-digit NIN and complete a quick live selfie through Mono Prove.'
              : 'Your front camera opens. Take a clear photo of your face.'}
          </T>

          {liveAvailable ? (
            <>
              <TextInput
                value={nin}
                onChangeText={v => {
                  setNin(v.replace(/\D/g, '').slice(0, 11));
                  setMessage(null);
                }}
                keyboardType="number-pad"
                maxLength={11}
                placeholder="11-digit NIN"
                placeholderTextColor={c.ink3}
                accessibilityLabel="NIN number"
                style={{
                  marginTop: 18,
                  height: 58,
                  borderRadius: radius.tile,
                  borderWidth: 1.5,
                  borderColor: c.line,
                  backgroundColor: c.surface,
                  paddingHorizontal: 16,
                  fontFamily: font.semibold,
                  fontSize: 22,
                  letterSpacing: 2,
                  color: c.ink,
                }}
              />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
                <Text style={{ fontFamily: font.medium, fontSize: 13, color: nin.length === 11 ? c.pos : c.ink2 }}>
                  {nin.length} of 11 numbers · Dial *346# if needed
                </Text>
                {Platform.OS === 'android' ? (
                  <Text
                    onPress={() => Linking.openURL('tel:*346%23').catch(() => null)}
                    style={{ fontFamily: font.semibold, fontSize: 13, color: c.brandOnSurface }}
                  >
                    <Phone size={12} color={c.brandOnSurface} /> Dial *346#
                  </Text>
                ) : null}
              </View>
            </>
          ) : null}

          <View style={{ marginTop: 18, gap: 10 }}>
            {['Stand in a bright place', 'Remove your cap, hat or glasses', 'Only your face, no one else'].map(tip => (
              <View key={tip} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <CircleCheck size={20} color={c.pos} />
                <Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>{tip}</Text>
              </View>
            ))}
          </View>

          {message ? (
            <View style={{ marginTop: 16 }}>
              <Banner tone={message.tone}>{message.text}</Banner>
            </View>
          ) : null}

          {liveAvailable ? (
            <View style={{ marginTop: 22 }}>
              <Checkbox checked={consent} onChange={setConsent}>
                <Text style={{ fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: c.ink2 }}>
                  I agree that DandoEV and Mono verify my NIN and match my live selfie to my official record.
                </Text>
              </Checkbox>
            </View>
          ) : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
