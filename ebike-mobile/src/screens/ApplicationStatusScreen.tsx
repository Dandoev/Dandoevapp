import React from 'react';
import { RefreshControl, View } from 'react-native';
import { Bike, CircleCheck, Clock, Info } from 'lucide-react-native';
import { BikeImage, Button, Card, Cell, ErrorState, Group, Hairline, Pad, Row, Screen, Skeleton, StatusHeader, T, Timeline, TopBar } from '../components/ui';
import { useNav, useParams, useFocusEffect } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira, time } from '../lib/format';
import type { Loan } from '../lib/types';
import { everyLabel } from '../lib/bnpl';
import { BankCheckCard } from '../components/BankCheckCard';

/** 3.24 Under review · 3.25 Approved · 3.26 Not approved */
export default function ApplicationStatusScreen() {
  const nav = useNav();
  const params = useParams<'ApplicationStatus'>();
  const q = useAsync(async () => {
    const loans = (await api<{ data: Loan[] }>('/api/loans')).data ?? [];
    return loans.find(l => l.id === params?.loanId) ?? loans[0] ?? null;
  });
  useFocusEffect(() => { if (q.data) q.reload(); });
  const loan = q.data;
  const home = () => nav.reset('Main');

  if (q.loading) {
    return <Screen topBar={<TopBar onClose={home} />}><Pad style={{ paddingTop: 40 }}><Skeleton w={72} h={72} r={22} /><Skeleton w={240} h={28} style={{ marginTop: 24 }} /><Skeleton w="100%" h={60} style={{ marginTop: 14 }} /></Pad></Screen>;
  }
  if (!loan) {
    return (
      <Screen topBar={<TopBar onClose={home} />}>
        <Pad style={{ paddingTop: 20 }}>
          {q.error ? <ErrorState title="Couldn't load your application" message={q.error.message} onRetry={q.refresh} />
            : <ErrorState title="No application yet" message="Choose a bike in the Shop to start one." />}
        </Pad>
      </Screen>
    );
  }

  const summary = (
    <Card style={{ paddingHorizontal: 18, paddingVertical: 6, marginTop: 28 }}>
      <View style={{ flexDirection: 'row', gap: 14, alignItems: 'center', paddingVertical: 12 }}>
        <BikeImage uri={loan.bike.images?.[0]} height={52} radius={12} style={{ width: 64 }} />
        <View style={{ flex: 1 }}><T v="headline">{loan.bike.name}</T><T v="caption">{loan.tenure}‑month plan</T></View>
      </View>
      <Hairline />
      <Row label="Repayment" value={`${naira(loan.monthlyRepayment)} ${everyLabel(loan.repaymentIntervalDays)}`} />
      <Row label="Total repayable" value={naira(loan.totalRepayable)} />
    </Card>
  );

  if (loan.status === 'approved' || loan.status === 'active') {
    return (
      <Screen topBar={<TopBar onClose={home} />} footer={<Button title="Back to home" onPress={home} />}>
        <Pad style={{ paddingTop: 20 }}>
          <StatusHeader icon={CircleCheck} tone="pos" title="You're approved">
            {`Your ${loan.bike.name} is reserved for you. We'll contact you to arrange delivery, and you can track it from Home.`}
          </StatusHeader>
          {summary}
        </Pad>
      </Screen>
    );
  }

  if (loan.status === 'rejected') {
    return (
      <Screen topBar={<TopBar onClose={home} />} footer={<Button title="See bikes that fit" onPress={() => nav.reset('Main', { tab: 'Shop' })} />}>
        <Pad style={{ paddingTop: 12 }}>
          <StatusHeader icon={Info} tone="neu" title="We can't approve this plan yet">
            {loan.rejectionReason || `We couldn't approve the ${loan.bike.name} on this plan.`}
          </StatusHeader>
          <T v="overline" style={{ marginTop: 28, marginBottom: 10 }}>What you can do</T>
          <Group>
            <Cell icon={Bike} title="Try a lower‑priced bike" subtitle="Smaller payments on every plan" chevron onPress={() => nav.reset('Main', { tab: 'Shop' })} />
            <Cell icon={Clock} title="Choose a longer plan" subtitle="18 months lowers each payment" chevron onPress={() => nav.reset('Main', { tab: 'Shop' })} />
          </Group>
        </Pad>
      </Screen>
    );
  }

  const submitted = new Date(loan.createdAt);
  return (
    <Screen
      topBar={<TopBar onClose={home} />}
      footer={<Button variant="secondary" title="Back to home" onPress={home} />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <Pad style={{ paddingTop: 20 }}>
        <StatusHeader icon={Clock} tone="warn" title="Application received">
          {`We're reviewing your application for the ${loan.bike.name}. Most decisions take 1–2 working days. We'll send you a notification when it's done.`}
        </StatusHeader>
        <Card style={{ padding: 20, marginTop: 28 }}>
          <Timeline steps={[
            { title: 'Submitted', subtitle: `${dayMonthYear(submitted)}, ${time(submitted)}`, state: 'done' },
            { title: 'Under review', subtitle: loan.status === 'under_review' ? 'In progress' : 'Waiting to start', state: loan.status === 'under_review' ? 'now' : 'now' },
            { title: 'Decision', state: 'todo' },
          ]} />
        </Card>
        <BankCheckCard loanId={loan.id} />
        {summary}
      </Pad>
    </Screen>
  );
}
