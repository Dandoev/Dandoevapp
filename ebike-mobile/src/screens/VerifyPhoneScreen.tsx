import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { CircleCheck, Smartphone } from 'lucide-react-native';
import { Button, Field, IconTile, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { CodeBoxes, Keypad } from '../components/inputs';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { supabase } from '../lib/supabase';
import { rememberedUser, rememberUser } from '../lib/auth';
import { markSeen } from '../lib/security';
import { continueSetup, remainingSetup } from '../lib/setup';
import type { Me } from '../lib/types';

type Stage = 'loading' | 'number' | 'code' | 'done';

/** 3.4 Verify phone — six-digit code with a built-in keypad and a visible resend timer. */
export default function VerifyPhoneScreen() {
  const c = useTheme();
  const nav = useNav();
  const setup = !!useParams<'VerifyPhone'>()?.setup;
  const [stage, setStage] = useState<Stage>('loading');
  const [phone, setPhone] = useState('');
  const [masked, setMasked] = useState('');
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);
  const [stepLabel, setStepLabel] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (setup) remainingSetup().then(r => setStepLabel(`Step 1 of ${Math.max(r.length, 1)}`)).catch(() => null);
    Promise.all([api<{ user: Me }>('/api/auth/me'), supabase.auth.getUser()])
      .then(([r, { data }]) => {
        if (r.user.isPhoneVerified) { setStage('done'); return; }
        // Fall back to the number given at sign-up.
        const given = r.user.phone ?? (data.user?.user_metadata?.phone as string | undefined) ?? '';
        const local = given.replace(/^\+234/, '0');
        setPhone(local);
        setStage('number');
      })
      .catch(() => setStage('number'));
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [setup]);

  const startTimer = (seconds: number) => {
    setResendIn(seconds);
    if (timer.current) clearInterval(timer.current);
    timer.current = setInterval(() => setResendIn(s => {
      if (s <= 1 && timer.current) clearInterval(timer.current);
      return Math.max(0, s - 1);
    }), 1000);
  };

  const send = async () => {
    setError(null);
    setBusy(true);
    try {
      const res = await api<{ data: { phone: string; resendAfter: number } }>('/api/user/phone/send-code', { method: 'POST', body: { phone: phone.trim() } });
      setMasked(res.data.phone);
      setCode('');
      setStage('code');
      startTimer(res.data.resendAfter);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const verify = async (value: string) => {
    setBusy(true);
    setError(null);
    try {
      await api('/api/user/phone/verify', { method: 'POST', body: { code: value } });
      // From now on this phone signs in with the number.
      const saved = await rememberedUser();
      await rememberUser({ method: 'phone', identifier: phone.trim(), firstName: saved?.firstName ?? null });
      setStage('done');
    } catch (e: any) {
      setError(e.message);
      setCode('');
    } finally {
      setBusy(false);
    }
  };

  const onKey = (d: string) => {
    if (busy || code.length >= 6) return;
    const next = code + d;
    setCode(next);
    setError(null);
    if (next.length === 6) verify(next);
  };

  const finish = async () => {
    await markSeen('VerifyPhone');
    if (setup) continueSetup(nav, 'VerifyPhone');
    else nav.back();
  };

  const top = <TopBar title={stepLabel ?? undefined} onBack={!setup && nav.canGoBack ? nav.back : undefined}
    right={setup && stage !== 'done' ? <Text onPress={finish} style={{ fontFamily: font.medium, fontSize: 15, color: c.brandOnSurface }}>Later</Text> : undefined} />;

  if (stage === 'loading') {
    return <Screen scroll={false} topBar={top}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color={c.brandOnSurface} /></View></Screen>;
  }

  if (stage === 'done') {
    return (
      <Screen topBar={top} footer={<Button title="Continue" onPress={finish} />}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Phone verified">
            We'll use this number for payment reminders and to keep your account safe.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'number') {
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen topBar={top} footer={<Button title="Send code" onPress={send} loading={busy} />}>
          <Pad style={{ paddingTop: 8 }}>
            <IconTile icon={Smartphone} size={52} />
            <T v="title1" style={{ marginTop: 20 }}>Verify your phone</T>
            <T v="body" style={{ marginTop: 8, marginBottom: 26 }}>We'll text you a 6‑digit code. Your number is used for reminders and to protect your account.</T>
            <Field
              label="Phone number"
              value={phone}
              onChangeText={setPhone}
              placeholder="0803 123 4567"
              keyboardType="phone-pad"
              autoComplete="tel"
              textContentType="telephoneNumber"
              prefix={<Text style={{ fontFamily: font.medium, fontSize: 16, color: c.ink }}>+234</Text>}
              error={error}
              onSubmitEditing={send}
            />
          </Pad>
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  return (
    <Screen scroll={false} topBar={top}>
      <Pad style={{ paddingTop: 8 }}>
        <T v="title1">Enter the code</T>
        <T v="body" style={{ marginTop: 8 }}>
          We sent a 6‑digit code to <Text style={{ fontFamily: font.semibold, color: c.ink }}>{masked}</Text>
        </T>
        <View style={{ marginTop: 32 }}><CodeBoxes value={code} error={!!error} /></View>
        <View style={{ minHeight: 44, marginTop: 14 }}>
          {busy ? <ActivityIndicator color={c.brandOnSurface} style={{ alignSelf: 'flex-start' }} />
            : error ? <T v="caption" color={c.crit}>{error}</T> : null}
        </View>
        <T v="caption">
          Didn't get it?{' '}
          {resendIn > 0
            ? <Text style={{ fontVariant: ['tabular-nums'] }}>Resend in 0:{String(resendIn).padStart(2, '0')}</Text>
            : <Text onPress={send} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Resend code</Text>}
          {'  ·  '}
          <Text onPress={() => { setStage('number'); setError(null); }} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Change number</Text>
        </T>
      </Pad>
      <View style={{ flex: 1 }} />
      <View style={{ paddingBottom: Platform.OS === 'android' ? 18 : 30 }}>
        <Keypad onKey={onKey} onDelete={() => { setCode(v => v.slice(0, -1)); setError(null); }} />
      </View>
    </Screen>
  );
}
