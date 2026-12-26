import React from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { CircleAlert, Lock, WifiOff } from 'lucide-react-native';
import { Banner, Button, Card, ErrorState, HeroBackground, LargeTitle, Pad, ProgressBar, SafeTop, Screen, Skeleton, STROKE, T } from '../components/ui';
import { font, useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { SavingsCalendar } from '../components/SavingsCalendar';
import SavingsGoals from '../components/SavingsGoals';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { BNPL, useLoanTerms } from '../lib/bnpl';
import { dayMonthYear, naira, time } from '../lib/format';
import type { Savings } from '../lib/types';

/** 3.10 Savings vault — missed days are shown, never hidden. */
export default function SavingsScreen() {
  useLoanTerms(); // the admin's plan terms: re-render when they arrive
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => api<{ data: Savings }>('/api/wallet/savings').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const s = q.data;
  const stats = s?.dailyStats;
  const pct = stats?.total ? (stats.collected / stats.total) * 100 : 0;
  const perDay = Number(s?.savingsPerDay || BNPL.dailySavings);
  // These savings are part of bike payments: catching up means clearing everything owed.
  const catchUp = s && s.mainBalance < 0 ? Math.ceil(-s.mainBalance) : (stats?.missed ?? 0) * perDay;
  const unlock = s && s.lockedUntil && s.lockedUntil !== 'No active restriction' ? new Date(s.lockedUntil) : null;

  return (
    <Screen refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}>
      <SafeTop />
      <LargeTitle>Savings</LargeTitle>
      <Pad style={{ marginTop: 18, gap: 12 }}>
        {q.error && s ? <Banner tone="neu" icon={WifiOff} title={q.error.offline ? "You're offline" : "Couldn't refresh"}>{q.updatedAt ? `Showing data from ${time(q.updatedAt)}.` : q.error.message}</Banner> : null}
        {q.loading && !s ? <Skeleton w="100%" h={170} r={22} /> : !s ? (
          <ErrorState title="Couldn't load your savings" message={q.error?.message ?? ''} onRetry={q.refresh} />
        ) : (
          <>
            <View style={{ borderRadius: 22, overflow: 'hidden', padding: 20 }}>
              <HeroBackground />
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Lock size={16} color="rgba(255,255,255,0.62)" strokeWidth={STROKE} />
                <Text style={{ fontFamily: font.regular, fontSize: 13, color: 'rgba(255,255,255,0.62)' }}>Savings vault</Text>
              </View>
              <Text style={{ fontFamily: font.semibold, fontSize: 36, letterSpacing: -0.9, color: '#fff', marginTop: 8, fontVariant: ['tabular-nums'] }}>{naira(s.lockedSaving)}</Text>
              <Text style={{ fontFamily: font.regular, fontSize: 13, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>
                {unlock ? `Unlocks ${dayMonthYear(unlock)}, when your plan ends` : 'Locked until your plan ends'}
              </Text>
              {stats?.total ? (
                <>
                  <View style={{ marginTop: 18 }}><ProgressBar value={pct} color="#FFFFFF" track="rgba(255,255,255,0.14)" /></View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
                    <Text style={{ fontFamily: font.regular, fontSize: 12, color: 'rgba(255,255,255,0.6)', fontVariant: ['tabular-nums'] }}>{stats.collected} of {stats.total} days</Text>
                    <Text style={{ fontFamily: font.regular, fontSize: 12, color: 'rgba(255,255,255,0.6)', fontVariant: ['tabular-nums'] }}>Target {naira(stats.total * perDay)}</Text>
                  </View>
                </>
              ) : null}
            </View>

            {stats?.total ? (
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <Stat label="Collected" value={stats.collected} color={c.brandOnSurface} />
                <Stat label="Missed" value={stats.missed} color={stats.missed ? c.crit : c.ink} />
                <Stat label="To go" value={stats.pending} color={c.ink} />
              </View>
            ) : (
              <Card style={{ padding: 20 }}>
                <T v="headline">Bike plan savings</T>
                <T v="body" style={{ marginTop: 6 }}>
                  {s.savingsPlan?.intervalLabel
                    ? `Active plan: ${s.savingsPlan.intervalLabel} (${naira(s.savingsPlan.monthlyContribution ?? 0)}/mo at ${s.savingsPlan.interestRatePercent ?? 0}%/mo interest). Your savings unlock once your plan ends.`
                    : 'When you have a bike plan, the savings in each payment are kept here and paid back when the plan ends. You can also start your own savings plan below, with or without a bike plan.'}
                </T>
              </Card>
            )}

            {stats?.total ? <SavingsCalendar /> : null}

            {stats?.missed ? (
              <Banner tone="crit" icon={CircleAlert} title={`${stats.missed} day${stats.missed === 1 ? '' : 's'} missed.`}
                action={<Button small variant="destructiveSolid" title="Top up wallet" onPress={() => nav.push('TopUp', { amount: catchUp })} style={{ alignSelf: 'flex-start', marginTop: 10 }} />}>
                {`They're part of your bike payments. Top up ${naira(catchUp)} to clear what you owe, and they'll be saved automatically.`}
              </Banner>
            ) : null}

            <SavingsGoals />
          </>
        )}
      </Pad>
    </Screen>
  );
}

function Stat({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <Card style={{ flex: 1, padding: 14, borderRadius: 16 }}>
      <T v="title2" tabular color={color}>{value}</T>
      <T v="caption" style={{ fontSize: 12, marginTop: 2 }}>{label}</T>
    </Card>
  );
}
