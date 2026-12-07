import React, { useEffect, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, View } from 'react-native';
import { TriangleAlert } from 'lucide-react-native';
import { Banner, Button, Field, Pad, Screen, T, TopBar } from '../components/ui';
import { Select, STATES } from '../components/Select';
import { useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { missingDetails } from '../lib/profileCheck';
import { advanceKyc } from '../lib/kycLimits';
import { StepDots } from '../components/kyc';
import type { Me } from '../lib/types';

const formatDob = (v: string) => {
  const d = v.replace(/\D/g, '').slice(0, 8);
  return [d.slice(0, 2), d.slice(2, 4), d.slice(4)].filter(Boolean).join('/');
};
const isoToDob = (iso?: string | null) => {
  if (!iso) return '';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

/**
 * Profile → Personal details. Shows the saved details so the rider can check and change them.
 * Opened from "Your details are not complete" before a plan: once saved, it goes on to the plan.
 * The date of birth is locked once the BVN is verified (it comes from the BVN record).
 * Level 1 (kyc): only what's MISSING is asked. Details given at sign-up are never shown again
 * to retype or confirm; if nothing is missing, this step is skipped.
 */
export default function EditProfileScreen() {
  const nav = useNav();
  const params = useParams<'EditProfile'>();
  const thenPlan = params?.thenPlan;
  const kyc = !!params?.kyc;
  const bike = params?.bike;
  const [me, setMe] = useState<Me | null>(null);
  const [dob, setDob] = useState('');
  const [address, setAddress] = useState('');
  const [city, setCity] = useState('');
  const [state, setState] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    api<{ user: Me }>('/api/auth/me')
      .then(({ user }) => {
        setMe(user);
        setDob(isoToDob(user.dateOfBirth));
        setAddress(user.address ?? '');
        setCity(user.city ?? '');
        setState(user.state ?? '');
      })
      .catch(e => setLoadError(e.message));
  }, []);

  const dobLocked = !!me?.bvnVerified && !!me?.dateOfBirth;
  const missing = missingDetails(me);
  // Level 1: ask only for what's missing. Profile → Personal details: show everything to change.
  const askDob = !kyc || !me?.dateOfBirth;
  const askAddress = !kyc || !me?.address || !me?.city || !me?.state;
  useEffect(() => {
    if (kyc && me && !me.isPhoneVerified) { nav.replace('VerifyPhone'); return; } // confirm the phone, nothing to retype
    if (kyc && me && !missing.length) advanceKyc(nav.replace, bike); // nothing to add: straight on to next KYC step
  }, [kyc, me]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const e: Record<string, string> = {};
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dob);
    if (askDob && !dobLocked && !m) e.dob = 'Type it like this: 25/12/1995';
    if (askAddress) {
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
          ...(askDob && !dobLocked && m ? { dateOfBirth: `${m[3]}-${m[2]}-${m[1]}` } : {}),
          ...(askAddress ? { address: address.trim(), city: city.trim(), state } : {}),
        },
      });
      if (kyc) await advanceKyc(nav.replace, bike);
      else if (thenPlan) nav.replace('PlanPicker', { bike: thenPlan });
      else nav.back();
    } catch (err: any) {
      setErrors({ form: err.message });
    } finally {
      setBusy(false);
    }
  };

  if (!me) {
    return (
      <Screen scroll={false} topBar={<TopBar title="Personal details" onBack={nav.back} />}>
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          {loadError ? <T v="body">{loadError}</T> : <ActivityIndicator />}
        </View>
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title={kyc ? 'KYC · Your details' : 'Personal details'} onBack={nav.back} />}
        footer={<Button title={kyc ? 'Continue' : thenPlan ? 'Save and choose a plan' : 'Save'} onPress={save} loading={busy} />}>
        <Pad>
          {kyc ? <StepDots total={6} current={0} /> : null}
          {kyc ? (
            <>
              <T v="title1">{`Add your ${missing.join(' and ')}`}</T>
              <T v="body" style={{ marginTop: 8, marginBottom: 22 }}>We don't have this yet. Everything else you gave when you signed up is already saved.</T>
            </>
          ) : missing.length ? (
            <View style={{ marginBottom: 18 }}>
              <Banner tone="warn" icon={TriangleAlert} title="Your details are not complete">
                {`Please add your ${missing.join(' and ')}.`}
              </Banner>
            </View>
          ) : null}

          {!kyc ? (
            <>
              <Field label="Name" value={`${me.firstName ?? ''} ${me.lastName ?? ''}`.trim()} editable={false} />
              <Field label="Phone number" value={me.phone ?? ''} editable={false} />
              <Field label="Email (optional)" value={me.email ?? ''} editable={false} placeholder="Not added" />
            </>
          ) : null}
          {askDob ? (
            <Field label="Date of birth" value={dob} onChangeText={v => setDob(formatDob(v))} placeholder="DD/MM/YYYY"
              keyboardType="number-pad" editable={!dobLocked} error={errors.dob} helper={dobLocked ? 'From your BVN' : undefined} />
          ) : null}
          {askAddress ? (
            <>
              <Field label="Home address" value={address} onChangeText={setAddress} placeholder="e.g. 12 Adeola Street, Yaba"
                autoComplete="street-address" error={errors.address} helper="As it is written on your electricity bill" />
              <Field label="Town or city" value={city} onChangeText={setCity} placeholder="e.g. Ikeja" error={errors.city} />
              <Select label="State" value={state} options={STATES} onChange={setState} error={errors.state} />
            </>
          ) : null}
          {errors.form ? <T v="caption" color="#C2412D">{errors.form}</T> : null}
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
