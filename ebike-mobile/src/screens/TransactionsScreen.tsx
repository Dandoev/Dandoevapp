import React, { useMemo, useState } from 'react';
import { ActionSheetIOS, Alert, Platform, RefreshControl, Text, View } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, Download, Lock, Percent, Receipt, RotateCcw, ShoppingBag, WifiOff } from 'lucide-react-native';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { Banner, Button, Card, Cell, ErrorState, Group, Pad, Screen, Segmented, Skeleton, T, TopBar, Tone } from '../components/ui';
import { font, useTheme } from '../theme';
import { useNav } from '../navigation';
import { api } from '../lib/api';
import { useAsync } from '../lib/useAsync';
import { dayMonthYear, naira, shortDate, time } from '../lib/format';
import type { Me, Transaction, TransactionKind } from '../lib/types';

type Filter = 'all' | 'in' | 'out';
type Totals = { in: number; out: number };

const ICON: Record<TransactionKind, { icon: typeof Receipt; tone: Tone }> = {
  repayment: { icon: Receipt, tone: 'info' },
  savings: { icon: Lock, tone: 'neu' },
  topup: { icon: ArrowDownLeft, tone: 'pos' },
  late_fee: { icon: Percent, tone: 'crit' },
  withdrawal: { icon: ArrowUpRight, tone: 'neu' },
  order: { icon: ShoppingBag, tone: 'info' },
  refund: { icon: RotateCcw, tone: 'pos' },
  other: { icon: Receipt, tone: 'neu' },
};

const load = (from?: string, to?: string) =>
  api<{ data: { items: Transaction[]; totals: Totals } }>(`/api/user/transactions${from ? `?from=${from}&to=${to}` : ''}`).then(r => r.data);

/** 3.30 Transactions — money in is green with a plus sign; money out is in ink. Monthly statement as PDF. */
export default function TransactionsScreen() {
  const c = useTheme();
  const nav = useNav();
  const q = useAsync(() => load());
  const [filter, setFilter] = useState<Filter>('all');
  const [exporting, setExporting] = useState(false);

  const groups = useMemo(() => {
    const items = (q.data?.items ?? []).filter(i => filter === 'all' || (filter === 'in' ? i.amount > 0 : i.amount < 0));
    const out: { label: string; items: Transaction[] }[] = [];
    const today = new Date().toDateString();
    for (const i of items) {
      const d = new Date(i.date);
      const label = d.toDateString() === today ? `Today · ${shortDate(d)}` : shortDate(d);
      const last = out[out.length - 1];
      if (last?.label === label) last.items.push(i);
      else out.push({ label, items: [i] });
    }
    return out;
  }, [q.data, filter]);

  const months = useMemo(() => {
    const now = new Date();
    return Array.from({ length: 6 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - i, 1));
  }, []);

  const pickMonth = () => {
    const labels = months.map(m => m.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }));
    if (Platform.OS === 'ios') {
      ActionSheetIOS.showActionSheetWithOptions(
        { title: 'Download a statement', options: [...labels, 'Cancel'], cancelButtonIndex: labels.length },
        i => { if (i < labels.length) exportStatement(months[i]); },
      );
    } else {
      Alert.alert('Download a statement', 'Choose a month', [
        ...labels.slice(0, 3).map((l, i) => ({ text: l, onPress: () => exportStatement(months[i]) })),
        { text: 'Cancel', style: 'cancel' as const },
      ]);
    }
  };

  const exportStatement = async (month: Date) => {
    setExporting(true);
    try {
      const pad = (n: number) => String(n).padStart(2, '0');
      const last = new Date(month.getFullYear(), month.getMonth() + 1, 0);
      const from = `${month.getFullYear()}-${pad(month.getMonth() + 1)}-01`;
      const to = `${last.getFullYear()}-${pad(last.getMonth() + 1)}-${pad(last.getDate())}`;
      const [data, me] = await Promise.all([load(from, to), api<{ user: Me }>('/api/auth/me').then(r => r.user)]);
      const html = statementHtml(month, data.items.filter(i => i.status === 'success'), data.totals, me);
      const { uri } = await Print.printToFileAsync({ html, width: 595, height: 842 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: 'DandoEV statement' });
      } else {
        Alert.alert('Statement saved', uri);
      }
    } catch (e: any) {
      Alert.alert("Couldn't create the statement", e.message);
    } finally {
      setExporting(false);
    }
  };

  return (
    <Screen
      topBar={<TopBar title="Transactions" onBack={nav.back} right={
        <Button small variant="secondary" icon={Download} title="Get" onPress={pickMonth} loading={exporting} style={{ height: 34, paddingHorizontal: 12 }} />
      } />}
      refresh={<RefreshControl refreshing={q.refreshing} onRefresh={q.refresh} />}
    >
      <Pad style={{ marginTop: 6 }}>
        {q.error && q.data ? <Banner tone="neu" icon={WifiOff} title={q.error.offline ? "You're offline" : "Couldn't refresh"}>{q.updatedAt ? `Showing data from ${time(q.updatedAt)}.` : q.error.message}</Banner> : null}

        {q.data ? (
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
            <Card style={{ flex: 1, padding: 14, borderRadius: 16 }}>
              <T v="caption" style={{ fontSize: 12 }}>Money in</T>
              <T v="headline" tabular color={c.pos} style={{ marginTop: 2 }}>{`+${naira(q.data.totals.in)}`}</T>
            </Card>
            <Card style={{ flex: 1, padding: 14, borderRadius: 16 }}>
              <T v="caption" style={{ fontSize: 12 }}>Money out</T>
              <T v="headline" tabular style={{ marginTop: 2 }}>{`−${naira(q.data.totals.out)}`}</T>
            </Card>
          </View>
        ) : null}

        <Segmented options={[{ label: 'All', value: 'all' }, { label: 'Money in', value: 'in' }, { label: 'Money out', value: 'out' }]} value={filter} onChange={setFilter} />

        {q.loading && !q.data ? (
          <View style={{ marginTop: 20, gap: 10 }}>{[0, 1, 2, 3].map(i => <Skeleton key={i} w="100%" h={60} r={14} />)}</View>
        ) : !q.data ? (
          <ErrorState title="Couldn't load transactions" message={q.error?.message ?? ''} onRetry={q.refresh} />
        ) : groups.length === 0 ? (
          <View style={{ alignItems: 'center', paddingVertical: 48 }}>
            <T v="headline">No transactions yet</T>
            <T v="body" style={{ marginTop: 6, textAlign: 'center' }}>Payments, top‑ups and daily savings will show here.</T>
          </View>
        ) : groups.map(g => (
          <View key={g.label}>
            <T v="overline" style={{ marginTop: 22, marginBottom: 8, marginLeft: 4 }}>{g.label}</T>
            <Group>
              {g.items.map(i => {
                const ic = ICON[i.kind] ?? ICON.other;
                const sub = [i.subtitle, i.status === 'pending' ? 'Processing' : i.status === 'failed' ? 'Failed' : null].filter(Boolean).join(' · ');
                return (
                  <Cell key={i.id} icon={ic.icon} tone={ic.tone} title={i.title} subtitle={sub || time(i.date)}
                    right={<Amount value={i.amount} muted={i.status !== 'success'} />} />
                );
              })}
            </Group>
          </View>
        ))}
      </Pad>
    </Screen>
  );
}

