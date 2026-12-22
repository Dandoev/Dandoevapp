'use client';
// Admin → Operations → Batteries: every pack, where it is, its health, and its custody chain.
import { useState } from 'react';
import { Plus, Search } from 'lucide-react';
import {
  ago, BATTERY_STATUS, Charge, Chip, Drawer, Empty, ErrorLine, Field, Filters, opsPost, Panel, rowHover, SubHead, td, th,
  useOps, useReasonPrompt, useToast, when,
} from './shared';

type Pack = { serial: string; status: string; soc: number | null; soh: number | null; cycles: number | null; tempCell: number | null; flags: string[] | null; lastReadingAt: string | null; custody: string };
type List = { counts: Record<string, number>; toReconcile: { serial: string; lastReadingAt: string | null }[]; batteries: Pack[] };
type Detail = {
  battery: Pack & { remainingAh: number | null; packVolts: number | null; currentA: number | null; tempBoard: number | null; tempAmbient: number | null; cellVolts: number[] | null; quarantineReason: string | null; cabinetId: string | null; door: number | null; bikeUnitId: string | null };
  events: { id: string; kind: string; fromPlace: string | null; toPlace: string | null; source: string; details: string | null; at: string }[];
  limits: { readyMinSoc: number; readyMaxTempC: number; readyMinSoh: number; quarantineTempC: number; quarantineSpreadMv: number };
};

const STATUSES = ['all', 'ready', 'charging', 'in_bike', 'quarantined', 'repair', 'in_transit', 'missing', 'retired'] as const;
type S = (typeof STATUSES)[number];

