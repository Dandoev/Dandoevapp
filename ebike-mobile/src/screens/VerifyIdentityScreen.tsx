import React from 'react';
import { RefreshControl, View } from 'react-native';
import { Bike, Fingerprint, Home, Lock, PartyPopper, ScanFace, ShoppingBag, UserPen, Users } from 'lucide-react-native';
import { Banner, Button, Card, ErrorState, Note, Pad, ProgressBar, Screen, Skeleton, T, TopBar } from '../components/ui';
import { LevelCard } from '../components/kyc';
import { useTheme } from '../theme';
import { useFocusEffect, useNav, useParams } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { isKycDone, kycStepCounts, nextScreenFor } from '../lib/kycLimits';
import { kycBike } from '../lib/kycBike';
import type { KycProgress, StepState } from '../lib/types';

const started = (s: StepState) => s === 'pending' || s === 'verified';

/**
 * Unified KYC verification (no levels). Required for Buy Now, Pay Later;
 * outright buyers do not need KYC. All parts are unlocked and completed together.
 */
export default function VerifyIdentityScreen() {
  const c = useTheme();
  const nav = useNav();
  const params = useParams<'VerifyIdentity'>();
  // Opened from Home or Profile: the bike the rider picked for KYC earlier.
  const bike = params?.bike ?? kycBike();
  const q = useAsync(() => api<{ data: KycProgress }>('/api/kyc/status').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const k = q.data;

  const done = isKycDone(k);
  const go = k ? nextScreenFor(k, bike) : null;
  // Riders choose their bike first, then do KYC for it (the bike is carried through every step).
  const needsBike = !bike && !done;
  const chooseBike = () => nav.reset('Main', { tab: 'Shop' });
  const open = () => { if (go) (nav.push as any)(go.name, go.params); };
  const step = (fn: () => void) => () => (needsBike ? chooseBike() : fn());
  const counts = k ? kycStepCounts(k) : { done: 0, total: 6 };

  const detailsDone = !!k && k.details.state === 'verified';
  const workDone = !!k && started(k.rider.state);
  const selfieDone = !!k && started(k.level2.state);
  const bvnDone = !!k && k.level1.bvn === 'verified';

  const footer = !k ? undefined : done
    ? bike
      ? <Button title="Select Loan Plan" onPress={() => nav.replace('PlanPicker', { bike })} />
      : undefined
    : needsBike
      ? <Button icon={ShoppingBag} title="Choose your bike" onPress={chooseBike} />
      : go
        ? <Button title={counts.done === 0 ? 'Start KYC' : 'Continue KYC'} onPress={open} />
        : undefined;

  return (
    <Screen
      topBar={<TopBar onBack={nav.canGoBack ? nav.back : undefined} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
      footer={footer}
    >
      <Pad>
        <T v="title1">KYC Verification</T>
        <T v="body" style={{ marginTop: 8 }}>
          {bike
            ? `Complete all details below once to get your ${bike.name} on Buy Now, Pay Later. Outright buyers don't need KYC.`
            : "Complete all details below once to apply for Buy Now, Pay Later. Outright buyers don't need KYC."}
        </T>
        {needsBike && k ? (
          <View style={{ marginTop: 14 }}>
            <Banner tone="info" icon={ShoppingBag} title="Choose your bike first">
              Pick the bike you want in the Shop and tap Buy Now, Pay Later. Your KYC continues from there.
            </Banner>
          </View>
        ) : null}

        {q.loading && !k ? (
          <View style={{ marginTop: 24, gap: 12 }}>{[0, 1, 2, 3, 4, 5].map(i => <Skeleton key={i} w="100%" h={88} r={20} />)}</View>
        ) : !k ? (
          <View style={{ marginTop: 20 }}><ErrorState title="Couldn't load this page" message={q.error?.message ?? ''} onRetry={q.refresh} /></View>
        ) : (
          <>
            <Card style={{ padding: 16, marginTop: 20, backgroundColor: c.tint }}>
              <T v="caption">KYC progress</T>
              <T v="headline" style={{ marginTop: 4 }}>
                {done ? 'All KYC sections submitted' : `${counts.done} of ${counts.total} completed`}
              </T>
              <View style={{ marginTop: 12 }}>
                <ProgressBar value={(counts.done / counts.total) * 100} />
              </View>
            </Card>

            {done ? (
              <View style={{ marginTop: 14 }}>
                <Banner tone="pos" icon={PartyPopper} title="KYC complete">
                  {bike ? 'You can now choose your loan plan and complete your application.' : 'Your KYC is complete. You can now apply for Buy Now, Pay Later on any bike.'}
                </Banner>
              </View>
            ) : null}

            <View style={{ marginTop: 18 }}>
              <LevelCard
                number="Step 1"
                icon={UserPen}
                title="Personal details"
                subtitle={detailsDone ? 'Name, phone, address and date of birth saved' : `Add your ${k.details.missing.join(', ') || 'date of birth and address'}`}
                state={k.details.state}
                onPress={step(() => nav.push('EditProfile', { kyc: true, ...(bike ? { bike } : {}) }))}
              />
              <LevelCard
                number="Step 2"
                icon={Bike}
                title="Work details"
                subtitle={workDone ? 'Delivery company and activity submitted' : 'Company you ride for, start month and dashboard screenshot'}
                state={k.rider.state}
                onPress={step(() => nav.push('KycRider', bike ? { bike } : undefined))}
              />
              <LevelCard
                number="Step 3"
                icon={ScanFace}
                title="Selfie & NIN"
                subtitle={selfieDone ? 'Selfie and NIN submitted' : 'Take a live selfie matched to your 11-digit NIN'}
                state={k.level2.state}
                onPress={step(() => nav.push('KycLevel2', bike ? { bike } : undefined))}
              />
              <LevelCard
                number="Step 4"
                icon={Fingerprint}
                title="BVN verification"
                subtitle={bvnDone ? 'BVN verified with your bank' : 'Verify your 11-digit BVN with Mono'}
                state={k.level1.bvn}
                onPress={step(() => nav.push('VerifyBvn', bike ? { bike } : undefined))}
              />
              <LevelCard
                number="Step 5"
                icon={Home}
                title="Proof of address"
                subtitle={started(k.level3.state) ? 'Address proof submitted' : 'Verify your address via Mono meter lookup or a utility bill'}
                state={k.level3.state}
                onPress={step(() => nav.push('KycLevel3', bike ? { bike } : undefined))}
              />
              <LevelCard
                number="Step 6"
                icon={Users}
                title="Guarantors"
                subtitle={
                  k.guarantors?.state === 'verified' ? 'Both guarantors accepted'
                    : k.guarantors?.state === 'needs_info' ? 'A guarantor declined: add someone else'
                    : k.guarantors && started(k.guarantors.state) ? `Added · ${k.guarantors.accepted} of 2 have filled their form`
                    : 'Add 2 people: we text them a link to fill their details'
                }
                state={k.guarantors?.state ?? 'not_started'}
                onPress={step(() => nav.push('KycGuarantors', bike ? { bike } : undefined))}
              />
            </View>

            <Note icon={Lock}>Your details are encrypted and used only to verify your identity for Buy Now, Pay Later.</Note>
          </>
        )}
      </Pad>
    </Screen>
  );
}
