import React, { useEffect, useState } from 'react';
import { Alert, Platform, View } from 'react-native';
import { Fingerprint, ScanEye, ScanFace, ShieldCheck, Zap } from 'lucide-react-native';
import { Button, Cell, Group, Pad, Screen, T, TopBar } from '../components/ui';
import { useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { authenticate, biometrics, Biometrics, markSeen, setBiometricLock } from '../lib/security';
import { continueSetup } from '../lib/setup';

/** 3.18 Turn on Face ID — offered once; "Not now" is a real choice and it can be turned on in Profile. */
export default function EnableBiometricsScreen() {
  const c = useTheme();
  const nav = useNav();
  const setup = !!useParams<'EnableBiometrics'>()?.setup;
  const [bio, setBio] = useState<Biometrics | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    biometrics().then(setBio);
  }, []);

  // Whatever this phone uses: Face ID / Touch ID on iPhone, fingerprint on most Android phones.
  const fallback = Platform.OS === 'ios' ? 'Face ID' : 'fingerprint';
  const label = bio?.label ?? fallback;
  const Title = bio?.title ?? (Platform.OS === 'ios' ? 'Face ID' : 'Fingerprint');
  const Icon = bio ? (bio.isFace ? ScanFace : bio.kind === 'iris' ? ScanEye : Fingerprint) : Platform.OS === 'ios' ? ScanFace : Fingerprint;

  const done = async () => {
    await markSeen('EnableBiometrics');
    if (setup) continueSetup(nav, 'EnableBiometrics');
    else nav.back();
  };

  const turnOn = async () => {
    setBusy(true);
    const ok = await authenticate(`Turn on ${label} for DandoEV`).catch(() => false);
    setBusy(false);
    if (!ok) { Alert.alert(`${Title} wasn't turned on`, 'You can try again any time from Profile.'); return; }
    await setBiometricLock(true);
    done();
  };

  return (
    <Screen
      topBar={<TopBar onBack={!setup && nav.canGoBack ? nav.back : undefined} />}
      footer={<><Button title={`Turn on ${Title}`} onPress={turnOn} loading={busy} disabled={!bio?.available} /><Button variant="text" title="Not now" onPress={done} /></>}
    >
      <Pad style={{ alignItems: 'center', paddingTop: 40 }}>
        <View style={{ width: 96, height: 96, borderRadius: 30, backgroundColor: c.tint, alignItems: 'center', justifyContent: 'center' }}>
          <Icon size={48} color={c.brandOnSurface} strokeWidth={1.4} />
        </View>
        <T v="title1" style={{ marginTop: 26, textAlign: 'center' }}>{bio?.isFace || (!bio && Platform.OS === 'ios') ? 'Sign in with a glance' : 'Sign in with a touch'}</T>
        <T v="body" style={{ marginTop: 10, textAlign: 'center', maxWidth: 300 }}>
          {`Use ${label} to open DandoEV instead of typing your password. Your ${bio?.isFace ? 'face data' : bio?.kind === 'iris' ? 'iris data' : 'fingerprint'} never leaves this phone.`}
        </T>
        {bio && !bio.available ? (
          <T v="caption" color={c.warn} style={{ marginTop: 12, textAlign: 'center' }}>
            Set up {label} in your phone's settings first, then come back.
          </T>
        ) : null}
      </Pad>
      <Pad style={{ marginTop: 34 }}>
        <Group>
          <Cell icon={Zap} title="Faster sign‑in" subtitle="No password to remember" />
          <Cell icon={ShieldCheck} title="Safer account" subtitle="Only you can open the app" />
        </Group>
      </Pad>
    </Screen>
  );
}