export default function OpsBatteries({ canControl }: { canControl: boolean }) {
  const [status, setStatus] = useState<S>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const toast = useToast();
  const list = useOps<List>(`batteries?status=${status}&q=${encodeURIComponent(query)}`, 30_000);
  const total = list.data ? Object.values(list.data.counts).reduce((a, b) => a + b, 0) : undefined;

  async function register() {
    const serial = window.prompt('Pack serial number (on the label)');
    if (!serial) return;
    try { await opsPost('batteries', { serial }); toast.show(`${serial.toUpperCase()} registered.`); void list.reload(); }
    catch (e) { toast.show((e as Error).message, false); }
  }

  return (
    <div className="animate-fade-in">
      <ErrorLine text={list.error} />
      {list.data && list.data.toReconcile.length > 0 && (
        <div className="alert alert-warning" style={{ marginBottom: 16 }}>
          <b>{list.data.toReconcile.length} pack{list.data.toReconcile.length > 1 ? 's' : ''} missing:</b>{' '}
          {list.data.toReconcile.map((m) => m.serial).join(', ')}. Find them and release, or retire.
        </div>
      )}
      <Panel pad={false}
        title={<form onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }} style={{ position: 'relative' }}>
          <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--gray-400)' }} />
          <input className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Pack serial" style={{ paddingLeft: 32, width: 240, height: 36 }} />
        </form>}
        right={<div style={{ display: 'flex', gap: 8 }}><a className="btn btn-sm btn-outline" href={`/api/admin/ops/export/batteries?status=${status}`}>Export CSV</a>{canControl && <button className="btn btn-sm btn-primary" onClick={register}><Plus size={15} /> Register pack</button>}</div>}>
        <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--gray-100)' }}>
          <Filters value={status} onChange={setStatus} options={STATUSES.map((s) => ({ id: s, label: s === 'all' ? 'All' : BATTERY_STATUS[s].label, count: s === 'all' ? total : list.data?.counts[s] ?? 0 }))} />
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Serial</th><th style={th}>Status</th><th style={th}>Where</th><th style={th}>Charge</th><th style={th}>Health</th><th style={th}>Cell temp</th><th style={th}>Cycles</th><th style={th}>Last reading</th></tr></thead>
            <tbody>
              {list.data?.batteries.map((p) => (
                <tr key={p.serial} style={rowHover} className="ops-row" onClick={() => setOpen(p.serial)}>
                  <td style={{ ...td, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13, fontWeight: 600 }}>{p.serial}</td>
                  <td style={td}><Chip tone={BATTERY_STATUS[p.status]?.tone}>{BATTERY_STATUS[p.status]?.label ?? p.status}</Chip>{(p.flags?.length ?? 0) > 0 && <span style={{ marginLeft: 6 }}><Chip tone="bad">{p.flags!.length} flag{p.flags!.length > 1 ? 's' : ''}</Chip></span>}</td>
                  <td style={{ ...td, fontSize: 13 }}>{p.custody}</td>
                  <td style={td}><Charge value={p.soc} /></td>
                  <td style={td}>{p.soh != null ? `${p.soh}%` : '—'}</td>
                  <td style={td}>{p.tempCell != null ? `${p.tempCell}°C` : '—'}</td>
                  <td style={td}>{p.cycles ?? '—'}</td>
                  <td style={{ ...td, fontSize: 13, color: 'var(--gray-500)' }}>{ago(p.lastReadingAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && list.data.batteries.length === 0 && <Empty title="No packs here" body="Packs appear when a cabinet reports them, or when you register one." />}
          {!list.data && !list.error && <Empty title="Loading packs…" />}
        </div>
      </Panel>
      <style>{`.ops-row:hover td{background:var(--gray-50,#F9FAFB)}`}</style>
      {open && <PackDrawer serial={open} canControl={canControl} onClose={() => { setOpen(null); void list.reload(true); }} />}
      {toast.node}
    </div>
  );
}

function PackDrawer({ serial, canControl, onClose }: { serial: string; canControl: boolean; onClose: () => void }) {
  const { data, error, reload } = useOps<Detail>(`batteries/${encodeURIComponent(serial)}`);
  const reason = useReasonPrompt();
  const toast = useToast();
  const p = data?.battery;
  const cells = p?.cellVolts ?? [];
  const spreadMv = cells.length ? Math.round((Math.max(...cells) - Math.min(...cells)) * 1000) : null;

  async function act(action: string, title: string, danger = false) {
    const r = await reason.ask(title, { confirm: title.replace('?', ''), danger });
    if (!r) return;
    try { await opsPost(`batteries/${encodeURIComponent(serial)}`, { action, reason: r }); toast.show('Saved.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
  }

  return (
    <Drawer open onClose={onClose} title={<span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{serial}</span>}
      sub={p ? <Chip tone={BATTERY_STATUS[p.status]?.tone}>{BATTERY_STATUS[p.status]?.label ?? p.status}</Chip> : undefined}>
      <ErrorLine text={error} />
      {!p || !data ? <Empty title="Loading…" /> : (
        <>
          {p.quarantineReason && p.status === 'quarantined' && <div className="alert alert-danger" style={{ marginBottom: 12 }}>Quarantined: {p.quarantineReason}. It won&apos;t be given to a rider until released.</div>}
          {canControl && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 6 }}>
              {p.status !== 'quarantined' && <button className="btn btn-sm btn-danger" onClick={() => act('quarantine', 'Quarantine this pack?', true)}>Quarantine</button>}
              {['quarantined', 'repair', 'missing'].includes(p.status) && <button className="btn btn-sm btn-primary" onClick={() => act('release', 'Release this pack?')}>Release</button>}
              {p.status !== 'repair' && <button className="btn btn-sm btn-outline" onClick={() => act('repair', 'Send to repair?')}>Send to repair</button>}
              {p.status !== 'missing' && <button className="btn btn-sm btn-outline" onClick={() => act('missing', 'Mark as missing?')}>Mark missing</button>}
              {p.status !== 'retired' && <button className="btn btn-sm btn-ghost" onClick={() => act('retire', 'Retire this pack?', true)}>Retire</button>}
            </div>
          )}

          <SubHead>Health</SubHead>
          <Field label="Charge">{p.soc != null ? <span style={{ color: p.soc >= data.limits.readyMinSoc ? 'var(--success)' : undefined }}>{p.soc}%{p.soc >= data.limits.readyMinSoc ? ' · ready to issue' : ''}</span> : null}</Field>
          <Field label="State of health">{p.soh != null ? `${p.soh}%${p.soh < data.limits.readyMinSoh ? ' · below the limit' : ''}` : null}</Field>
          <Field label="Remaining">{p.remainingAh != null ? `${p.remainingAh} Ah` : null}</Field>
          <Field label="Pack voltage">{p.packVolts != null ? `${p.packVolts} V` : null}</Field>
          <Field label="Current">{p.currentA != null ? `${p.currentA} A` : null}</Field>
          <Field label="Temperatures">{[p.tempCell != null && `cell ${p.tempCell}°C`, p.tempBoard != null && `board ${p.tempBoard}°C`, p.tempAmbient != null && `ambient ${p.tempAmbient}°C`].filter(Boolean).join(' · ') || null}</Field>
          <Field label="Cycles">{p.cycles}</Field>
          <Field label="Last reading">{when(p.lastReadingAt)}</Field>

          {cells.length > 0 && (
            <>
              <SubHead right={spreadMv != null && <Chip tone={spreadMv > data.limits.quarantineSpreadMv ? 'bad' : 'muted'}>Spread {spreadMv} mV</Chip>}>Cells</SubHead>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(62px, 1fr))', gap: 6 }}>
                {cells.map((v, i) => {
                  const lo = v === Math.min(...cells), hi = v === Math.max(...cells);
                  return (
                    <div key={i} style={{ padding: '6px 8px', borderRadius: 8, border: '1px solid var(--gray-200)', background: lo || hi ? 'var(--gray-50)' : undefined }}>
                      <div style={{ fontSize: 11, color: 'var(--gray-500)' }}>#{i + 1}{lo ? ' · low' : hi ? ' · high' : ''}</div>
                      <div style={{ fontSize: 13, fontWeight: 600, fontVariantNumeric: 'tabular-nums' }}>{v.toFixed(3)}</div>
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {(p.flags?.length ?? 0) > 0 && (
            <>
              <SubHead>Protection flags</SubHead>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>{p.flags!.map((f) => <Chip key={f} tone="bad">{f.replace(/_/g, ' ')}</Chip>)}</div>
            </>
          )}

          <SubHead>Custody</SubHead>
          {data.events.length === 0 ? <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>No movements recorded.</p> : (
            <ol style={{ listStyle: 'none', margin: 0, padding: 0, borderLeft: '2px solid var(--gray-200)', marginLeft: 4 }}>
              {data.events.map((e) => (
                <li key={e.id} style={{ position: 'relative', padding: '0 0 14px 16px' }}>
                  <span style={{ position: 'absolute', left: -6, top: 4, width: 10, height: 10, borderRadius: 999, background: '#fff', border: '2px solid var(--gray-400)' }} />
                  <div style={{ fontSize: 14, fontWeight: 550, textTransform: 'capitalize' }}>{e.kind}{e.fromPlace || e.toPlace ? <span style={{ fontWeight: 400, textTransform: 'none', color: 'var(--gray-600)' }}> · {e.fromPlace ?? '?'} → {e.toPlace ?? '?'}</span> : null}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{when(e.at)} · {e.source}{e.details ? ` · ${e.details}` : ''}</div>
                </li>
              ))}
            </ol>
          )}
        </>
      )}
      {reason.node}
      {toast.node}
    </Drawer>
  );
}
