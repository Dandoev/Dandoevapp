import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Card, IconButton, T } from './ui';
import { font, useTheme } from '../theme';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { naira } from '../lib/format';

type Status = 'paid' | 'paid_late' | 'part_paid' | 'missed' | 'due' | 'upcoming';
type Day = { date: string; status: Status; installmentNumber: number; amount: number; amountPaid: number; lateFee: number; paidOn: string | null };
type Data = {
  month: string;
  days: Day[];
  firstDay: string | null;
  lastDay: string | null;
  loan: { id: string; status: string; repaymentIntervalDays: number; restDay: number | null; started: boolean } | null;
  summary: { total: number; paid: number; paidLate: number; missed: number; partPaid: number; upcoming: number };
};

const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const LABEL: Record<Status, string> = { paid: 'Paid on time', paid_late: 'Paid late', part_paid: 'Part paid', missed: 'Missed', due: 'Due today', upcoming: 'Coming up' };
const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, '0')}`;
const nice = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/**
 * Payments on a month calendar: paid on time, paid late, part paid, missed, due today and
 * coming up. Staff see the same calendar in the admin (same data from the server).
 */
export function RepaymentCalendar({ refreshKey }: { refreshKey?: string | number | null }) {
  const c = useTheme();
  const [month, setMonth] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  const q = useAsync(() => api<{ data: Data }>(`/api/repayments/calendar${month ? `?month=${month}` : ''}`).then(r => r.data), [month ?? '', refreshKey ?? '']);
  const data = q.data;
  const byDay = useMemo(() => new Map((data?.days ?? []).map(d => [Number(d.date.slice(8, 10)), d])), [data]);

  if (!data?.loan || !data.summary.total) return null;

  const look = (s: Status) => ({
    paid: { bg: c.pos, fg: '#fff', border: 'transparent' },
    paid_late: { bg: c.warn, fg: '#fff', border: 'transparent' },
    part_paid: { bg: c.warnTint, fg: c.warn, border: c.warn },
    missed: { bg: c.crit, fg: '#fff', border: 'transparent' },
    due: { bg: 'transparent', fg: c.brandOnSurface, border: c.brandOnSurface },
    upcoming: { bg: 'transparent', fg: c.ink, border: c.line },
  }[s]);

  const [y, m] = data.month.split('-').map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7; // Monday first
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const canPrev = !!data.firstDay && data.month > data.firstDay.slice(0, 7);
  const canNext = !!data.lastDay && data.month < data.lastDay.slice(0, 7);
  const shift = (n: number) => { const d = new Date(y, m - 1 + n, 1); setPicked(null); setMonth(monthKey(d.getFullYear(), d.getMonth() + 1)); };
  const rest = data.loan.restDay;
  const s = data.summary;
  const pickedDay = picked ? data.days.find(d => d.date === picked) : null;

  return (
    <Card style={{ padding: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
        <T v="headline" style={{ flex: 1 }}>{new Date(y, m - 1, 1).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</T>
        {q.loading ? <ActivityIndicator size="small" color={c.ink3} style={{ marginRight: 8 }} /> : null}
        <View style={{ opacity: canPrev ? 1 : 0.3 }}><IconButton icon={ChevronLeft} label="Previous month" onPress={canPrev ? () => shift(-1) : undefined} size={20} /></View>
        <View style={{ opacity: canNext ? 1 : 0.3 }}><IconButton icon={ChevronRight} label="Next month" onPress={canNext ? () => shift(1) : undefined} size={20} /></View>
      </View>
      <T v="caption" style={{ marginBottom: 10 }}>
        {s.paid + s.paidLate} of {s.total} paid{s.paidLate ? ` (${s.paidLate} late)` : ''}{s.missed ? ` · ${s.missed} missed` : ''}
      </T>

      <View style={{ flexDirection: 'row' }}>
        {WEEK.map((w, i) => <Text key={i} style={{ flex: 1, textAlign: 'center', fontFamily: font.medium, fontSize: 11, color: c.ink3, marginBottom: 6 }}>{w}</Text>)}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((d, i) => {
          const item = d ? byDay.get(d) : undefined;
          const l = item ? look(item.status) : null;
          const ymd = d ? `${data.month}-${String(d).padStart(2, '0')}` : '';
          const isRest = d !== null && rest !== null && new Date(y, m - 1, d).getDay() === rest;
          return (
            <View key={i} style={{ width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 3 }}>
              {d ? (
                <Pressable disabled={!item} onPress={() => setPicked(picked === ymd ? null : ymd)}
                  accessibilityLabel={`${d}${item ? ` ${LABEL[item.status]}` : isRest ? ' no payment' : ''}`}
                  style={{
                    width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center',
                    backgroundColor: l?.bg ?? 'transparent', borderWidth: l && l.border !== 'transparent' ? 1.5 : picked === ymd ? 2 : 0,
                    borderColor: picked === ymd ? c.ink : l?.border ?? 'transparent',
                  }}>
                  <Text style={{ fontFamily: item ? font.semibold : font.regular, fontSize: 13, color: l?.fg ?? (isRest ? c.line2 : c.ink3), fontVariant: ['tabular-nums'] }}>{d}</Text>
                </Pressable>
              ) : <View style={{ height: 34 }} />}
            </View>
          );
        })}
      </View>

      {pickedDay ? (
        <View style={{ marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: c.tint }}>
          <Text style={{ fontFamily: font.semibold, fontSize: 14, color: c.ink }}>Payment {pickedDay.installmentNumber} · {nice(pickedDay.date)}</Text>
          <T v="caption" tabular style={{ marginTop: 2 }}>
            {LABEL[pickedDay.status]} · {naira(pickedDay.amount)}{pickedDay.paidOn ? ` · paid ${nice(pickedDay.paidOn)}` : ''}{pickedDay.lateFee > 0 ? ` · late fee ${naira(pickedDay.lateFee)}` : ''}
          </T>
        </View>
      ) : null}

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: 12, justifyContent: 'center' }}>
        <Legend color={c.pos} label="Paid" />
        <Legend color={c.warn} label="Paid late" />
        <Legend color={c.crit} label="Missed" />
        <Legend color={c.line} label="Coming up" outline />
      </View>
    </Card>
  );
}

function Legend({ color, label, outline }: { color: string; label: string; outline?: boolean }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: outline ? 'transparent' : color, borderWidth: outline ? 1.5 : 0, borderColor: color }} />
      <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>{label}</Text>
    </View>
  );
}
