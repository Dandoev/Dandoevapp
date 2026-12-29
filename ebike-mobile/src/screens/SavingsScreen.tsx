import React from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { CircleAlert, Lock, WifiOff } from 'lucide-react-native';
import { Banner, Button, ErrorState, HeroBackground, LargeTitle, Pad, ProgressBar, SafeTop, Screen, Skeleton, STROKE } from '../components/ui';
import { font } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { SavingsCalendar } from '../components/SavingsCalendar';
import SavingsGoals from '../components/SavingsGoals';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira, time } from '../lib/format';
import type { Savings } from '../lib/types';

/** 3.10 Savings vault — missed days are shown, never hidden. */
export default function SavingsScreen() {
  const nav = useNav();
  const q = useAsync(() => api<{ data: Savings }>('/api/wallet/savings').then(r => r.data));
  useFocusEffect(() => { if (q.data) q.reload(); });
  const s = q.data;
  const stats = s?.dailyStats;
  const perDay = Number(s?.savingsPerDay ?? 0);
  // Only older bike plans have savings inside their payments.
  const fromPlan = !!stats?.total || Number(s?.lockedSaving ?? 0) > 0;
  const own = s?.own ?? [];
  // The bar in the card follows the money shown above it.
  const only = !fromPlan && own.length === 1 ? own[0] : null;
  const progress = fromPlan ? { days: stats, each: perDay, unit: 'days' }
    : { days: only?.days, each: only?.amount ?? 0, unit: only?.intervalDays === 1 ? 'days' : 'savings' };
  // Catching up means clearing everything owed (payments and savings) when the wallet is in minus.
  const owes = s && s.mainBalance < 0 ? Math.ceil(-s.mainBalance) : 0;
  // A calendar for the savings in an older bike plan, and for each plan they started themselves.
  const calendars: { goalId?: string; missed: number; daily: boolean; topUp: number }[] = [
    ...(stats?.total ? [{ missed: stats.missed, daily: true, topUp: owes || stats.missed * perDay }] : []),
    ...own.flatMap(g => g.days?.total ? [{ goalId: g.id, missed: g.days.owed, daily: g.intervalDays === 1, topUp: owes || Math.ceil(g.days.owedAmount) }] : []),
    // Nothing saved yet (new customers): this month with no days marked, until they start a plan.
    ...(!fromPlan && !own.length ? [{ missed: 0, daily: true, topUp: 0 }] : []),
  ];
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
              <Text style={{ fontFamily: font.semibold, fontSize: 36, letterSpacing: -0.9, color: '#fff', marginTop: 8, fontVariant: ['tabular-nums'] }}>{naira(fromPlan ? s.lockedSaving : s.totalSaved ?? 0)}</Text>
              <Text style={{ fontFamily: font.regular, fontSize: 13, color: 'rgba(255,255,255,0.6)', marginTop: 2 }}>
                {only ? `Unlocks ${dayMonthYear(only.releaseDate)}, with interest`
                  : !fromPlan ? (own.length ? 'Paid back with interest on the release date' : 'Savings are optional. Start a plan below.')
                  : unlock ? `Unlocks ${dayMonthYear(unlock)}, when your plan ends` : 'Locked until your plan ends'}
              </Text>
              {progress.days?.total ? (
                <>
                  <View style={{ marginTop: 18 }}><ProgressBar value={(progress.days.collected / progress.days.total) * 100} color="#FFFFFF" track="rgba(255,255,255,0.14)" /></View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
                    <Text style={{ fontFamily: font.regular, fontSize: 12, color: 'rgba(255,255,255,0.6)', fontVariant: ['tabular-nums'] }}>{progress.days.collected} of {progress.days.total} {progress.unit}</Text>
                    <Text style={{ fontFamily: font.regular, fontSize: 12, color: 'rgba(255,255,255,0.6)', fontVariant: ['tabular-nums'] }}>Target {naira(progress.days.total * progress.each)}</Text>
                  </View>
                </>
              ) : null}
            </View>

            {calendars.map(k => (
              <React.Fragment key={k.goalId ?? 'bike-plan'}>
                <SavingsCalendar goalId={k.goalId} stamp={q.updatedAt} />
                {k.missed ? (
                  <Banner tone="crit" icon={CircleAlert}
                    action={<Button small variant="destructiveSolid" title={`Top up ${naira(k.topUp)}`} onPress={() => nav.push('TopUp', { amount: k.topUp })} style={{ alignSelf: 'flex-start', marginTop: 10 }} />}>
                    <Text style={{ fontFamily: font.semibold }}>{`${k.missed} ${k.daily ? 'day' : 'saving'}${k.missed === 1 ? '' : 's'} missed.`}</Text>
                    {` Top up your wallet and ${k.missed === 1 ? "it'll" : "they'll"} be collected automatically.`}
                  </Banner>
                ) : null}
              </React.Fragment>
            ))}

            <SavingsGoals onStarted={q.reload} />
          </>
        )}
      </Pad>
    </Screen>
  );
}

