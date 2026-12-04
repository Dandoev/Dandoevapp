import React, { useState } from 'react';
import { View } from 'react-native';
import { Card, Group, Pad, Screen, Segmented, T, TopBar } from '../components/ui';
import { useNav, useParams } from '../navigation';
import { monthYear, naira } from '../lib/format';
import { ScheduleRow } from './PaymentsScreen';
import type { Repayment } from '../lib/types';

type Filter = 'upcoming' | 'paid' | 'all';

/** 3.29 Full schedule — grouped by month, filterable by status. */
export default function ScheduleScreen() {
  const nav = useNav();
  const { loan } = useParams<'Schedule'>();
  const [filter, setFilter] = useState<Filter>('upcoming');

  const all = [...loan.repayments].sort((a, b) => +new Date(a.dueDate) - +new Date(b.dueDate));
  const unpaid = all.filter(r => r.status !== 'paid');
  const remaining = unpaid.reduce((s, r) => s + Number(r.amount) - Number(r.amountPaid || 0), 0);
  const shown = filter === 'all' ? all : filter === 'paid' ? [...all.filter(r => r.status === 'paid')].reverse() : unpaid;

  const groups: { month: string; items: Repayment[] }[] = [];
  shown.forEach(r => {
    const m = monthYear(r.dueDate);
    const last = groups[groups.length - 1];
    if (last?.month === m) last.items.push(r); else groups.push({ month: m, items: [r] });
  });

  return (
    <Screen topBar={<TopBar title="Schedule" onBack={nav.back} />}>
      <Pad>
        <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
          <Card style={{ flex: 1, padding: 14, borderRadius: 16 }}><T v="caption" style={{ fontSize: 12 }}>Remaining</T><T v="headline" tabular style={{ fontSize: 19, marginTop: 3 }}>{naira(remaining)}</T></Card>
          <Card style={{ flex: 1, padding: 14, borderRadius: 16 }}><T v="caption" style={{ fontSize: 12 }}>Payments left</T><T v="headline" tabular style={{ fontSize: 19, marginTop: 3 }}>{`${unpaid.length} of ${all.length}`}</T></Card>
        </View>
        <View style={{ marginTop: 16 }}>
          <Segmented<Filter> value={filter} onChange={setFilter} options={[{ label: 'Upcoming', value: 'upcoming' }, { label: 'Paid', value: 'paid' }, { label: 'All', value: 'all' }]} />
        </View>
        {groups.length === 0 ? (
          <T v="caption" style={{ textAlign: 'center', marginTop: 32 }}>{filter === 'paid' ? 'No payments made yet.' : 'Nothing left to pay.'}</T>
        ) : groups.map(g => (
          <View key={g.month}>
            <T v="overline" style={{ marginTop: 22, marginBottom: 8, marginLeft: 4 }}>{g.month}</T>
            <Group>{g.items.map(r => <ScheduleRow key={r.id} r={r} showNumber />)}</Group>
          </View>
        ))}
      </Pad>
    </Screen>
  );
}
