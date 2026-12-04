import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Button, Field, Pad, Screen, T, TopBar } from '../components/ui';
import { Select, STATES } from '../components/Select';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { continueSetup, remainingSetup } from '../lib/setup';
import type { Me } from '../lib/types';

const formatDob = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
};

/**
 * "About you": part of sign-up, straight after the phone / email code.
 * Asks only for what we don't have yet: older accounts may already have a date of birth
 * (from their BVN) or an address (from an earlier delivery), so those fields are left out.
 * From Level 3 "Change it", only the address is asked.
 */
export default function AboutYouScreen() {
  const nav = useNav();
  const params = useParams<'AboutYou'>();
  const setup = !!params?.setup;
  const changeAddress = !!params?.changeAddress;
  // null while loading; then which parts to ask for.
  const [ask, setAsk] = useState<{ dob: boolean; address: boolean } | null>(null);
  const [dob, setDob] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [stepLabel, setStepLabel] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: Me }>('/api/auth/me')
      .then(({ user: u }) => {
        const need = { dob: !changeAddress && !u.dateOfBirth, address: changeAddress || !u.address || !u.state };
        if (!need.dob && !need.address) { if (setup) continueSetup(nav, 'AboutYou'); else nav.back(); return; }
        setAsk(need);
      })
      .catch(() => setAsk({ dob: !changeAddress, address: true }));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (setup) remainingSetup().then(r => setStepLabel(`Step ${Math.max(1, r.indexOf('AboutYou') + 1)} of ${Math.max(r.length, 1)}`)).catch(() => null);
  }, [setup]);

  const save = async () => {
    const e: Record<string, string> = {};
    if (!ask) return;
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dob);
    if (ask.dob && !m) e.dob = 'Type it like this: 25/12/1995';
    if (ask.address) {
      if (address.trim().length < 8) e.address = 'Type your full address: house number, street and area';
      if (city.trim().length < 2) e.city = 'Type your town or city';
      if (!state) e.state = 'Choose your state';
    }
    setErrors(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      await api('/api/user/profile', {
        method: 'PATCH',
        body: {
          ...(ask.dob && m ? { dateOfBirth: `${m[3]}-${m[2]}-${m[1]}` } : {}),
          ...(ask.address ? { address: address.trim(), city: city.trim(), state } : {}),
        },
      });
      if (setup) await continueSetup(nav, 'AboutYou');
      else nav.back();
    } catch (err: any) {
      setErrors({ form: err.message });
    } finally {
      setBusy(false);
    }
  };

  if (!ask) {
    return <Screen scroll={false} topBar={<TopBar />}><View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator /></View></Screen>;
  }

  const title = changeAddress ? 'Your home address' : ask.address ? 'About you' : 'Your date of birth';
  const intro = ask.address
    ? 'Type your address the way it is written on your electricity bill.'
    : 'As it is on your NIN or BVN.';

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title={stepLabel ?? undefined} onBack={!setup && nav.canGoBack ? nav.back : undefined} />}
        footer={<Button title="Continue" onPress={save} loading={busy} />}>
        <Pad>
          <T v="title1">{title}</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>{intro}</T>
          {ask.address ? (
            <>
              <Field label="Home address" value={address} onChangeText={setAddress} placeholder="e.g. 12 Adeola Street, Yaba" autoComplete="street-address" error={errors.address} />
              <Field label="Town or city" value={city} onChangeText={setCity} placeholder="e.g. Ikeja" error={errors.city} />
              <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />
            </>
          ) : null}
          {ask.dob ? <Field label="Date of birth" value={dob} onChangeText={v => setDob(formatDob(v))} placeholder="DD/MM/YYYY" keyboardType="number-pad" error={errors.dob} /> : null}
          {errors.form ? <T v="caption" color="#C2412D">{errors.form}</T> : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
