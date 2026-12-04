import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Camera, CircleCheck, Lightbulb } from 'lucide-react-native';
import { Banner, Button, Card, Field, Note, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useFocusEffect } from '../navigation';
import { PhotoSlot, StepDots } from '../components/kyc';
import { Select, STATES } from '../components/Select';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';
import { choosePhoto } from '../lib/photo';
import type { KycOverview } from '../lib/types';

/**
 * Proof of address: type the address, then add a photo of a bill that shows it.
 * The bill is read automatically: name, address and date (last 3 months).
 */
export default function KycLevel3Screen() {
  const nav = useNav();
  const params = useParams<'KycLevel3'>();
  const bike = params?.bike;
  const c = useTheme();
  // 0 = only when sign-up didn't save an address (older accounts); normally straight to the bill.
  const [step, setStep] = useState<'loading' | 0 | 1 | 2>('loading');
  const [saved, setSaved] = useState(false);
  const [address, setAddress] = useState('');
  const [state, setState] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = () =>
    api<{ data: KycOverview }>('/api/kyc/documents').then(r => {
      if (r.data.address && r.data.state) {
        setAddress(r.data.address);
        setState(r.data.state);
        setSaved(true);
        setStep(s => (s === 2 ? 2 : 1));
      } else setStep(0);
    }).catch(() => setStep(s => (s === 'loading' ? 0 : s)));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Back from "Change it": show the new address.
  useFocusEffect(() => { if (saved) load(); });

  const next = () => {
    const e: Record<string, string> = {};
    if (address.trim().length < 8) e.address = 'Type your full address: house number, street and area';
    if (!state) e.state = 'Choose your state';
    setErrors(e);
    if (!Object.keys(e).length) setStep(1);
  };

  const addBill = async () => {
    const p = await choosePhoto('Photo of your bill', { crop: false });
    if (!p?.base64) return;
    setPhoto(p.uri);
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ data: { verificationStatus: string; rejectionReason: string | null } }>('/api/kyc/upload-base64', {
        method: 'POST', body: { base64: p.base64, type: 'utility_bill', address: address.trim(), state },
      });
      if (r.data.verificationStatus === 'rejected') setMessage(r.data.rejectionReason || "We couldn't accept this photo. Take it again.");
      else if (r.data.verificationStatus === 'verified') await advanceKyc(nav.replace, bike);
      else setStep(2);
    } catch (e: any) {
      setMessage(e.message);
    } finally {
      setBusy(false);
    }
  };

  if (step === 'loading') {
    return <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View></Screen>;
  }

  if (step === 2) {
    return (
      <Screen topBar={<TopBar />} footer={<Button title="Continue" onPress={() => advanceKyc(nav.replace, bike)} />}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Bill sent">
            Thank you. We&apos;re checking it now.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (step === 0) {
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen topBar={<TopBar title="KYC · Proof of address" onBack={nav.back} />} footer={<Button title="Continue" onPress={next} />}>
          <Pad>
            <StepDots total={5} current={4} />
            <T v="title1">Where do you live?</T>
            <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>Type it the way it is written on your electricity bill.</T>
            <Field label="Home address" value={address} onChangeText={setAddress} placeholder="e.g. 12 Adeola Street, Yaba" autoComplete="street-address" error={errors.address} />
            <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />
          </Pad>
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  return (
    <Screen topBar={<TopBar title="KYC · Proof of address" onBack={saved ? nav.back : () => setStep(0)} />}
      footer={<Button icon={Camera} title={photo && message ? 'Take the photo again' : 'Take a photo of the bill'} loading={busy} onPress={addBill} />}>
      <Pad>
        <StepDots total={5} current={4} />
        <T v="title1">Photo of a bill</T>
        <T v="body" style={{ marginTop: 8, marginBottom: 18 }}>
          Use an electricity, water or waste bill, or a bank statement from the last 3 months. It must show your name and this address:
        </T>
        <Card style={{ padding: 16, marginBottom: 16 }}>
          <T v="headline">{address}</T>
          <T v="caption" style={{ marginTop: 2 }}>{state}</T>
          {saved ? <Text onPress={() => nav.push('AboutYou', { changeAddress: true })} style={{ marginTop: 10, fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>Not your address now? Change it</Text> : null}
        </Card>
        {photo ? <PhotoSlot title="Your photo" hint="" uri={photo} onPress={addBill} busy={busy}
          status={busy ? { label: 'Checking…', tone: 'warn' } : message ? { label: 'Try again', tone: 'crit' } : null} /> : null}
        {message ? <View style={{ marginBottom: 12 }}><Banner tone="crit">{message}</Banner></View> : null}
        <Note icon={Lightbulb}>Lay the bill flat in good light. The whole page must show, with your name and address easy to read.</Note>
      </Pad>
    </Screen>
  );
}
