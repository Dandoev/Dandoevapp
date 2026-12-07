import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { Camera, CircleCheck, Lightbulb, MapPin } from 'lucide-react-native';
import { Banner, Button, Card, Checkbox, Field, Note, Pad, Screen, StatusHeader, T, TopBar } from '../components/ui';
import { font, useTheme } from '../theme';
import { useFocusEffect, useNav, useParams } from '../navigation';
import { PhotoSlot, StepDots } from '../components/kyc';
import { Select, STATES } from '../components/Select';
import { api } from '../lib/api';
import { advanceKyc } from '../lib/kycLimits';
import { choosePhoto } from '../lib/photo';
import type { KycOverview } from '../lib/types';

const DEFAULT_DISCOS = ['IKEJA', 'EKO', 'ABUJA', 'IBADAN', 'ENUGU', 'PH', 'JOS', 'KADUNA', 'KANO', 'YOLA', 'BENIN', 'ABA'];

/**
 * Proof of address powered by Mono House Address Verification (meter number + DisCo + address),
 * with utility bill photo upload kept as fallback.
 */
export default function KycLevel3Screen() {
  const nav = useNav();
  const params = useParams<'KycLevel3'>();
  const bike = params?.bike;
  const c = useTheme();

  const [loading, setLoading] = useState(true);
  const [monoEnabled, setMonoEnabled] = useState(true);
  const [discos, setDiscos] = useState<string[]>(DEFAULT_DISCOS);
  const [mode, setMode] = useState<'mono' | 'bill'>('mono');
  const [done, setDone] = useState(false);

  const [buildingNumber, setBuildingNumber] = useState('');
  const [street, setStreet] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [discoCode, setDiscoCode] = useState('IKEJA');
  const [meterNumber, setMeterNumber] = useState('');
  const [consent, setConsent] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = async () => {
    try {
      const [docsRes, addrRes] = await Promise.all([
        api<{ data: KycOverview }>('/api/kyc/documents').catch(() => null),
        api<{ data: { enabled: boolean; discoCodes?: string[]; latest?: { status?: string } | null } }>('/api/kyc/address').catch(() => null),
      ]);
      if (docsRes?.data.address) setStreet(s => s || docsRes.data.address || '');
      if (docsRes?.data.state) setState(s => s || docsRes.data.state || '');
      if (addrRes?.data) {
        setMonoEnabled(!!addrRes.data.enabled);
        if (!addrRes.data.enabled) setMode('bill');
        if (addrRes.data.discoCodes?.length) setDiscos(addrRes.data.discoCodes);
        if (addrRes.data.latest?.status === 'verified') {
          setDone(true);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useFocusEffect(() => { if (!loading) load(); });

  const verifyWithMono = async () => {
    const e: Record<string, string> = {};
    if (!buildingNumber.trim()) e.buildingNumber = 'Enter your house or building number';
    if (street.trim().length < 4) e.street = 'Enter your street name';
    if (city.trim().length < 2) e.city = 'Enter your city or town';
    if (!state) e.state = 'Choose your state';
    if (meterNumber.trim().length < 6) e.meterNumber = 'Enter a valid electricity meter number';
    setErrors(e);
    if (Object.keys(e).length || !consent) return;

    setBusy(true);
    setMessage(null);
    try {
      await api('/api/kyc/address', {
        method: 'POST',
        body: {
          buildingNumber: buildingNumber.trim(),
          street: street.trim(),
          city: city.trim(),
          state,
          discoCode,
          meterNumber: meterNumber.trim(),
          consent: true,
        },
      });
      await advanceKyc(nav.replace, bike);
    } catch (err: any) {
      setMessage(err.message || 'Could not verify this address with Mono.');
    } finally {
      setBusy(false);
    }
  };

  const addBill = async () => {
    if (street.trim().length < 6 || !state) {
      setErrors({
        ...(street.trim().length < 6 ? { street: 'Type your full address first' } : {}),
        ...(!state ? { state: 'Choose your state' } : {}),
      });
      return;
    }
    const p = await choosePhoto('Photo of your bill', { crop: false });
    if (!p?.base64) return;
    setPhoto(p.uri);
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ data: { verificationStatus: string; rejectionReason: string | null } }>('/api/kyc/upload-base64', {
        method: 'POST',
        body: { base64: p.base64, type: 'utility_bill', address: [buildingNumber, street].filter(Boolean).join(' ').trim(), state },
      });
      if (r.data.verificationStatus === 'rejected') setMessage(r.data.rejectionReason || "We couldn't accept this photo. Take it again.");
      else if (r.data.verificationStatus === 'verified') await advanceKyc(nav.replace, bike);
      else setDone(true);
    } catch (err: any) {
      setMessage(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <Screen scroll={false} topBar={<TopBar onBack={nav.back} />}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator color={c.brandOnSurface} />
        </View>
      </Screen>
    );
  }

  if (done) {
    return (
      <Screen topBar={<TopBar />} footer={<Button title="Continue" onPress={() => advanceKyc(nav.replace, bike)} />}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Address submitted">
            Thank you. Your home address verification is recorded.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (mode === 'mono' && monoEnabled) {
    const canSubmit = buildingNumber.trim() && street.trim() && city.trim() && state && meterNumber.trim().length >= 6 && consent;
    return (
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Screen
          topBar={<TopBar title="KYC · Address (Mono)" onBack={nav.back} />}
          footer={
            <>
              <Button icon={MapPin} title="Verify address with Mono" loading={busy} disabled={!canSubmit} onPress={verifyWithMono} />
              <Button variant="text" title="Upload utility bill instead" onPress={() => { setMode('bill'); setMessage(null); }} />
            </>
          }
        >
          <Pad>
            <StepDots total={6} current={4} />
            <T v="title1">Verify your address</T>
            <T v="body" style={{ marginTop: 8, marginBottom: 18 }}>
              Enter your electricity meter number, DisCo and address so Mono can confirm your home address right away.
            </T>

            <Select label="Electricity DisCo" value={discoCode} options={discos} onChange={setDiscoCode} />
            <Field label="Electricity meter number" value={meterNumber} onChangeText={setMeterNumber} placeholder="e.g. 45012345678" keyboardType="number-pad" error={errors.meterNumber} />
            <Field label="House / building no." value={buildingNumber} onChangeText={setBuildingNumber} placeholder="e.g. 12" error={errors.buildingNumber} />
            <Field label="Street" value={street} onChangeText={setStreet} placeholder="e.g. Adeola Street, Yaba" error={errors.street} />
            <Field label="City / town" value={city} onChangeText={setCity} placeholder="e.g. Ikeja" error={errors.city} />
            <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />

            {message ? <View style={{ marginBottom: 12 }}><Banner tone="crit">{message}</Banner></View> : null}

            <Checkbox checked={consent} onChange={setConsent}>
              <Text style={{ fontFamily: font.regular, fontSize: 14, lineHeight: 20, color: c.ink2 }}>
                I agree that DandoEV and Mono verify my home address using my electricity meter details.
              </Text>
            </Checkbox>
          </Pad>
        </Screen>
      </KeyboardAvoidingView>
    );
  }

  return (
    <Screen
      topBar={<TopBar title="KYC · Proof of address" onBack={nav.back} />}
      footer={
        <>
          <Button icon={Camera} title={photo && message ? 'Take the photo again' : 'Take a photo of the bill'} loading={busy} onPress={addBill} />
          {monoEnabled ? <Button variant="text" title="Verify with Mono meter lookup instead" onPress={() => { setMode('mono'); setMessage(null); }} /> : null}
        </>
      }
    >
      <Pad>
        <StepDots total={6} current={4} />
        <T v="title1">Photo of a bill</T>
        <T v="body" style={{ marginTop: 8, marginBottom: 18 }}>
          Use an electricity, water or waste bill, or a bank statement from the last 3 months showing your name and address.
        </T>
        <Field label="Home address" value={street} onChangeText={setStreet} placeholder="e.g. 12 Adeola Street, Yaba" error={errors.street} />
        <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />
        {photo ? (
          <Card style={{ padding: 12, marginBottom: 12 }}>
            <PhotoSlot
              title="Your photo"
              hint=""
              uri={photo}
              onPress={addBill}
              busy={busy}
              status={busy ? { label: 'Uploading…', tone: 'warn' } : message ? { label: 'Try again', tone: 'crit' } : null}
            />
          </Card>
        ) : null}
        {message ? <View style={{ marginBottom: 12 }}><Banner tone="crit">{message}</Banner></View> : null}
        <Note icon={Lightbulb}>Lay the bill flat in good light. The whole page must show, with your name and address easy to read.</Note>
      </Pad>
    </Screen>
  );
}