function Amount({ value, muted }: { value: number; muted?: boolean }) {
  const c = useTheme();
  const inflow = value > 0;
  return (
    <Text style={{
      fontFamily: font.semibold, fontSize: 15, fontVariant: ['tabular-nums'],
      color: muted ? c.ink3 : inflow ? c.pos : c.ink,
      textDecorationLine: muted ? 'line-through' : 'none',
    }}>
      {`${inflow ? '+' : '−'}${naira(Math.abs(value))}`}
    </Text>
  );
}

const esc = (s: string) => s.replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));

/** A one-page A4 statement in the app's type and colours. */
function statementHtml(month: Date, items: Transaction[], totals: Totals, me: Me): string {
  const title = month.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  const rows = items.map(i => `
    <tr>
      <td>${esc(dayMonthYear(i.date))}</td>
      <td><b>${esc(i.title)}</b>${i.subtitle ? `<br><span class="sub">${esc(i.subtitle)}</span>` : ''}</td>
      <td class="amt ${i.amount > 0 ? 'in' : ''}">${i.amount > 0 ? '+' : '−'}${esc(naira(Math.abs(i.amount)))}</td>
    </tr>`).join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page { margin: 36px 40px; }
    body { font-family: -apple-system, 'Helvetica Neue', Roboto, Arial, sans-serif; color: #15162B; font-size: 11px; }
    .brand { font-weight: 600; letter-spacing: 2.4px; font-size: 12px; color: #2E3192; }
    h1 { font-size: 22px; font-weight: 600; margin: 18px 0 2px; letter-spacing: -0.3px; }
    .muted { color: #6B6C7E; }
    .boxes { display: flex; gap: 12px; margin: 20px 0 18px; }
    .box { flex: 1; border: 1px solid #E6E4DF; border-radius: 10px; padding: 10px 12px; }
    .box b { display: block; font-size: 15px; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; }
    th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: 0.8px; color: #8A8B9A; padding: 0 0 8px; border-bottom: 1px solid #E6E4DF; }
    td { padding: 9px 0; border-bottom: 1px solid #F0EEEA; vertical-align: top; }
    .sub { color: #6B6C7E; }
    .amt { text-align: right; font-weight: 600; white-space: nowrap; }
    .in { color: #1E7A4C; }
    .foot { margin-top: 22px; color: #8A8B9A; font-size: 9px; }
  </style></head><body>
    <div class="brand">DANDOEV</div>
    <h1>Statement · ${esc(title)}</h1>
    <div class="muted">${esc(`${me.firstName} ${me.lastName}`)} · ${esc(me.email ?? me.phone ?? "")}</div>
    <div class="boxes">
      <div class="box"><span class="muted">Money in</span><b class="in">+${esc(naira(totals.in))}</b></div>
      <div class="box"><span class="muted">Money out</span><b>−${esc(naira(totals.out))}</b></div>
      <div class="box"><span class="muted">Transactions</span><b>${items.length}</b></div>
    </div>
    ${items.length ? `<table><thead><tr><th style="width:22%">Date</th><th>Description</th><th style="text-align:right">Amount</th></tr></thead><tbody>${rows}</tbody></table>`
      : '<p class="muted">No completed transactions this month.</p>'}
    <div class="foot">Generated ${esc(dayMonthYear(new Date()))} from the DandoEV app. Amounts in Nigerian naira.</div>
  </body></html>`;
}
