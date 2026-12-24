import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { Lightbulb } from 'lucide-react-native';
import { Button, ErrorState, Field, Note, Pad, Screen, Skeleton, T, TopBar } from '../components/ui';
import { Select } from '../components/Select';
import { useWorkDetails, WorkAreaSelect, WorkTypeChoice } from '../components/WorkDetails';
import { PhotoSlot, StepDots } from '../components/kyc';
import { useNav, useParams } from '../navigation';
import { api, apiForm } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { advanceKyc } from '../lib/kycLimits';
import { choosePhoto, Photo } from '../lib/photo';
import type { RiderPlatform } from '../lib/types';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const YEARS = Array.from({ length: 12 }, (_, i) => String(new Date().getFullYear() - i));

export default function KycRiderScreen() {
  const nav = useNav();
  const params = useParams<'KycRider'>();
  const bike = params?.bike;
  const q = useAsync(() => api<{ data: RiderPlatform[] }>('/api/rider-platforms').then(r => r.data));
  const [step, setStep] = useState<0 | 1>(0);
  const [month, setMonth] = useState('');
  const [year, setYear] = useState('');
  const [platform, setPlatform] = useState<RiderPlatform | null>(null);
  const [riderId, setRiderId] = useState('');
  const [activity, setActivity] = useState<Photo | null>(null);
  const work = useWorkDetails();
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!platform || !activity || !work.complete) return;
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
      form.append('workType', work.workType);
      form.append('workAreas', JSON.stringify(work.areas));
      form.append('activityScreenshot', { uri: activity.uri, name: activity.name, type: activity.type } as any);
      await apiForm('/api/rider-verification', form);
      await advanceKyc(nav.replace, bike);
    } catch (e: any) {
      Alert.alert("Couldn't send", e.message);
    } finally {
      setSending(false);
    }
  };

  if (step === 0) {
    return (
      <Screen topBar={<TopBar title="KYC · Your work" onBack={nav.back} />}
        footer={<Button title="Continue" disabled={!platform || !work.complete} onPress={() => setStep(1)} />}>
        <Pad>
          <StepDots total={5} current={1} />
          <T v="title1">What describes your work?</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>Tap one, then choose who you ride for and where.</T>
          <WorkTypeChoice work={work} />
          {q.loading && !q.data ? (
            <Skeleton w="100%" h={56} r={15} style={{ marginTop: 12 }} />
          ) : !q.data ? (
            <ErrorState title="Couldn't load the list" message={q.error?.message ?? ''} onRetry={q.refresh} />
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <View style={{ flex: 1 }}>
                  <Select label="Platform" value={platform?.name ?? ''} options={q.data.map(p => p.name)} onChange={name => setPlatform(q.data?.find(p => p.name === name) ?? null)} />
                </View>
                <View style={{ flex: 1 }}><WorkAreaSelect work={work} /></View>
              </View>
              <T v="caption">If you ride for more than one company, pick the one you use most. You can choose more than one area.</T>
            </>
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
      <Screen topBar={<TopBar title="KYC · Your work" onBack={() => setStep(0)} />}
        footer={<Button title="Send" loading={sending} disabled={!activity || !month || !year} onPress={submit} />}>
        <Pad>
          <StepDots total={5} current={1} />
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
