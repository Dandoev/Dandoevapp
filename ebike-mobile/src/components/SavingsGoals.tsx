import React, { useState } from 'react';
import { Alert, Text, TextInput, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { Landmark, Lock, PiggyBank, Wallet } from 'lucide-react-native';
import { Button, Card, Pill, Row, STROKE, T } from './ui';
import { font, useTheme } from '../theme';
import { api, ApiError } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira } from '../lib/format';
import { useBankChoice } from './BankChoice';

type Source = 'bank' | 'wallet';
type Option = { intervalDays: number | null; interestRatePercent: number; defaultAmount: number };
type Goal = {
  id: string; frequency: string; intervalDays: number; source?: Source; amount: number; interestRatePercent: number; savedAmount: number;
  status: 'active' | 'stopped' | 'released' | 'cancelled'; releaseDate: string; nextDueAt: string; missedCount: number;
  interestSoFar: number; interestAtRelease: number;
};
type Data = {
  goals: Goal[];
  options: { daily: Option; weekly: Option; monthly: Option; minContribution: number };
  /** Direct debit offered at all, and whether a bank account is linked (older servers: missing). */
  bank?: { available: boolean; linked: boolean };
  /** The savings plan chosen with the bike plan: it locks out starting another. */
  bikePlanSavings?: { type: string; label: string; amount: number } | null;
};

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

/**
 * Savings plans customers start themselves: with or without a bike plan. Paid from the bank by
 * direct debit (the default when offered) or from the wallet. Once chosen a plan is locked in:
 * no changing it, no stopping it and no second plan, until its release date.
 */
