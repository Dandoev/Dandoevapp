'use client';
// Admin → Operations → Swaps & payments: every swap, today's takings by price band, problems.
import { useState } from 'react';
import { Chip, Empty, ErrorLine, Filters, naira, Panel, SWAP_STATUS, td, th, useOps, when } from './shared';

type Swap = {
  id: string; number: string; status: string; rider: string; stationName: string; returnDoor: number; collectDoor: number | null;
  returnedSerial: string | null; returnedSoc: number | null; issuedSerial: string | null; issuedSoc: number | null;
  price: number | null; paymentStatus: string; failureReason: string | null; startedAt: string; completedAt: string | null;
};
type Data = { bands: { minPercent: number; maxPercent: number; price: number | null; count: number; collected: number }[]; swaps: Swap[] };

const FILTERS = [{ id: 'all', label: 'All' }, { id: 'complete', label: 'Complete' }, { id: 'problems', label: 'Problems' }, { id: 'failed', label: 'Failed' }] as const;
type F = (typeof FILTERS)[number]['id'];
const PAY: Record<string, { label: string; tone: 'ok' | 'bad' | 'muted' | 'warn' }> = {
  paid: { label: 'Paid', tone: 'ok' }, failed: { label: 'Payment failed', tone: 'bad' }, not_charged: { label: 'Not charged', tone: 'muted' }, pending: { label: 'Pending', tone: 'warn' },
};

export default function OpsSwaps() {
  const [f, setF] = useState<F>('all');
  const { data, error } = useOps<Data>(`swaps?status=${f}`, 15_000);
  const total = data?.bands.reduce((a, b) => a + b.collected, 0) ?? 0;
  const count = data?.bands.reduce((a, b) => a + b.count, 0) ?? 0;

  return (
    <div className="animate-fade-in">
      <ErrorLine text={error} />
      <Panel title="Today by returned charge" sub={`${count} swap${count === 1 ? '' : 's'} · ${naira(total)} collected. Prices are set in Operations settings.`}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
          {data?.bands.map((b) => (
            <div key={b.minPercent} style={{ padding: '10px 12px', border: '1px solid var(--gray-200)', borderRadius: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{b.minPercent}–{b.maxPercent}% returned</div>
              <div style={{ fontWeight: 650, fontSize: 16, marginTop: 2 }}>{b.price == null ? <span style={{ color: 'var(--warning)' }}>Price not set</span> : naira(b.price)}</div>
              <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2, fontVariantNumeric: 'tabular-nums' }}>{b.count} swaps · {naira(b.collected)}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel pad={false} title="Swaps" right={<div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}><Filters value={f} onChange={setF} options={FILTERS.map((x) => ({ ...x }))} /><a className="btn btn-sm btn-outline" href={`/api/admin/ops/export/swaps?status=${f}`}>Export CSV</a></div>}>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Receipt</th><th style={th}>Rider</th><th style={th}>Station</th><th style={th}>Returned</th><th style={th}>Issued</th><th style={th}>Status</th><th style={th}>Payment</th><th style={th}>Started</th></tr></thead>
            <tbody>
              {data?.swaps.map((s) => (
                <tr key={s.id}>
                  <td style={{ ...td, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12 }}>{s.number}</td>
                  <td style={td}>{s.rider}</td>
                  <td style={{ ...td, fontSize: 13 }}>{s.stationName}<div style={{ fontSize: 12, color: 'var(--gray-500)' }}>door {s.returnDoor}{s.collectDoor ? ` → ${s.collectDoor}` : ''}</div></td>
                  <td style={{ ...td, fontSize: 13 }}>{s.returnedSoc != null ? `${s.returnedSoc}%` : '—'}<div style={{ fontSize: 11, color: 'var(--gray-500)' }}>{s.returnedSerial}</div></td>
                  <td style={{ ...td, fontSize: 13 }}>{s.issuedSoc != null ? `${s.issuedSoc}%` : '—'}<div style={{ fontSize: 11, color: 'var(--gray-500)' }}>{s.issuedSerial}</div></td>
                  <td style={td}><Chip tone={SWAP_STATUS[s.status]?.tone}>{SWAP_STATUS[s.status]?.label ?? s.status}</Chip>{s.failureReason && <div style={{ fontSize: 11, color: 'var(--gray-500)', maxWidth: 220, marginTop: 3 }}>{s.failureReason}</div>}</td>
                  <td style={td}><Chip tone={PAY[s.paymentStatus]?.tone}>{PAY[s.paymentStatus]?.label ?? s.paymentStatus}</Chip><div style={{ fontSize: 12, marginTop: 3, fontVariantNumeric: 'tabular-nums' }}>{s.price ? naira(s.price) : ''}</div></td>
                  <td style={{ ...td, fontSize: 13, color: 'var(--gray-500)', whiteSpace: 'nowrap' }}>{when(s.startedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && data.swaps.length === 0 && <Empty title="No swaps" body={f === 'problems' ? 'No failed payments or unfinished swaps.' : 'Swaps riders start in the rider app show here.'} />}
          {!data && !error && <Empty title="Loading…" />}
        </div>
      </Panel>
    </div>
  );
}
