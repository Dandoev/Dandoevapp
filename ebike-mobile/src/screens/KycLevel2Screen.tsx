import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import Svg, { Circle, Path } from 'react-native-svg';
import {
  AlertTriangle,
  Camera,
  Check,
  CircleCheck,
  Clock,
  Glasses,
  Lock,
  Phone,
  RefreshCw,
  ScanFace,
  ShieldCheck,
  Sun,
  UserCheck,
  X,
} from 'lucide-react-native';
import {
  Avatar,
  Banner,
  Button,
  Card,
  Checkbox,
  Chip,
  HeroBackground,
  Note,
  Pad,
  Screen,
  StatusHeader,
  STROKE,
  T,
  TopBar,
} from '../components/ui';
import { StepDots } from '../components/kyc';
import { font, radius, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api, apiForm } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';
import { getPhoto } from '../lib/photo';
import type { KycProgress } from '../lib/types';

const RETURN_URL = 'dandoev://kyc-selfie-done';

type Stage = 'loading' | 'selfie' | 'verifying' | 'pending_review' | 'done';

/** Minimal corner-bracket reticle frame for the biometric hero card. */
function FaceScanReticle({ color }: { color: string }) {
  return (
    <View style={{ width: 88, height: 88, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={88} height={88} viewBox="0 0 88 88" style={{ position: 'absolute' }}>
        <Path d="M18 6 H10 A4 4 0 0 0 6 10 V18" stroke={color} strokeWidth={2.5} strokeLinecap="round" fill="none" />
        <Path d="M70 6 H78 A4 4 0 0 1 82 10 V18" stroke={color} strokeWidth={2.5} strokeLinecap="round" fill="none" />
        <Path d="M18 82 H10 A4 4 0 0 1 6 78 V70" stroke={color} strokeWidth={2.5} strokeLinecap="round" fill="none" />
        <Path d="M70 82 H78 A4 4 0 0 0 82 78 V70" stroke={color} strokeWidth={2.5} strokeLinecap="round" fill="none" />
        <Circle cx={44} cy={44} r={28} stroke="rgba(255,255,255,0.2)" strokeWidth={1.2} strokeDasharray="4 4" fill="rgba(255,255,255,0.06)" />
      </Svg>
      <ScanFace size={34} color="#FFFFFF" strokeWidth={1.6} />
    </View>
  );
}

/**
 * KYC step: Selfie & NIN.
 * The rider enters their 11-digit NIN, then:
 *  - Dojah (once its keys are saved in Admin → Integrations): the front camera opens, the selfie
 *    goes to our server, and Dojah matches it to the NIMC photo and checks it is live. The
 *    answer comes back straight away.
 *  - otherwise Mono Prove: its live selfie page opens, and we check the result on return.
 * Falls back to a selfie photo for staff review if neither is available.
 */
export default function KycLevel2Screen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'KycLevel2'>();
  const bike = params?.bike;
  const [stage, setStage] = useState<Stage>('loading');
  const [liveAvailable, setLiveAvailable] = useState(true);
  const [provider, setProvider] = useState<'mono' | 'dojah'>('mono');
  const providerName = provider === 'dojah' ? 'Dojah' : 'Mono';
  const [nin, setNin] = useState('');
  const [ninFocused, setNinFocused] = useState(false);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: 'crit' | 'warn'; text: string } | null>(null);
  // Mono keeps the selfie on its own page, so riders with no profile photo are asked for one after it passes.
  const [noPhotoYet, setNoPhotoYet] = useState(false);
  const [newPhoto, setNewPhoto] = useState<string | null>(null);

  const load = async () => {
    const [s, live, hasPhoto] = await Promise.all([
      api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data),
      api<{ data: { enabled: boolean; provider?: 'mono' | 'dojah' | null } }>('/api/kyc/mono/liveness').then(r => r.data).catch(() => null),
      api<{ data: { url: string | null } }>('/api/user/photo').then(r => !!r.data.url).catch(() => true), // unknown: don't ask
    ]);
    setNoPhotoYet(!hasPhoto);
    setLiveAvailable(!!live?.enabled);
    setProvider(live?.provider === 'dojah' ? 'dojah' : 'mono');
    if (s.level2.state === 'verified') {
      await advanceKyc(nav.replace, bike);
      return;
    }
    if (s.level2.state === 'pending' && s.level2.method === 'mono') { // any automatic check (Mono or Dojah)
      setStage('pending_review');
      return;
    }
    setStage('selfie');
  };
  useEffect(() => { load().catch(() => setStage('selfie')); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const pollStatus = async (retries = 4) => {
    let r = await api<{ data: { state: 'pending' | 'done'; status?: string; message?: string } }>('/api/kyc/mono/liveness', {
      method: 'PATCH',
    });
    for (let i = 0; i < retries && r.data.state === 'pending'; i++) {
      await new Promise(resolve => setTimeout(resolve, 2500));
      r = await api('/api/kyc/mono/liveness', { method: 'PATCH' });
    }
    return r.data;
  };

  /** Show the result of a finished check. */
  const showOutcome = (outcome: { state: 'pending' | 'done'; status?: string; message?: string }) => {
    if (outcome.state === 'pending') {
      setStage('selfie');
      setMessage({ tone: 'warn', text: "You didn't finish the selfie check yet. Tap below to finish or try again." });
    } else if (outcome.status === 'clear') {
      setMessage(null);
      setStage('done');
    } else if (outcome.status === 'attention') {
      setStage('pending_review');
    } else {
      setStage('selfie');
      setMessage({ tone: 'crit', text: outcome.message || "We couldn't verify your selfie against your NIN. Try again in good light." });
    }
  };

  /** Dojah: take the selfie here and send it; the answer comes back in the same call. */
  const dojahSelfie = async () => {
    const p = await getPhoto('camera', { front: true });
    if (!p?.base64) return;
    setBusy(true);
    setStage('verifying');
    try {
      const r = await api<{ data: { state: 'done'; status: string; message?: string } }>('/api/kyc/dojah/selfie', {
        method: 'POST',
        body: { nin, consent: true, image: p.base64 },
      });
      showOutcome(r.data);
    } catch (e: any) {
      setStage('selfie');
      setMessage({ tone: 'crit', text: e.message || 'Could not run the face check. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  /** After Mono passes: take the profile photo. Optional, and it can be changed in Profile. */
  const takeProfilePhoto = async () => {
    const p = await getPhoto('camera', { front: true, crop: true });
    if (!p) return;
    setBusy(true);
    setMessage(null);
    try {
      const form = new FormData();
      form.append('file', { uri: p.uri, name: p.name, type: p.type } as any);
      await apiForm('/api/user/photo', form);
      setNewPhoto(p.uri);
    } catch (e: any) {
      setMessage({ tone: 'crit', text: e.message || "We couldn't save your photo. Please try again." });
    } finally {
      setBusy(false);
    }
  };

  const liveSelfie = async () => {
    if (!/^\d{11}$/.test(nin)) {
      setMessage({ tone: 'crit', text: 'Enter your 11-digit NIN first.' });
      return;
    }
    setMessage(null);
    if (provider === 'dojah') return dojahSelfie();
    setBusy(true);
    try {
      const { data } = await api<{ data: { url: string } }>('/api/kyc/mono/liveness', {
        method: 'POST',
        body: { nin, consent: true, returnTo: 'app' },
      });
      const browserResult = await WebBrowser.openAuthSessionAsync(data.url, RETURN_URL);
      setStage('verifying');
      showOutcome(await pollStatus(browserResult.type === 'success' ? 4 : 1));
    } catch (e: any) {
      setStage('selfie');
      setMessage({ tone: 'crit', text: e.message || 'Could not start the Mono check. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  const refreshPending = async () => {
    setBusy(true);
    setMessage(null);
    try {
      // Dojah answers at once: a check under review is only finished by staff, so read the status.
      if (provider === 'dojah') {
        const s = await api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data);
        if (s.level2.state === 'verified') setStage('done');
        else if (s.level2.state === 'pending') setMessage({ tone: 'warn', text: 'Still under review. You can continue the rest of your KYC steps while we finish.' });
        else { setStage('selfie'); setMessage({ tone: 'crit', text: 'Our team could not confirm your face check. Please try again.' }); }
        return;
      }
      const outcome = await pollStatus(1);
      if (outcome.state === 'done' && outcome.status === 'clear') {
        setStage('done');
      } else if (outcome.state === 'done' && outcome.status !== 'attention') {
        setStage('selfie');
        setMessage({
          tone: 'crit',
          text: outcome.message || "We couldn't confirm your selfie. Please try again in good light.",
        });
      } else {
        setMessage({ tone: 'warn', text: 'Still under review. You can continue the rest of your KYC steps while we finish.' });
      }
    } catch (e: any) {
      setMessage({ tone: 'crit', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  /** Fallback when no automatic check is switched on, or the rider prefers a photo for staff. */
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

  if (stage === 'loading' || stage === 'verifying') {
    return (
      <Screen scroll={false} topBar={<TopBar title="KYC · Selfie & NIN" onBack={stage === 'loading' ? nav.back : undefined} />}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}>
          <View style={{ width: 76, height: 76, borderRadius: 24, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
            <ActivityIndicator size="large" color={c.brandOnSurface} />
          </View>
          <T v="title2" style={{ marginTop: 22, textAlign: 'center' }}>
            {stage === 'verifying' ? `Confirming your selfie with ${providerName}…` : 'Preparing face check…'}
          </T>
          <T v="body" style={{ marginTop: 8, textAlign: 'center' }}>
            {stage === 'verifying'
              ? 'Matching your live selfie with your NIMC record. This takes just a few seconds.'
              : 'Checking your verification status.'}
          </T>
        </View>
      </Screen>
    );
  }

  if (stage === 'pending_review') {
    return (
      <Screen
        topBar={<TopBar title="KYC · Selfie & NIN" onBack={nav.back} />}
        footer={
          <>
            <Button title="Continue KYC" onPress={() => advanceKyc(nav.replace, bike)} />
            <Button variant="secondary" icon={RefreshCw} title="Check status" loading={busy} onPress={refreshPending} />
          </>
        }
      >
        <Pad style={{ paddingTop: 24 }}>
          <StepDots total={5} current={2} />
          <StatusHeader icon={Clock} tone="warn" title="Face check under review">
            Your selfie and NIN were submitted and are being reviewed by our team. This usually takes less than a day.
          </StatusHeader>
          {message ? (
            <View style={{ marginTop: 18 }}>
              <Banner tone={message.tone}>{message.text}</Banner>
            </View>
          ) : null}
          <Note icon={ShieldCheck} iconColor={c.pos}>
            You don&apos;t need to wait here — tap Continue KYC to complete the remaining steps right away.
          </Note>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'done') {
    // With Dojah the server uses the selfie itself, so only Mono riders are asked.
    const askPhoto = provider === 'mono' && noPhotoYet;
    const next = () => advanceKyc(nav.replace, bike);
    return (
      <Screen
        topBar={<TopBar />}
        footer={
          askPhoto && !newPhoto ? (
            <>
              <Button icon={Camera} title="Take your profile photo" loading={busy} onPress={takeProfilePhoto} />
              <Button variant="text" title="Skip for now" disabled={busy} onPress={next} />
            </>
          ) : (
            <>
              <Button title="Continue KYC" disabled={busy} onPress={next} />
              {newPhoto
                ? <Button variant="text" title="Retake photo" loading={busy} onPress={takeProfilePhoto} />
                : <Button variant="text" title="Later" onPress={nav.back} />}
            </>
          )
        }
      >
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Selfie & NIN verified">
            Your face matched your NIMC record. {askPhoto && !newPhoto ? 'Now add a profile photo.' : <>Let&apos;s finish the rest of your KYC.</>}
          </StatusHeader>
          {askPhoto ? (
            <Card style={{ marginTop: 22, padding: 20, alignItems: 'center' }}>
              {newPhoto ? (
                <Avatar key={newPhoto} label="" size={112} uri={newPhoto} />
              ) : (
                <View style={{ width: 112, height: 112, borderRadius: 56, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
                  <Camera size={36} color={c.brandOnSurface} strokeWidth={STROKE} />
                </View>
              )}
              <T v="body" style={{ marginTop: 14, textAlign: 'center' }}>
                {newPhoto
                  ? 'Your profile photo is saved. You can change it any time in Profile.'
                  : 'It shows on your profile in the DandoEv apps and helps our staff recognise you. Only you and DandoEv staff can see it.'}
              </T>
            </Card>
          ) : null}
          {message ? (
            <View style={{ marginTop: 18 }}>
              <Banner tone={message.tone}>{message.text}</Banner>
            </View>
          ) : null}
        </Pad>
      </Screen>
    );
  }

  const ninValid = /^\d{11}$/.test(nin);
  const readyLive = ninValid && consent;

  const tips = [
    { icon: Sun, title: 'Bright light', sub: 'Face evenly lit' },
    { icon: Glasses, title: 'Clear face', sub: 'No cap or glasses' },
    { icon: UserCheck, title: 'Only you', sub: 'Alone in frame' },
  ];

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen
        topBar={<TopBar title="KYC · Selfie & NIN" onBack={nav.back} />}
        footer={
          <>
            <Button
              icon={Camera}
              title={!liveAvailable ? 'Take a selfie' : provider === 'dojah' ? 'Take selfie & verify' : 'Start live face check'}
              loading={busy}
              disabled={liveAvailable && !readyLive}
              onPress={liveAvailable ? liveSelfie : photoSelfie}
            />
            {liveAvailable && message ? (
              <Button variant="text" title="Having trouble? Upload a selfie photo instead" disabled={busy} onPress={photoSelfie} />
            ) : null}
          </>
        }
      >
        <Pad>
          <StepDots total={5} current={2} />

          {/* Biometric Hero Card */}
          <View style={{ borderRadius: 24, overflow: 'hidden', padding: 20, marginBottom: 18 }}>
            <HeroBackground />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
              <FaceScanReticle color="#9A9DF7" />
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                  <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: 'rgba(154,157,247,0.18)', borderWidth: 1, borderColor: 'rgba(154,157,247,0.32)' }}>
                    <Text style={{ fontFamily: font.semibold, fontSize: 10.5, letterSpacing: 0.7, color: '#C6C8FA' }}>
                      {providerName.toUpperCase()} BIOMETRIC
                    </Text>
                  </View>
                  <Text style={{ fontFamily: font.medium, fontSize: 12, color: 'rgba(255,255,255,0.65)' }}>~20 sec</Text>
                </View>
                <Text style={{ fontFamily: font.semibold, fontSize: 21, lineHeight: 26, color: '#FFFFFF', letterSpacing: -0.3 }}>
                  {liveAvailable ? 'Verify NIN & live face' : 'Take a quick selfie'}
                </Text>
                <Text style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: 'rgba(255,255,255,0.75)', marginTop: 4 }}>
                  {liveAvailable
                    ? provider === 'dojah'
                      ? 'Take a selfie: we match it with your NIMC record and check it\u2019s really you.'
                      : 'Instant NIMC identity & liveness check with Mono Prove.'
                    : 'Your front camera opens so our team can confirm your face.'}
                </Text>
              </View>
            </View>
          </View>

          {message ? (
            <View style={{ marginBottom: 16 }}>
              <Banner tone={message.tone} icon={AlertTriangle}>
                {message.text}
              </Banner>
            </View>
          ) : null}

          {liveAvailable ? (
            <Card style={{ padding: 16, marginBottom: 16 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                <Text style={{ fontFamily: font.semibold, fontSize: 15, color: c.ink }}>1. National Identity Number (NIN)</Text>
                <Chip
                  label={ninValid ? '11 / 11' : `${nin.length} / 11`}
                  tone={ninValid ? 'pos' : 'info'}
                  dot={false}
                />
              </View>

              <View
                style={{
                  height: 58,
                  borderRadius: radius.tile,
                  borderWidth: ninFocused || ninValid ? 1.8 : 1.2,
                  borderColor: ninValid ? c.pos : ninFocused ? c.brandOnSurface : c.line,
                  backgroundColor: c.paper,
                  paddingHorizontal: 14,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                }}
              >
                <TextInput
                  value={nin}
                  onChangeText={v => {
                    setNin(v.replace(/\D/g, '').slice(0, 11));
                    setMessage(null);
                  }}
                  onFocus={() => setNinFocused(true)}
                  onBlur={() => setNinFocused(false)}
                  keyboardType="number-pad"
                  maxLength={11}
                  placeholder="Enter 11-digit NIN"
                  placeholderTextColor={c.ink3}
                  accessibilityLabel="NIN number"
                  style={{
                    flex: 1,
                    fontFamily: font.semibold,
                    fontSize: 21,
                    letterSpacing: 2,
                    color: c.ink,
                    fontVariant: ['tabular-nums'],
                  }}
                />
                {nin.length > 0 ? (
                  <Pressable
                    onPress={() => {
                      setNin('');
                      setMessage(null);
                    }}
                    hitSlop={8}
                    accessibilityLabel="Clear NIN"
                    style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: c.stone, alignItems: 'center', justifyContent: 'center' }}
                  >
                    {ninValid ? <Check size={15} color={c.pos} strokeWidth={2.5} /> : <X size={14} color={c.ink2} />}
                  </Pressable>
                ) : null}
              </View>

              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 10 }}>
                <Text style={{ fontFamily: font.regular, fontSize: 13, color: c.ink2 }}>
                  Forgot your NIN? Dial <Text style={{ fontFamily: font.semibold, color: c.ink }}>*346#</Text>
                </Text>
                {Platform.OS === 'android' ? (
                  <Pressable
                    onPress={() => Linking.openURL('tel:*346%23').catch(() => null)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 8, backgroundColor: c.tint }}
                  >
                    <Phone size={12} color={c.brandOnSurface} strokeWidth={STROKE} />
                    <Text style={{ fontFamily: font.semibold, fontSize: 12.5, color: c.brandOnSurface }}>Dial *346#</Text>
                  </Pressable>
                ) : null}
              </View>
            </Card>
          ) : null}

          {/* 3-column Readiness Guide */}
          <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.ink, marginBottom: 10 }}>
            {liveAvailable ? '2. Quick camera checklist' : 'Camera checklist'}
          </Text>
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 18 }}>
            {tips.map(({ icon: Icon, title, sub }) => (
              <Card key={title} style={{ flex: 1, padding: 12, alignItems: 'center' }}>
                <View style={{ width: 38, height: 38, borderRadius: 12, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center', marginBottom: 8 }}>
                  <Icon size={19} color={c.brandOnSurface} strokeWidth={STROKE} />
                </View>
                <Text style={{ fontFamily: font.semibold, fontSize: 13, color: c.ink, textAlign: 'center' }}>{title}</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 11.5, color: c.ink2, textAlign: 'center', marginTop: 2 }}>{sub}</Text>
              </Card>
            ))}
          </View>

          {liveAvailable ? (
            <Card style={{ padding: 14, backgroundColor: c.tint, borderColor: 'transparent' }}>
              <Checkbox checked={consent} onChange={setConsent}>
                <Text style={{ fontFamily: font.regular, fontSize: 13.5, lineHeight: 19, color: c.ink }}>
                  I agree that DandoEv and {providerName} verify my NIN and match my live selfie with my official NIMC record.
                </Text>
              </Checkbox>
            </Card>
          ) : null}

          <Note icon={Lock}>
            Your NIN and live selfie are encrypted end-to-end and never shared publicly.
            {provider === 'dojah' || !liveAvailable ? ' If you have no profile photo yet, we use this selfie. You can change or remove it any time in Profile.' : ''}
          </Note>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
