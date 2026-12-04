import React from 'react';
import { RefreshControl, View } from 'react-native';
import { Bike, Home, Lock, PartyPopper, ScanFace } from 'lucide-react-native';
import { Banner, Button, Card, ErrorState, Note, Pad, Screen, Skeleton, T, TopBar } from '../components/ui';
import { LevelCard } from '../components/kyc';
import { useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { allowanceText, nextScreenFor } from '../lib/kycLimits';
import type { KycProgress, StepState } from '../lib/types';

const started = (s: StepState) => s === 'pending' || s === 'verified';

/**
 * Verify your account: three levels, like account tiers. Each one lets the rider borrow
 * more and have more bikes. They only need the level their chosen plan needs.
 *   Level 1  Your details and your work — name, phone, address, date of birth (email optional);
 *            delivery company, month started, dashboard work activity screenshot
 *   Level 2  Selfie, NIN and BVN — live selfie, NIN matched to it, BVN checked with Mono
 *   Level 3  Proof of address — a utility bill for their address
 */
export default function VerifyIdentityScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const k = q.data;

  const level = k?.verifiedLevel ?? 0;
  const go = k ? nextScreenFor(k) : null;
  const open = () => { if (go) (nav.push as any)(go.name, go.params); };
  const limit = (n: 1 | 2 | 3) => k?.limits.limits.find(l => l.level === n);

  // Each card: its state, a short line of what's left, and what it unlocks.
  const detailsDone = !!k && k.details.state === 'verified';
  const workDone = !!k && started(k.rider.state);
  const selfieDone = !!k && k.level2.state === 'verified';
  const bvnDone = !!k && k.level1.bvn === 'verified';
  const l1State: StepState | undefined = !k ? undefined : level >= 1 ? 'verified' : detailsDone ? 'pending' : 'not_started';
  const l2State: StepState | undefined = !k ? undefined : level >= 2 ? 'verified' : k.level2.state === 'rejected' ? 'rejected' : selfieDone ? 'pending' : 'not_started';
  const l1Line = !k ? '' : level >= 1 ? 'Details ✓  Work ✓' : detailsDone ? 'Details ✓  Next: your work' : 'Your details, then your work';
  const l2Line = !k ? '' : level >= 2 ? 'Selfie ✓  NIN ✓  BVN ✓' : selfieDone && !bvnDone ? 'Selfie ✓  NIN ✓  Next: BVN' : 'A selfie, then your NIN and BVN';
  const unlocks = (n: 1 | 2 | 3) => { const l = limit(n); return l ? `Unlocks: ${allowanceText(l).toLowerCase()}` : ''; };
  const line = (main: string, n: 1 | 2 | 3) => (level >= n ? main : `${main}\n${unlocks(n)}`);

  return (
    <Screen
      topBar={<TopBar onBack={nav.canGoBack ? nav.back : undefined} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      footer={go ? <Button title={level === 0 && !detailsDone && !workDone ? 'Start' : `Continue to Level ${Math.min(3, level + 1)}`} onPress={open} /> : undefined}
    >
      <Pad>
        <T v="title1">Verify your account</T>
        <T v="body" style={{ marginTop: 8 }}>Each level lets you take more bikes and borrow more. Do only what your plan needs, and come back for more later.</T>

        {q.loading && !k ? (
          <View style={{ marginTop: 24, gap: 12 }}>{[0, 1, 2].map(i => <Skeleton key={i} w="100%" h={96} r={20} />)}</View>
        ) : !k ? (
          <View style={{ marginTop: 20 }}><ErrorState title="Couldn't load this page" message={q.error?.message ?? ''} onRetry={q.refresh} /></View>
        ) : (
          <>
            <Card style={{ padding: 16, marginTop: 20, backgroundColor: c.tint }}>
              <T v="caption">{level ? `You're on Level ${level}` : 'Not verified yet'}</T>
              <T v="headline" style={{ marginTop: 4 }}>{level ? allowanceText(k.limits.current) : 'Finish Level 1 to apply for a bike'}</T>
              {k.limits.open.bikes ? <T v="caption" style={{ marginTop: 4 }}>{`You have ${k.limits.open.bikes} bike${k.limits.open.bikes === 1 ? '' : 's'} on a plan now.`}</T> : null}
            </Card>

            {!go ? (
              <View style={{ marginTop: 14 }}>
                <Banner tone="pos" icon={PartyPopper} title="All done">Your account is fully verified.</Banner>
              </View>
            ) : null}

            <View style={{ marginTop: 18 }}>
              <LevelCard number="Level 1" icon={Bike} title="Your details and work" subtitle={line(l1Line, 1)}
                state={l1State} partly={detailsDone && level < 1}
                onPress={() => (detailsDone ? nav.push('KycRider') : nav.push('EditProfile', { kyc: true }))} />
              <LevelCard number="Level 2" icon={ScanFace} title="Selfie, NIN and BVN" subtitle={line(l2Line, 2)}
                state={l2State} partly={selfieDone && level < 2} locked={level < 1}
                onPress={() => nav.push(selfieDone ? 'VerifyBvn' : 'KycLevel2')} />
              <LevelCard number="Level 3" icon={Home} title="Proof of address" subtitle={line('A photo of a recent utility bill', 3)}
                state={k.level3.state} locked={level < 2} onPress={() => nav.push('KycLevel3')} />
            </View>

            <Note icon={Lock}>Your details are encrypted. Every check is automatic, so you get the answer straight away.</Note>
          </>
        )}
      </Pad>
    </Screen>
  );
}
