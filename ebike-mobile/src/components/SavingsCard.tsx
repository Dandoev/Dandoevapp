import React from 'react';
import { Text, View } from 'react-native';
import { ChevronRight, PiggyBank } from 'lucide-react-native';
import { Card, ProgressBar, STROKE, T } from './ui';
import { font, useTheme } from '../theme';
import { dayMonthYear, naira } from '../lib/format';
import type { Savings } from '../lib/types';

const every = (days: number) => (days === 1 ? 'a day' : days === 7 ? 'a week' : days === 30 ? 'a month' : `every ${days} days`);

/** Savings on Home: everything saved, how much each time, where it comes from and when it unlocks. */
export default function SavingsCard({ s, onOpen }: { s: Savings; onOpen: () => void }) {
  const c = useTheme();
  const own = s.own ?? [];
  const stats = s.dailyStats;
  const onPlan = stats.total > 0 || s.lockedSaving > 0;
  if (!onPlan && !own.length) return null;
  const perDay = Number(s.savingsPerDay ?? 0);
  const unlock = s.lockedUntil && s.lockedUntil !== 'No active restriction' ? s.lockedUntil : null;

  return (
    <Card onPress={onOpen} style={{ padding: 18 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <PiggyBank size={18} color={c.brandOnSurface} strokeWidth={STROKE} />
        <T v="headline" style={{ flex: 1 }}>Savings</T>
        <ChevronRight size={18} color={c.ink3} strokeWidth={STROKE} />
      </View>
      <Text style={{ fontFamily: font.semibold, fontSize: 28, color: c.ink, marginTop: 8, fontVariant: ['tabular-nums'] }}>{naira(s.totalSaved ?? s.lockedSaving)}</Text>

      {onPlan ? (
        <View style={{ marginTop: 6 }}>
          <T v="caption">{perDay > 0 ? `${naira(perDay)} a day, inside your bike payments` : 'From your bike payments'}</T>
          {stats.total ? (
            <>
              <View style={{ marginTop: 10 }}><ProgressBar value={(stats.collected / stats.total) * 100} /></View>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                <T v="caption" tabular>{stats.collected} of {stats.total} days saved</T>
                {stats.missed ? <T v="caption" tabular color={c.crit}>{stats.missed} missed</T> : null}
              </View>
            </>
          ) : null}
          {unlock ? <T v="caption" style={{ marginTop: 4 }}>Unlocks {dayMonthYear(unlock)}, when your plan ends</T> : null}
        </View>
      ) : null}

      {own.map(g => (
        <View key={g.id} style={{ marginTop: 6 }}>
          <T v="caption">
            {`${naira(g.amount)} ${every(g.intervalDays)}, ${g.source === 'bank' ? 'from your wallet first, then your bank' : 'from your wallet'}`}
          </T>
          <T v="caption" style={{ marginTop: 4 }}>Paid back with interest on {dayMonthYear(g.releaseDate)}</T>
        </View>
      ))}
    </Card>
  );
}
