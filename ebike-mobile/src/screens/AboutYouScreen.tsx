import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform } from 'react-native';
import { Button, Field, Pad, Screen, T, TopBar } from '../components/ui';
import { Select, STATES } from '../components/Select';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { continueSetup, remainingSetup } from '../lib/setup';

const formatDob = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
};

/**
 * "About you": part of sign-up, straight after the phone / email code.
 * Date of birth and home address are asked once, here, and never again in the app.
 */
export default function AboutYouScreen() {
  const nav = useNav();
  const setup = !!useParams<'AboutYou'>()?.setup;
  const [dob, setDob] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [stepLabel, setStepLabel] = useState<string | null>(null);

  useEffect(() => {
    if (setup) remainingSetup().then(r => setStepLabel(`Step ${Math.max(1, r.indexOf('AboutYou') + 1)} of ${Math.max(r.length, 1)}`)).catch(() => null);
  }, [setup]);

  const save = async () => {
    const e: Record<string, string> = {};
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dob);
    if (!m) e.dob = 'Type it like this: 25/12/1995';
    if (address.trim().length < 8) e.address = 'Type your full address: house number, street and area';
    if (city.trim().length < 2) e.city = 'Type your town or city';
    if (!state) e.state = 'Choose your state';
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api('/api/user/profile', {
        method: 'PATCH',
        body: { dateOfBirth: `${m![3]}-${m![2]}-${m![1]}`, address: address.trim(), city: city.trim(), state },
      });
      if (setup) await continueSetup(nav, 'AboutYou');
      else nav.back();
    } catch (err: any) {
      setErrors({ form: err.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title={stepLabel ?? undefined} onBack={!setup && nav.canGoBack ? nav.back : undefined} />}
        footer={<Button title="Continue" onPress={save} loading={busy} />}>
        <Pad>
          <T v="title1">About you</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>We ask this only once. Type your address the way it is written on your electricity bill.</T>
          <Field label="Date of birth" value={dob} onChangeText={v => setDob(formatDob(v))} placeholder="DD/MM/YYYY" keyboardType="number-pad" error={errors.dob} />
          <Field label="Home address" value={address} onChangeText={setAddress} placeholder="e.g. 12 Adeola Street, Yaba" autoComplete="street-address" error={errors.address} />
          <Field label="Town or city" value={city} onChangeText={setCity} placeholder="e.g. Ikeja" error={errors.city} />
          <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />
          {errors.form ? <T v="caption" color="#C2412D">{errors.form}</T> : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
