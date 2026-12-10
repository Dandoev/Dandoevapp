import React, { useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { CircleCheck, Fingerprint, Lock, Mail, Phone } from 'lucide-react-native';
import { Button, Cell, Field, Group, IconTile, Note, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { CodeBoxes, Keypad } from '../components/inputs';
import { StepDots } from '../components/kyc';
import { font, useTheme } from '../theme';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';

type Method = { method: 'phone' | 'phone_1' | 'alternate_phone' | 'email'; hint: string };
type Status = { verificationId: string; status: string; bvnLast4: string };
type Stage = 'bvn' | 'method' | 'code' | 'verified';

/**
 * Level 2, step 3 of 3 (after the selfie and NIN): BVN check through Mono. Enter the BVN, pick where the bank sends
 * a code, then enter it. If the BVN details don't match the profile, the rider is told
 * what didn't match and can try again (there is no staff review).
 */
export default function VerifyBvnScreen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'VerifyBvn'>();
  const bike = params?.bike;
  const [stage, setStage] = useState<Stage>('bvn');
  const [bvn, setBvn] = useState('');
  const [status, setStatus] = useState<Status | null>(null);
  const [methods, setMethods] = useState<Method[]>([]);
  const [sentTo, setSentTo] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = async () => {
    if (!/^\d{11}$/.test(bvn)) { setError('Your BVN is 11 digits. Dial *565*0# to get it.'); return; }
    setError(null);
    setBusy('start');
    try {
      const res = await api<{ data: Status & { methods: Method[] } }>('/api/kyc/bvn/start', { method: 'POST', body: { bvn } });
      setStatus(res.data);
      setMethods(res.data.methods.filter(m => m.method !== 'alternate_phone'));
      setStage('method');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setBusy(null);
    }
  };

  const send = async (m: Method) => {
    if (!status) return;
    setBusy(m.method);
    setError(null);
    try {
      await api('/api/kyc/bvn/send-code', { method: 'POST', body: { verificationId: status.verificationId, method: m.method } });
      setSentTo(m.hint);
      setCode('');
      setStage('code');
    } catch (e: any) {
      setError(e.message);
      if (/expired/i.test(e.message)) setStage('bvn');
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (otp: string) => {
    if (!status) return;
    setBusy('confirm');
    setError(null);
    try {
      const res = await api<{ message?: string; data: Status }>('/api/kyc/bvn/confirm', { method: 'POST', body: { verificationId: status.verificationId, otp } });
      if (res.data.status === 'verified') { await advanceKyc(nav.replace, bike); return; }
      else { setStage('bvn'); setBvn(''); setError(res.message || "We couldn't accept this BVN. Check the number and try again."); }
    } catch (e: any) {
      setError(e.message);
      setCode('');
      if (/start over|enter your BVN again|expired/i.test(e.message)) setStage('bvn');
    } finally {
      setBusy(null);
    }
  };

  const onKey = (d: string) => {
    if (busy || code.length >= 6) return;
    const next = code + d;
    setCode(next);
    setError(null);
    if (next.length === 6) confirm(next);
  };

  if (stage === 'verified') {
    return (
      <Screen footer={<>
        <Button title="Continue" onPress={() => advanceKyc(nav.replace, bike)} />
        <Button variant="text" title="Later" onPress={nav.back} />
      </>}>
        <Pad style={{ paddingTop: 84 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="BVN verified" align="center">
            Your BVN matches your details.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (stage === 'code') {
    return (
      <Screen scroll={false} topBar={<TopBar onBack={() => setStage('method')} />}>
        <Pad style={{ paddingTop: 8 }}>
          <T v="title1">Enter the code</T>
          <T v="body" style={{ marginTop: 8 }}>
            Your bank sent a code to <Text style={{ fontFamily: font.semibold, color: c.ink }}>{sentTo}</Text>
          </T>
          <View style={{ marginTop: 32 }}><CodeBoxes value={code} error={!!error} /></View>
          <View style={{ minHeight: 44, marginTop: 14 }}>
            {busy ? <ActivityIndicator color={c.brandOnSurface} style={{ alignSelf: 'flex-start' }} />
              : error ? <T v="caption" color={c.crit}>{error}</T> : null}
          </View>
          <T v="caption">
            Didn't get it? <Text onPress={() => setStage('method')} style={{ fontFamily: font.semibold, color: c.brandOnSurface }}>Send it another way</Text>
          </T>
        </Pad>
        <View style={{ flex: 1 }} />
        <View style={{ paddingBottom: Platform.OS === 'android' ? 18 : 30 }}>
          <Keypad onKey={onKey} onDelete={() => { setCode(v => v.slice(0, -1)); setError(null); }} />
        </View>
      </Screen>
    );
  }

  if (stage === 'method') {
    return (
      <Screen topBar={<TopBar onBack={() => setStage('bvn')} />}>
        <Pad style={{ paddingTop: 8 }}>
          <T v="title1">Where should we send the code?</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>These are the contacts your bank holds for BVN ending {status?.bvnLast4}.</T>
          {methods.length ? (
            <Group>
              {methods.map(m => (
                <Cell key={m.method} icon={m.method === 'email' ? Mail : Phone} tone="neu"
                  title={m.method === 'email' ? 'Email' : 'Text message'} subtitle={m.hint}
                  right={busy === m.method ? <ActivityIndicator color={c.brandOnSurface} /> : undefined}
                  chevron={busy !== m.method} onPress={busy ? undefined : () => send(m)} />
              ))}
            </Group>
          ) : <T v="body">Your bank didn't return any contact details. Please try again later or contact support.</T>}
          {error ? <T v="caption" color={c.crit} style={{ marginTop: 12 }}>{error}</T> : null}
        </Pad>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title="KYC · BVN" onBack={nav.back} />} footer={<Button title="Continue" onPress={start} loading={busy === 'start'} disabled={bvn.length !== 11} />}>
        <Pad style={{ paddingTop: 8 }}>
          <StepDots total={5} current={3} />
          <IconTile icon={Fingerprint} size={52} />
          <T v="title1" style={{ marginTop: 20 }}>Type your BVN</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 26 }}>We check it with your bank to confirm it's you. It doesn't give anyone access to your account.</T>
          <Field label="Bank Verification Number" value={bvn} onChangeText={t => { setBvn(t.replace(/\D/g, '').slice(0, 11)); setError(null); }}
            placeholder="11 digits" keyboardType="number-pad" maxLength={11} error={error} helper="Dial *565*0# from your bank-registered number to get it." onSubmitEditing={start} />
          <Note icon={Lock}>Your BVN is encrypted. We only use it to confirm your identity and assess your plan.</Note>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
