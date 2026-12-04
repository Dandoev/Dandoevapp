import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, Platform, Text, TextInput, View } from 'react-native';
import { CircleCheck, Lock, Phone } from 'lucide-react-native';
import { Button, Note, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { StepDots } from '../components/kyc';
import { font, radius, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import type { KycProgress } from '../lib/types';

type Kind = 'bvn' | 'nin';

const COPY: Record<Kind, { title: string; what: string; code: string; dial: string; why: string }> = {
  bvn: {
    title: 'Type your BVN',
    what: 'Your BVN is an 11-number code from your bank.',
    code: '*565*0#',
    dial: 'tel:*565*0%23',
    why: 'We use it to check your name. We can never take money from your bank with it.',
  },
  nin: {
    title: 'Type your NIN',
    what: 'Your NIN is the 11-number code on your NIN slip or ID card.',
    code: '*346#',
    dial: 'tel:*346%23',
    why: 'We use it to check that this account is really you.',
  },
};

/**
 * One number, as simple as possible: a big box, the code to dial if they don't know it, and an answer
 * straight away.
 *   kind 'bvn' — Level 1, step 3 of 3 (after the delivery company)
 *   kind 'nin' — Level 2, step 1 of 2 (before the live selfie, which is matched to the NIN photo)
 */
export default function KycLevel1Screen() {
  const c = useTheme();
  const nav = useNav();
  const asked = useParams<'KycLevel1'>()?.kind;
  const [kind, setKind] = useState<Kind | 'done' | null>(null);
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nameFound, setNameFound] = useState<string | null>(null);

  // Show the number asked for, unless it's already checked.
  useEffect(() => {
    const want: Kind = asked ?? 'bvn';
    api<{ data: KycProgress }>('/api/kyc/status')
      .then(r => {
        const done = want === 'bvn' ? r.data.level1.bvn === 'verified' : r.data.level1.nin === 'verified';
        if (!done) setKind(want);
        else if (want === 'nin') nav.replace('KycLevel2');
        else setKind('done');
      })
      .catch(() => setKind(want));
  }, [asked]);

  const check = async () => {
    if (kind !== 'bvn' && kind !== 'nin') return;
    if (number.length !== 11) { setError('It must be 11 numbers. Count them again.'); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await api<{ data: { nameOnRecord?: string | null } }>('/api/kyc/level1', { method: 'POST', body: { kind, number } });
      setNameFound(r.data.nameOnRecord ?? null);
      setNumber('');
      if (kind === 'nin') nav.replace('KycLevel2'); // straight on to the selfie
      else setKind('done');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (kind === null) {
    return <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={c.brandOnSurface} /></View></Screen>;
  }

  if (kind === 'done') {
    return (
      <Screen topBar={<TopBar />} footer={<>
        <Button title="Next: Level 2" onPress={() => nav.replace('KycLevel1', { kind: 'nin' })} />
        <Button variant="text" title="Later" onPress={nav.back} />
      </>}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Level 1 done">
            {nameFound ? `BVN checked for ${nameFound}. ` : 'Your BVN is checked. '}Next, Level 2: type your NIN and take a selfie.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  const t = COPY[kind];
  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title={kind === 'bvn' ? 'Level 1 · Company and BVN' : 'Level 2 · NIN and selfie'} onBack={nav.back} />}
        footer={<Button title="Check" onPress={check} loading={busy} disabled={number.length !== 11} />}>
        <Pad>
          {kind === 'bvn' ? <StepDots total={3} current={2} /> : <StepDots total={2} current={0} />}
          <T v="title1">{t.title}</T>
          <T v="body" style={{ marginTop: 8 }}>{t.what}</T>

          <TextInput
            value={number}
            onChangeText={v => { setNumber(v.replace(/\D/g, '').slice(0, 11)); setError(null); }}
            keyboardType="number-pad"
            maxLength={11}
            autoFocus
            placeholder="00000000000"
            placeholderTextColor={c.ink3}
            accessibilityLabel={t.title}
            style={{
              marginTop: 22, height: 64, borderRadius: radius.tile, borderWidth: 2, borderColor: error ? c.crit : c.brandOnSurface,
              backgroundColor: c.surface, paddingHorizontal: 18, fontFamily: font.semibold, fontSize: 26, letterSpacing: 3, color: c.ink,
            }}
          />
          <Text style={{ fontFamily: font.medium, fontSize: 14, color: number.length === 11 ? c.pos : c.ink2, marginTop: 8 }}>
            {number.length} of 11 numbers
          </Text>
          {error ? <Text style={{ fontFamily: font.medium, fontSize: 15, color: c.crit, marginTop: 10, lineHeight: 21 }}>{error}</Text> : null}

          <View style={{ marginTop: 22, padding: 16, borderRadius: radius.card, backgroundColor: c.tint }}>
            <Text style={{ fontFamily: font.semibold, fontSize: 16, color: c.ink }}>Don't know it?</Text>
            <Text style={{ fontFamily: font.regular, fontSize: 15, color: c.ink2, marginTop: 4, lineHeight: 21 }}>
              Dial <Text style={{ fontFamily: font.bold, color: c.ink }}>{t.code}</Text> {kind === 'bvn' ? 'on the phone number linked to your bank.' : 'on the phone number linked to your NIN.'}
            </Text>
            {Platform.OS === 'android' ? (
              <Button small variant="secondary" icon={Phone} title={`Dial ${t.code}`} onPress={() => Linking.openURL(t.dial).catch(() => null)} style={{ marginTop: 12, alignSelf: 'flex-start', paddingHorizontal: 16 }} />
            ) : null}
          </View>
          <Note icon={Lock}>{t.why}</Note>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
