import React from 'react';
import { RefreshControl, Text, View } from 'react-native';
import { ArrowLeftRight, ArrowUpRight, Clock, Plus, WifiOff } from 'lucide-react-native';
import { Banner, Button, Card, Cell, Chip, ErrorState, Group, LargeTitle, Pad, ProgressRing, SafeTop, Screen, Skeleton, T, IconTile } from '../components/ui';
import { font, useTheme } from '../theme';
import { useFocusEffect, useNav } from '../navigation';
import { useTabs } from '../tabs';
import { useAccount } from '../lib/account';
import { naira, shortDate, time } from '../lib/format';
import { loanStatus, repaymentStatus } from '../lib/status';
import type { Repayment } from '../lib/types';
import DirectDebitCard from '../components/DirectDebitCard';
import { RepaymentCalendar } from '../components/RepaymentCalendar';

/** 3.9 My plan — ring, next payment and the start of the schedule. */
export default function PaymentsScreen() {
  const c = useTheme();
  const nav = useNav();
  const { setTab } = useTabs();
  const acc = useAccount();
  useFocusEffect(() => { if (acc.data) acc.reload(); });
  const a = acc.data;
  const loan = a?.loan;

  const header = (
    <>
      <SafeTop />
      <LargeTitle right={loan ? <Chip tone={loanStatus[loan.status].tone} label={loanStatus[loan.status].label} /> : undefined}>Payments</LargeTitle>
    </>
  );

  if (acc.loading && !a) {
    return <Screen>{header}<Pad style={{ marginTop: 18, gap: 12 }}><Card style={{ padding: 20, flexDirection: 'row', gap: 20 }}><Skeleton w={108} h={108} r={54} /><View style={{ gap: 8, justifyContent: 'center' }}><Skeleton w={120} h={10} /><Skeleton w={140} h={20} /><Skeleton w={90} h={10} /></View></Card></Pad></Screen>;
  }

  const sorted = [...(loan?.repayments ?? [])].sort((x, y) => +new Date(x.dueDate) - +new Date(y.dueDate));
  const next = a?.nextDue;
  const upcoming = sorted.filter(r => r.status !== 'paid' && r.id !== next?.id).slice(0, 1);
  const recentPaid = sorted.filter(r => r.status === 'paid').slice(-2).reverse();

  return (
    <Screen refresh={<RefreshControl refreshing={acc.refreshing} onRefresh={acc.refresh} />}>
      {header}
      <Pad style={{ marginTop: 18, gap: 12 }}>
        {acc.error ? (
          <Banner tone="neu" icon={WifiOff} title={acc.error.offline ? "You're offline" : "Couldn't refresh"}>
            {a && acc.updatedAt ? `Showing data from ${time(acc.updatedAt)}.` : acc.error.message}
          </Banner>
        ) : null}
        {!a ? <ErrorState title="Couldn't load your payments" message={acc.error?.message ?? ''} onRetry={acc.refresh} /> : !loan ? (
          <>
          {/* Needed before they collect the bike, so it can't wait for the plan to start. */}
          {a.application?.status === 'approved' ? <DirectDebitCard /> : null}
          <Card style={{ padding: 24, alignItems: 'center' }}>
            <T v="headline">{a.application ? 'Your plan starts when you receive your bike' : 'No plan yet'}</T>
            <T v="caption" style={{ marginTop: 6, textAlign: 'center' }}>
              {a.application ? 'Your payment schedule appears here once your application is approved and your bike is delivered.' : 'Choose a bike and a plan, and your payment schedule will appear here.'}
            </T>
            <Button small title={a.application ? 'View application' : 'Browse bikes'} style={{ marginTop: 18 }}
              onPress={() => (a.application ? nav.push('ApplicationStatus', { loanId: a.application.id }) : setTab('Shop'))} />
          </Card>
          </>
        ) : (
          <>
            <Card style={{ padding: 20, flexDirection: 'row', gap: 20, alignItems: 'center' }}>
              <ProgressRing value={a.progress}>
                <Text style={{ fontFamily: font.semibold, fontSize: 24, color: c.ink, letterSpacing: -0.5, fontVariant: ['tabular-nums'] }}>{Math.floor(a.progress)}%</Text>
                <Text style={{ fontFamily: font.regular, fontSize: 11, color: c.ink2 }}>repaid</Text>
              </ProgressRing>
              <View style={{ flex: 1 }}>
                <T v="caption">{loan.bike.name} · {loan.tenure} months</T>
                <T v="title2" tabular style={{ marginTop: 4, fontSize: 21 }}>{naira(a.amountPaid)}</T>
                <T v="caption" tabular>of {naira(a.totalRepayable)}</T>
                <T v="caption" tabular color={c.ink} style={{ marginTop: 8 }}>{a.paymentsLeft} payments left</T>
              </View>
            </Card>

            {next ? (
              <Card style={{ padding: 16 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                  <IconTile icon={Clock} tone={a.isOverdue ? 'crit' : 'warn'} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontFamily: font.semibold, fontSize: 15.5, color: c.ink, fontVariant: ['tabular-nums'] }}>
                      {naira(Number(next.amount) - Number(next.amountPaid || 0))} {a.isOverdue ? 'was due' : 'due'} {shortDate(next.dueDate)}
                    </Text>
                    <T v="caption">{a.isOverdue ? `${a.daysLate} day${a.daysLate === 1 ? '' : 's'} late` : 'Auto‑debit from your wallet'}</T>
                  </View>
                </View>
                <Button title="Pay now" onPress={() => nav.push('PayNow', { loan, repayment: next })} style={{ height: 46, marginTop: 14, borderRadius: 13 }} />
              </Card>
            ) : null}

            <RepaymentCalendar refreshKey={acc.updatedAt ? String(acc.updatedAt) : null} />
            <DirectDebitCard />

            <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12 }}>
              <T v="headline" style={{ flex: 1 }}>Schedule</T>
              <Text onPress={() => nav.push('Schedule', { loan })} style={{ fontFamily: font.semibold, fontSize: 14, color: c.brandOnSurface }}>See all</Text>
            </View>
            <Group>
              {[...upcoming, ...recentPaid].map(r => <ScheduleRow key={r.id} r={r} />)}
            </Group>
          </>
        )}
        <Group style={{ marginTop: 18 }}>
          <Cell icon={ArrowLeftRight} tone="neu" title="Transactions" subtitle="Every payment, top‑up and saving" chevron onPress={() => nav.push('Transactions')} />
          <Cell icon={Plus} tone="neu" title="Top up wallet" subtitle="Instalments are collected from your wallet" chevron onPress={() => nav.push('TopUp')} />
          <Cell icon={ArrowUpRight} tone="neu" title="Withdraw" subtitle="Send wallet money to your bank" chevron onPress={() => nav.push('Withdraw')} />
        </Group>
      </Pad>
    </Screen>
  );
}

export function ScheduleRow({ r, showNumber }: { r: Repayment; showNumber?: boolean }) {
  const c = useTheme();
  const st = repaymentStatus[r.status];
  return (
    <Cell
      title={shortDate(r.dueDate)}
      subtitle={showNumber ? `Payment ${r.installmentNumber}` : undefined}
      right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <Chip tone={st.tone} label={st.label} />
          <Text style={{ fontFamily: font.semibold, fontSize: 15, color: c.ink, fontVariant: ['tabular-nums'], minWidth: 72, textAlign: 'right' }}>{naira(r.amount)}</Text>
        </View>
      }
    />
  );
}
