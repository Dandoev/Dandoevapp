import React, { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import { PiggyBank } from 'lucide-react-native';
import { Button, Card, Pill, Row, STROKE, T } from './ui';
import { font, useTheme } from '../theme';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira } from '../lib/format';

type Option = { intervalDays: number | null; interestRatePercent: number; defaultAmount: number };
type Goal = {
  id: string; frequency: string; intervalDays: number; amount: number; interestRatePercent: number; savedAmount: number;
  status: 'active' | 'stopped' | 'released' | 'cancelled'; releaseDate: string; nextDueAt: string; missedCount: number;
  interestSoFar: number; interestAtRelease: number;
};
type Data = { goals: Goal[]; options: { daily: Option; weekly: Option; monthly: Option; minContribution: number } };

const FREQS = [
  { id: 'daily', label: 'Daily', days: 1, every: 'day' },
  { id: 'weekly', label: 'Weekly', days: 7, every: 'week' },
  { id: 'monthly', label: 'Monthly', days: 30, every: 'month' },
] as const;
const MONTHS = [1, 3, 6, 12];

/** Estimate: everything saved by the release date, and the interest (contribution × rate × days ÷ 30). */
function estimate(amount: number, intervalDays: number, months: number, rate: number) {
  const days = months * 30;
  let saved = 0, interest = 0;
  for (let d = 0; d < days; d += intervalDays) {
    saved += amount;
    interest += amount * (rate / 100) * ((days - d) / 30);
  }
  return { saved, interest: Math.round(interest) };
}

/** Savings plans customers start themselves: with or without a bike plan. */
export default function SavingsGoals() {
  const c = useTheme();
  const q = useAsync(() => api<{ data: Data }>('/api/savings/goals').then(r => r.data));
  const [freq, setFreq] = useState<(typeof FREQS)[number]['id']>('daily');
  const [amountText, setAmountText] = useState('');
  const [months, setMonths] = useState(3);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  const d = q.data;
  if (!d) return null;
  const f = FREQS.find(x => x.id === freq)!;
  const opt = d.options[freq];
  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const est = amount ? estimate(amount, f.days, months, opt.interestRatePercent) : null;
  const running = d.goals.filter(g => g.status === 'active' || g.status === 'stopped');

  const start = async () => {
    if (amount < d.options.minContribution) { Alert.alert('Choose an amount', `The smallest amount is ${naira(d.options.minContribution)}.`); return; }
    const release = new Date(Date.now() + months * 30 * 86_400_000);
    setBusy(true);
    try {
      await api('/api/savings/goals', { method: 'POST', body: { frequency: freq, amount, releaseDate: release.toISOString() } });
      setOpen(false); setAmountText('');
      q.reload();
      Alert.alert('Savings plan started', `We'll move ${naira(amount)} from your wallet every ${f.every} until ${dayMonthYear(release)}, then pay it all back with interest. Keep your wallet topped up so no saving is missed.`);
    } catch (e) {
      Alert.alert("Couldn't start it", (e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stop = (g: Goal) => Alert.alert('Stop saving?', `No more money will be added. The ${naira(g.savedAmount)} you saved stays locked until ${dayMonthYear(g.releaseDate)}, and is then paid back with its interest.`, [
    { text: 'Keep saving', style: 'cancel' },
    { text: 'Stop', style: 'destructive', onPress: () => { api('/api/savings/goals', { method: 'PATCH', body: { id: g.id, action: 'stop' } }).then(() => q.reload()).catch((e: unknown) => Alert.alert("Couldn't stop it", (e as Error).message)); } },
  ]);

  return (
    <View style={{ gap: 12 }}>
      <T v="headline" style={{ marginTop: 8 }}>My savings plans</T>
      {running.map(g => {
        const every = FREQS.find(x => x.days === g.intervalDays)?.every ?? `${g.intervalDays} days`;
        return (
          <Card key={g.id} style={{ padding: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
              <Text style={{ fontFamily: font.semibold, fontSize: 24, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(g.savedAmount)}</Text>
              <T v="caption">{g.status === 'stopped' ? 'Stopped' : `${naira(g.amount)} every ${every}`}</T>
            </View>
            <View style={{ marginTop: 10, gap: 2 }}>
              <Row label="Interest so far" value={naira(g.interestSoFar)} />
              <Row label="Released on" value={dayMonthYear(g.releaseDate)} />
              <Row label="Rate" value={`${g.interestRatePercent}% a month`} />
              {g.missedCount ? <Row label="Missed savings" value={String(g.missedCount)} /> : null}
            </View>
            {g.status === 'active' ? <Button small variant="text" title="Stop saving" onPress={() => stop(g)} style={{ alignSelf: 'flex-start', marginTop: 6 }} /> : null}
          </Card>
        );
      })}

      {!open ? (
        <Card onPress={() => setOpen(true)} style={{ padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PiggyBank size={22} color={c.brandOnSurface} strokeWidth={STROKE} />
          <View style={{ flex: 1 }}>
            <T v="headline">Start a savings plan</T>
            <T v="caption" style={{ marginTop: 2 }}>Save from your wallet daily, weekly or monthly, locked until a date you choose, with interest.</T>
          </View>
        </Card>
      ) : (
        <Card style={{ padding: 18 }}>
          <T v="headline">Start a savings plan</T>
          <T v="caption" style={{ marginTop: 10, marginBottom: 6 }}>How often</T>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {FREQS.map(x => <Pill key={x.id} label={`${x.label} · ${d.options[x.id].interestRatePercent}%/mo`} selected={freq === x.id} onPress={() => setFreq(x.id)} />)}
          </View>
          <T v="caption" style={{ marginTop: 14, marginBottom: 6 }}>Amount each {f.every}</T>
          <TextInput value={amountText} onChangeText={setAmountText} keyboardType="number-pad" placeholder={naira(opt.defaultAmount)} placeholderTextColor={c.ink3}
            accessibilityLabel="Amount each time"
            style={{ fontFamily: font.semibold, fontSize: 22, color: c.ink, borderWidth: 1, borderColor: c.line, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 10 }} />
          <T v="caption" style={{ marginTop: 14, marginBottom: 6 }}>Lock it for</T>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {MONTHS.map(m => <Pill key={m} label={m === 1 ? '1 month' : `${m} months`} selected={months === m} onPress={() => setMonths(m)} />)}
          </View>
          {est ? (
            <View style={{ marginTop: 14, gap: 2 }}>
              <Row label="You'll save" value={naira(est.saved)} />
              <Row label="Interest (about)" value={naira(est.interest)} />
              <Row label="Paid back on" value={dayMonthYear(new Date(Date.now() + months * 30 * 86_400_000))} bold />
            </View>
          ) : null}
          <T v="caption" style={{ marginTop: 10 }}>The first saving is taken from your wallet now. The money stays locked until the date; you can stop adding to it at any time.</T>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            <Button title="Start saving" onPress={start} loading={busy} style={{ flex: 1 }} />
            <Button variant="secondary" title="Cancel" onPress={() => setOpen(false)} />
          </View>
        </Card>
      )}
    </View>
  );
}
