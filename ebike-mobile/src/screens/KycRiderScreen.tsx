import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Lightbulb } from 'lucide-react-native';
import { Button, ErrorState, Field, Note, Pad, Screen, Skeleton, T, TopBar } from '../components/ui';
import { Select } from '../components/Select';
import { ChoiceTile, PhotoSlot, StepDots } from '../components/kyc';
import { useNav } from '../navigation';
import { api, apiForm } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { choosePhoto, Photo } from '../lib/photo';
import type { RiderPlatform } from '../lib/types';

/**
 * Level 1 · Your work (steps 2–3 of 3; step 1 is your details). Very simple on purpose:
 *   2. Tap the company you ride for.
 *   3. Choose the month you started, and add a screenshot of your dashboard work activity.
 * Then: "Level 1 done" with what the rider can do now.
 */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEARS = Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() - i));

export default function KycRiderScreen() {
  const nav = useNav();
  const q = useAsync(() => api<{ data: RiderPlatform[] }>('/api/rider-platforms').then(r => r.data));
  const [step, setStep] = useState<0 | 1>(0);
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [platform, setPlatform] = useState<RiderPlatform | null>(null);
  const [riderId, setRiderId] = useState('');
  const [activity, setActivity] = useState<Photo | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!platform || !activity) return;
    const m = MONTHS.indexOf(month) + 1;
    if (!m || !year) { Alert.alert('One more thing', 'Choose the month and year you started.'); return; }
    const startedAt = `${year}-${String(m).padStart(2, '0')}`;
    const now = new Date();
    if (Number(year) === now.getFullYear() && m > now.getMonth() + 1) { Alert.alert('Check the date', "That month hasn't come yet."); return; }
    if (platform.requiresRiderId && !riderId.trim()) {
      Alert.alert('One more thing', `Please type your ${platform.riderIdLabel || 'rider ID'}.`);
      return;
    }
    setSending(true);
    try {
      const form = new FormData();
      form.append('platformId', platform.id);
      if (riderId.trim()) form.append('riderId', riderId.trim());
      form.append('startedAt', startedAt);
      form.append('activityScreenshot', { uri: activity.uri, name: activity.name, type: activity.type } as any);
      await apiForm('/api/rider-verification', form);
      nav.replace('KycLevelDone', { level: 1 });
    } catch (e: any) {
      Alert.alert("Couldn't send", e.message);
    } finally {
      setSending(false);
    }
  };

  if (step === 0) {
    return (
      <Screen topBar={<TopBar title="Level 1 · Your work" onBack={nav.back} />}
        footer={<Button title="Continue" disabled={!platform} onPress={() => setStep(1)} />}>
        <Pad>
          <StepDots total={3} current={1} />
          <T v="title1">Which company do you ride for?</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>Tap one. If you ride for more than one, pick the one you use most.</T>
          {q.loading && !q.data ? (
            <View style={{ gap: 10 }}>{[0, 1, 2, 3, 4].map(i => <Skeleton key={i} w="100%" h={58} r={12} />)}</View>
          ) : !q.data ? (
            <ErrorState title="Couldn't load the list" message={q.error?.message ?? ''} onRetry={q.refresh} />
          ) : (
            q.data.map(p => <ChoiceTile key={p.id} label={p.name} selected={platform?.id === p.id} onPress={() => setPlatform(p)} />)
          )}
        </Pad>
      </Screen>
    );
  }

  const pick = async (set: (p: Photo) => void, title: string) => {
    const p = await choosePhoto(title);
    if (p) set(p);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen topBar={<TopBar title="Level 1 · Your work" onBack={() => setStep(0)} />}
        footer={<Button title="Send" loading={sending} disabled={!activity || !month || !year} onPress={submit} />}>
        <Pad>
          <StepDots total={3} current={2} />
          <T v="title1">Your work with {platform?.name}</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>When did you start, and what does your dashboard show?</T>
          <T v="callout" style={{ marginBottom: 8 }}>When did you start?</T>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <View style={{ flex: 1.3 }}><Select label="Month" value={month} options={MONTHS} onChange={setMonth} /></View>
            <View style={{ flex: 1 }}><Select label="Year" value={year} options={YEARS} onChange={setYear} /></View>
          </View>
          <PhotoSlot title="Dashboard work activity" hint={`A screenshot from your ${platform?.name ?? 'rider'} app showing your trips or earnings for the last 30 days`} uri={activity?.uri}
            onPress={() => pick(setActivity, 'Dashboard screenshot')} />
          {platform?.requiresRiderId ? (
            <Field label={platform.riderIdLabel || 'Rider ID'} value={riderId} onChangeText={setRiderId} autoCapitalize="characters" />
          ) : null}
          <Note icon={Lightbulb}>
            {platform?.instructions || 'To take a screenshot, press the power button and volume down button at the same time.'}
          </Note>
        </Pad>
      </Screen>
    </KeyboardAvoidingView>
  );
}
