import React, { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { CircleCheck, Lightbulb } from 'lucide-react-native';
import { Button, ErrorState, Field, Note, Pad, Screen, Skeleton, StatusHeader, T, TopBar } from '../components/ui';
import { ChoiceTile, PhotoSlot, StepDots } from '../components/kyc';
import { useNav } from '../navigation';
import { api, apiForm } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { choosePhoto, Photo } from '../lib/photo';
import type { RiderPlatform } from '../lib/types';

/**
 * Level 1, steps 1–2 of 3. Very simple on purpose:
 *   1. Tap the company you ride for.
 *   2. Add 2 screenshots from that company's rider app.
 * Step 3 is the BVN (KycLevel1 screen).
 */
export default function KycRiderScreen() {
  const nav = useNav();
  const q = useAsync(() => api<{ data: RiderPlatform[] }>('/api/rider-platforms').then(r => r.data));
  const [step, setStep] = useState<0 | 1 | 2>(0);
  const [platform, setPlatform] = useState<RiderPlatform | null>(null);
  const [riderId, setRiderId] = useState('');
  const [profile, setProfile] = useState<Photo | null>(null);
  const [activity, setActivity] = useState<Photo | null>(null);
  const [sending, setSending] = useState(false);

  const submit = async () => {
    if (!platform || !profile || !activity) return;
    if (platform.requiresRiderId && !riderId.trim()) {
      Alert.alert('One more thing', `Please type your ${platform.riderIdLabel || 'rider ID'}.`);
      return;
    }
    setSending(true);
    try {
      const form = new FormData();
      form.append('platformId', platform.id);
      if (riderId.trim()) form.append('riderId', riderId.trim());
      form.append('profileScreenshot', { uri: profile.uri, name: profile.name, type: profile.type } as any);
      form.append('activityScreenshot', { uri: activity.uri, name: activity.name, type: activity.type } as any);
      await apiForm('/api/rider-verification', form);
      setStep(2);
    } catch (e: any) {
      Alert.alert("Couldn't send", e.message);
    } finally {
      setSending(false);
    }
  };

  if (step === 2) {
    return (
      <Screen topBar={<TopBar />} footer={<Button title="Next: your BVN" onPress={() => nav.replace('KycLevel1', { kind: 'bvn' })} />}>
        <Pad style={{ paddingTop: 40 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="Company added">
            Thank you. One more step for Level 1: type your BVN.
          </StatusHeader>
        </Pad>
      </Screen>
    );
  }

  if (step === 0) {
    return (
      <Screen topBar={<TopBar title="Level 1 · Company and BVN" onBack={nav.back} />}
        footer={<Button title="Continue" disabled={!platform} onPress={() => setStep(1)} />}>
        <Pad>
          <StepDots total={3} current={0} />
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
      <Screen topBar={<TopBar title="Level 1 · Company and BVN" onBack={() => setStep(0)} />}
        footer={<Button title="Send" loading={sending} disabled={!profile || !activity} onPress={submit} />}>
        <Pad>
          <StepDots total={3} current={1} />
          <T v="title1">Add 2 screenshots</T>
          <T v="body" style={{ marginTop: 8, marginBottom: 20 }}>
            Open your {platform?.name} rider app and take these screenshots. Then come back here and add them.
          </T>
          <PhotoSlot title="1. Your profile" hint="The page with your name and photo" uri={profile?.uri}
            onPress={() => pick(setProfile, 'Your profile screenshot')} />
          <PhotoSlot title="2. Your earnings or trips" hint="The page that shows your work in the last 30 days" uri={activity?.uri}
            onPress={() => pick(setActivity, 'Earnings or trips screenshot')} />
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