export default function SavingsGoals() {
  const c = useTheme();
  const q = useAsync(() => api<{ data: Data }>('/api/savings/goals').then(r => r.data));
  const [freq, setFreq] = useState<(typeof FREQS)[number]['id']>('daily');
  const [amountText, setAmountText] = useState('');
  const [months, setMonths] = useState(3);
  const [source, setSource] = useState<Source | null>(null);
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [open, setOpen] = useState(false);
  const { chooseBank, bankSheet } = useBankChoice();

  const d = q.data;
  if (!d) return null;
  const f = FREQS.find(x => x.id === freq)!;
  const opt = d.options[freq];
  const amount = Number(amountText.replace(/[^\d]/g, '')) || 0;
  const est = amount ? estimate(amount, f.days, months, opt.interestRatePercent) : null;
  const running = d.goals.filter(g => g.status === 'active' || g.status === 'stopped');
  const bankOffered = d.bank?.available === true;
  const from: Source = source ?? (bankOffered ? 'bank' : 'wallet');
  const needsBank = from === 'bank' && !d.bank?.linked;
  const locked = running.length > 0 || !!d.bikePlanSavings;

  const linkBank = async () => {
    setLinking(true);
    try {
      const choice = await chooseBank();
      if (!choice) return;
      const r = await api<any>('/api/payments/mandate', { method: 'POST', body: { returnTo: 'app', purpose: 'savings', ...choice } });
      const url: string | undefined = r.url ?? r.data?.url;
      if (!url) throw new Error('We could not start the bank setup. Please try again.');
      await WebBrowser.openAuthSessionAsync(url, 'dandoev://direct-debit-done');
      await api('/api/payments/mandate', { method: 'PATCH' }).catch(() => null);
      q.reload();
    } catch (e) {
      // Already linked: just refresh.
      if (e instanceof ApiError && e.status === 409) q.reload();
      else Alert.alert('Could not link your bank', (e as Error).message);
    } finally {
      setLinking(false);
    }
  };

  /** A running plan paid from the wallet moves to the bank (linking it first if needed). */
  const switchToBank = (goalId: string) => {
    Alert.alert(
      'Use your bank when your wallet is short?',
      'Each saving is taken from your wallet first, and only what is missing comes from your bank by direct debit. The amount, how often and the release date stay the same.',
      [
        { text: 'Not now', style: 'cancel' },
        {
          text: 'Yes, use my bank', onPress: async () => {
            setLinking(true);
            try {
              if (!d.bank?.linked) {
                await linkBank();
                const fresh = await api<{ data: Data }>('/api/savings/goals').then(r => r.data).catch(() => null);
                if (!fresh?.bank?.linked) return; // not finished at the bank: nothing changes
              }
              await api('/api/savings/goals', { method: 'PATCH', body: { goalId, source: 'bank' } });
              q.reload();
              Alert.alert('Done', 'Your savings will come from your wallet first, then your bank for anything missing.');
            } catch (e) {
              Alert.alert("Couldn't change it", (e as Error).message);
            } finally {
              setLinking(false);
            }
          },
        },
      ],
    );
  };

  const start = () => {
    if (amount < d.options.minContribution) { Alert.alert('Choose an amount', `The smallest amount is ${naira(d.options.minContribution)}.`); return; }
    const release = new Date(Date.now() + months * 30 * 86_400_000);
    const fromText = from === 'bank' ? 'your wallet first, then your bank account by direct debit for anything missing' : 'your wallet';
    // A plan is locked in once started: make sure first.
    Alert.alert(
      'Lock in this savings plan?',
      `${naira(amount)} every ${f.every} from ${fromText}, until ${dayMonthYear(release)}.\n\nOnce started it can’t be changed, stopped or swapped for another plan. The money is paid back with interest on ${dayMonthYear(release)}.`,
      [
        { text: 'Not yet', style: 'cancel' },
        { text: 'Lock it in', onPress: () => doStart(release) },
      ],
    );
  };

  const doStart = async (release: Date) => {
    setBusy(true);
    try {
      await api('/api/savings/goals', { method: 'POST', body: { frequency: freq, amount, releaseDate: release.toISOString(), source: from } });
      setOpen(false); setAmountText('');
      q.reload();
      Alert.alert('Savings plan locked in', from === 'bank'
        ? `We'll save ${naira(amount)} every ${f.every} until ${dayMonthYear(release)}, from your wallet first and your bank for anything missing, then pay it all back with interest.`
        : `We'll move ${naira(amount)} from your wallet every ${f.every} until ${dayMonthYear(release)}, then pay it all back with interest. Keep your wallet topped up.`);
    } catch (e) {
      if (e instanceof ApiError && e.status === 412) { q.reload(); Alert.alert('Link your bank first', e.message); }
      else Alert.alert("Couldn't start it", (e as Error).message);
      if (e instanceof ApiError && e.status === 409) { setOpen(false); q.reload(); }
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ gap: 12 }}>
      <T v="headline" style={{ marginTop: 8 }}>My savings plan</T>
      {running.map(g => {
        const every = FREQS.find(x => x.days === g.intervalDays)?.every ?? `${g.intervalDays} days`;
        return (
          <Card key={g.id} style={{ padding: 18 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontFamily: font.semibold, fontSize: 24, color: c.ink, fontVariant: ['tabular-nums'] }}>{naira(g.savedAmount)}</Text>
              <LockedTag />
            </View>
            <T v="caption" style={{ marginTop: 2 }}>{g.status === 'stopped' ? 'Stopped by DandoEV' : `${naira(g.amount)} every ${every}`}</T>
            <View style={{ marginTop: 10, gap: 2 }}>
              <Row label="Paid from" value={g.source === 'bank' ? 'Wallet, then bank' : 'Wallet'} />
              {g.status === 'active' && new Date(g.nextDueAt) <= new Date(g.releaseDate) ? <Row label="Next saving" value={dayMonthYear(g.nextDueAt)} /> : null}
              <Row label="Interest so far" value={naira(g.interestSoFar)} />
              <Row label="Released on" value={dayMonthYear(g.releaseDate)} bold />
              <Row label="Rate" value={`${g.interestRatePercent}% a month`} />
              {g.missedCount ? <Row label="Savings not paid" value={String(g.missedCount)} /> : null}
            </View>
            <T v="caption" style={{ marginTop: 10 }}>Locked in: this plan can’t be changed or stopped. Everything saved is paid back with interest on the release date.</T>
            {g.status === 'active' && g.source !== 'bank' && bankOffered ? (
              <Button small variant="secondary" icon={Landmark} title="Use my bank when my wallet is short" onPress={() => switchToBank(g.id)} loading={linking}
                style={{ alignSelf: 'flex-start', marginTop: 12 }} />
            ) : null}
          </Card>
        );
      })}

      {!running.length && d.bikePlanSavings ? (
        <Card style={{ padding: 18 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <T v="headline">Chosen with your bike plan</T>
            <LockedTag />
          </View>
          <T v="body" style={{ marginTop: 6 }}>
            {`${d.bikePlanSavings.label}${d.bikePlanSavings.amount ? `, ${naira(d.bikePlanSavings.amount)} each time` : ''}. This savings plan is locked in with your bike plan and runs until your plan ends.`}
          </T>
        </Card>
      ) : null}

      {locked ? null : !open ? (
        <Card onPress={() => setOpen(true)} style={{ padding: 18, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <PiggyBank size={22} color={c.brandOnSurface} strokeWidth={STROKE} />
          <View style={{ flex: 1 }}>
            <T v="headline">Start a savings plan</T>
            <T v="caption" style={{ marginTop: 2 }}>Save daily, weekly or monthly from your bank or wallet, locked until a date you choose, with interest.</T>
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

          <T v="caption" style={{ marginTop: 14, marginBottom: 6 }}>Pay from</T>
          {bankOffered ? (
            <SourceCard selected={from === 'bank'} onPress={() => setSource('bank')} icon={Landmark} title="My wallet, then my bank"
              subtitle={d.bank?.linked ? 'Your wallet pays first. Only what is missing is taken from your linked bank.' : 'Link your bank once. Your wallet pays first, and only what is missing is taken from your bank.'} />
          ) : null}
          <SourceCard selected={from === 'wallet'} onPress={() => setSource('wallet')} icon={Wallet} title="My wallet only"
            subtitle="Taken from your wallet. If it’s short, the rest shows as a minus until you top up." style={{ marginTop: bankOffered ? 8 : 0 }} />

          {est ? (
            <View style={{ marginTop: 14, gap: 2 }}>
              <Row label="You'll save" value={naira(est.saved)} />
              <Row label="Interest (about)" value={naira(est.interest)} />
              <Row label="Paid back on" value={dayMonthYear(new Date(Date.now() + months * 30 * 86_400_000))} bold />
            </View>
          ) : null}
          <T v="caption" style={{ marginTop: 10 }}>{'The first saving is taken now. Once started the plan is locked in: it can’t be changed, stopped or swapped for another, and the money stays locked until the date.'}</T>
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
            {needsBank
              ? <Button icon={Landmark} title="Link my bank account" onPress={linkBank} loading={linking} style={{ flex: 1 }} />
              : <Button title="Start saving" onPress={start} loading={busy} style={{ flex: 1 }} />}
            <Button variant="secondary" title="Close" onPress={() => setOpen(false)} />
          </View>
        </Card>
      )}
      {bankSheet}
    </View>
  );
}

function LockedTag() {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 26, borderRadius: 13, backgroundColor: c.tint }}
      accessibilityLabel="Locked in">
      <Lock size={13} color={c.brandOnSurface} strokeWidth={STROKE} />
      <Text style={{ fontFamily: font.semibold, fontSize: 12, color: c.brandOnSurface }}>Locked in</Text>
    </View>
  );
}

function SourceCard({ selected, onPress, icon: Icon, title, subtitle, style }: {
  selected: boolean; onPress: () => void; icon: typeof Wallet; title: string; subtitle: string; style?: any;
}) {
  const c = useTheme();
  return (
    <Card onPress={onPress} style={[{ padding: 14, borderWidth: selected ? 1.5 : 1, borderColor: selected ? c.brandOnSurface : c.line2 }, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }} accessibilityRole="radio" accessibilityState={{ selected }}>
        <Icon size={20} color={c.brandOnSurface} strokeWidth={STROKE} />
        <View style={{ flex: 1 }}>
          <T v="bodyMedium">{title}</T>
          <T v="caption">{subtitle}</T>
        </View>
        <View style={{ width: 20, height: 20, borderRadius: 10, borderWidth: selected ? 6 : 1.5, borderColor: selected ? c.brandOnSurface : c.line }} />
      </View>
    </Card>
  );
}
