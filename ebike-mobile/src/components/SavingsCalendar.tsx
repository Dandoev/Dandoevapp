import React, { useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Card, IconButton, T } from './ui';
import { font, useTheme } from '../theme';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import type { SavingsDay } from '../lib/types';

type MonthData = { month: string; days: SavingsDay[]; firstDay: string | null; lastDay: string | null };
const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

/**
 * 3.10 Savings calendar — each collected day is shown; missed days are shown, never hidden.
 * `goalId`: a savings plan they started themselves; without it, the savings in their bike plan.
 * `stamp`: changes when the screen refreshes, so the days load again too.
 */
export function SavingsCalendar({ goalId, stamp }: { goalId?: string; stamp?: unknown }) {
  const c = useTheme();
  const [month, setMonth] = useState(() => { const n = new Date(); return new Date(n.getFullYear(), n.getMonth(), 1); });
  const q = useAsync(() => api<{ data: MonthData }>(`/api/wallet/savings/days?month=${key(month)}${goalId ? `&goal=${goalId}` : ''}`).then(r => r.data), [key(month), goalId, stamp]);

  const byDay = useMemo(() => new Map((q.data?.days ?? []).filter(d => d.date.startsWith(key(month))).map(d => [Number(d.date.slice(8, 10)), d.status])), [q.data, month]);
  const first = q.data?.firstDay?.slice(0, 7) ?? null;
  const last = q.data?.lastDay?.slice(0, 7) ?? null;
  const canPrev = !!first && key(month) > first;
  const canNext = !!last && key(month) < last;

  const daysInMonth = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const lead = (month.getDay() + 6) % 7; // Monday first
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const today = new Date();
  const isThisMonth = key(today) === key(month);

  const shift = (n: number) => setMonth(m => new Date(m.getFullYear(), m.getMonth() + n, 1));

  return (
    <View style={{ gap: 6, marginTop: 4 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <T v="headline" style={{ flex: 1 }}>{month.toLocaleDateString('en-GB', month.getFullYear() === today.getFullYear() ? { month: 'long' } : { month: 'long', year: 'numeric' })}</T>
        {q.loading ? <ActivityIndicator size="small" color={c.ink3} style={{ marginRight: 8 }} /> : null}
        <View style={{ opacity: canPrev ? 1 : 0.3 }}><IconButton icon={ChevronLeft} label="Previous month" onPress={canPrev ? () => shift(-1) : undefined} size={20} /></View>
        <View style={{ opacity: canNext ? 1 : 0.3 }}><IconButton icon={ChevronRight} label="Next month" onPress={canNext ? () => shift(1) : undefined} size={20} /></View>
      </View>

      <Card style={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 16 }}>
        <View style={{ flexDirection: 'row' }}>
          {WEEKDAYS.map((w, i) => (
            <Text key={i} style={{ flex: 1, textAlign: 'center', fontFamily: font.semibold, fontSize: 11, color: c.ink3, marginBottom: 5 }}>{w}</Text>
          ))}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {cells.map((d, i) => {
            const st = d ? byDay.get(d) : undefined;
            const isToday = isThisMonth && d === today.getDate();
            const bg = st === 'collected' ? c.primaryButton : st === 'pending' ? c.line : 'transparent';
            const fg = st === 'collected' ? '#fff' : st === 'missed' ? c.crit : st === 'pending' ? c.ink2 : c.ink3;
            return (
              <View key={i} style={{ width: `${100 / 7}%`, alignItems: 'center', paddingVertical: 3 }}>
                {d ? (
                  <View
                    accessibilityLabel={`${d} ${st === 'collected' ? 'collected' : st === 'missed' ? 'missed' : st === 'pending' ? 'upcoming' : ''}`}
                    style={{
                      width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: bg,
                      // Today is ringed too, but never in place of a missed day's red ring.
                      borderWidth: st === 'missed' || isToday ? 1.5 : 0, borderColor: st === 'missed' ? c.crit : c.brandOnSurface,
                    }}>
                    <Text style={{ fontFamily: st ? font.medium : font.regular, fontSize: 13, color: fg, fontVariant: ['tabular-nums'] }}>{d}</Text>
                  </View>
                ) : <View style={{ height: 32 }} />}
              </View>
            );
          })}
        </View>

        <View style={{ flexDirection: 'row', gap: 16, marginTop: 12, justifyContent: 'center' }}>
          <Legend color={c.primaryButton} label="Collected" />
          <Legend color={c.crit} label="Missed" outline />
          <Legend color={c.line} label="Upcoming" />
        </View>
        {q.error && !q.data ? <T v="caption" color={c.crit} style={{ marginTop: 8, textAlign: 'center' }}>{q.error.message}</T> : null}
      </Card>
    </View>
  );
}

function Legend({ color, label, outline }: { color: string; label: string; outline?: boolean }) {
  const c = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: outline ? 'transparent' : color, borderWidth: outline ? 1.5 : 0, borderColor: color }} />
      <Text style={{ fontFamily: font.regular, fontSize: 12, color: c.ink2 }}>{label}</Text>
    </View>
  );
}
