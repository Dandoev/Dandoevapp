import React from 'react';
import { RefreshControl, View } from 'react-native';
import { Bike, Home, Lock, PartyPopper, ScanFace } from 'lucide-react-native';
import { Banner, Button, ErrorState, Note, Pad, ProgressBar, Screen, Skeleton, T, TopBar } from '../components/ui';
import { LevelCard } from '../components/kyc';
import { useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import type { KycProgress, StepState } from '../lib/types';

const started = (s: StepState) => s === 'pending' || s === 'verified';

/**
 * Verify your account: three levels, done in order. Every check is automatic.
 *   Level 1  Company and BVN   — delivery company + 2 screenshots, then the BVN (typed)
 *   Level 2  NIN and selfie    — the NIN (typed), then a live selfie matched to the NIN photo (that's the ID check)
 *   Level 3  Proof of address  — a utility bill for the address given at sign-up
 * (On the server, Level 1 is the "rider" step plus "level1" = BVN.)
 */
export default function VerifyIdentityScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const k = q.data;

  const riderDone = !!k && started(k.rider.state);
  const bvnDone = !!k && k.level1.bvn === 'verified';
  const l1 = riderDone && bvnDone;
  const ninDone = !!k && k.level1.nin === 'verified';
  const l2 = ninDone && !!k && started(k.level2.selfie);
  const l3 = !!k && started(k.level3.state);
  const done = [l1, l2, l3].filter(Boolean).length;
  const rider = k?.rider.platforms[0];

  // Each level is one card; it opens the part that isn't done yet.
  const openLevel1 = () => (riderDone ? nav.push('KycLevel1', { kind: 'bvn' }) : nav.push('KycRider'));
  const openLevel2 = () => (ninDone ? nav.push('KycLevel2') : nav.push('KycLevel1', { kind: 'nin' }));
  const level1State: StepState | undefined = !k ? undefined : l1 ? 'verified' : !riderDone ? k.rider.state : k.level1.bvn;
  const level2State: StepState | undefined = !k ? undefined : l2 ? 'verified' : !ninDone ? 'not_started' : k.level2.selfie;
  const level1Subtitle = !k ? '' : l1
    ? `${rider?.platform ?? 'Company'} ✓  BVN ✓`
    : riderDone
      ? `${rider?.platform ?? 'Company'} ✓  Next: type your BVN`
      : 'Pick the company you ride for, then type your BVN';
  const level2Subtitle = !k ? '' : l2 ? 'NIN ✓  Selfie ✓' : ninDone ? 'NIN ✓  Next: take a selfie' : 'Type your NIN, then take a selfie';
  const next = !k ? null : !l1 ? openLevel1 : !l2 ? openLevel2 : !l3 ? () => nav.push('KycLevel3') : null;

  return (
    <Screen
      topBar={<TopBar onBack={nav.canGoBack ? nav.back : undefined} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      footer={next ? <Button title={done === 0 && !riderDone ? 'Start' : 'Continue'} onPress={next} /> : undefined}
    >
      <Pad>
        <T v="title1">Verify your account</T>
        <T v="body" style={{ marginTop: 8 }}>3 levels, one after the other. Each one takes a few minutes, and you get the answer straight away.</T>

        {q.loading && !k ? (
          <View style={{ marginTop: 24, gap: 12 }}>{[0, 1, 2].map(i => <Skeleton key={i} w="100%" h={96} r={20} />)}</View>
        ) : !k ? (
          <View style={{ marginTop: 20 }}><ErrorState title="Couldn't load this page" message={q.error?.message ?? ''} onRetry={q.refresh} /></View>
        ) : (
          <>
            <View style={{ marginTop: 22, marginBottom: 8 }}>
              <T v="callout">{`${done} of 3 levels done`}</T>
            </View>
            <ProgressBar value={(done / 3) * 100} />

            {!next ? (
              <View style={{ marginTop: 18 }}>
                <Banner tone="pos" icon={PartyPopper} title="All done">Your account is verified. You can now apply for a bike.</Banner>
              </View>
            ) : null}

            <View style={{ marginTop: 20 }}>
              <LevelCard number="Level 1" icon={Bike} title="Delivery company and BVN"
                subtitle={level1Subtitle} state={level1State} partly={riderDone && !bvnDone} onPress={openLevel1} />
              <LevelCard number="Level 2" icon={ScanFace} title="NIN and selfie"
                subtitle={level2Subtitle} state={level2State} partly={ninDone && !l2} locked={!l1} onPress={openLevel2} />
              <LevelCard number="Level 3" icon={Home} title="Proof of address"
                subtitle="A photo of a recent utility bill (light, water or waste) for your address"
                state={k.level3.state} locked={!l2} onPress={() => nav.push('KycLevel3')} />
            </View>

            <Note icon={Lock}>Your details are encrypted. We only use them to approve your bike plan.</Note>
          </>
        )}
      </Pad>
    </Screen>
  );
}
