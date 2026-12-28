'use client';
// Admin → Operations → Service → Fault reports: what riders say is wrong with their bike,
// with their photos and videos. Every step is told to the rider.
import { useState } from 'react';
import { Chip, Drawer, Empty, ErrorLine, Field, Filters, opsPost, Panel, rowHover, SubHead, td, th, useOps, useToast, when } from './shared';

type Fault = {
  id: string; title: string; area: string; note: string | null; canRide: boolean; status: string; reply: string | null; files: number; at: string;
  chassis: string; model: string; rider: string | null; phone: string | null;
};
type List = { counts: Record<string, number>; faults: Fault[] };

const STATUS: Record<string, { label: string; tone: 'warn' | 'info' | 'ok' | 'muted' }> = {
  sent: { label: 'New', tone: 'warn' }, looking: { label: 'Working on it', tone: 'info' }, fixed: { label: 'Fixed', tone: 'ok' }, closed: { label: 'Closed', tone: 'muted' },
};
const AREA: Record<string, string> = { mechanical: 'Mechanical', electrical: 'Electrical', unsure: 'Rider isn’t sure' };
const FILTERS = [{ id: 'open', label: 'Open' }, { id: 'fixed', label: 'Fixed' }, { id: 'closed', label: 'Closed' }] as const;
type F = (typeof FILTERS)[number]['id'];

export default function OpsFaults({ canControl }: { canControl: boolean }) {
  const [filter, setFilter] = useState<F>('open');
  const [open, setOpen] = useState<Fault | null>(null);
  const list = useOps<List>(`faults?status=${filter}`, 30_000);
  const toast = useToast();
  const c = list.data?.counts;
  const count = (id: F) => (c ? (id === 'open' ? (c.sent ?? 0) + (c.looking ?? 0) : c[id] ?? 0) : undefined);

  return (
    <>
      <ErrorLine text={list.error} />
      <Panel pad={false} title={<Filters value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ ...f, count: count(f.id) }))} />}>
        <div className="table-container" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Bike</th><th style={th}>Rider</th><th style={th}>Fault</th><th style={th}>Can it be ridden?</th><th style={th}>Photos and videos</th><th style={th}>Status</th><th style={th}>Sent</th></tr></thead>
            <tbody>
              {list.data?.faults.map((f) => (
                <tr key={f.id} style={rowHover} onClick={() => setOpen(f)}>
                  <td style={td}><div style={{ fontWeight: 600 }}>{f.chassis}</div><div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{f.model}</div></td>
                  <td style={td}>{f.rider ?? '—'}</td>
                  <td style={td}>{f.title}</td>
                  <td style={td}>{f.canRide ? 'Yes' : <Chip tone="bad">No</Chip>}</td>
                  <td style={td}>{f.files || '—'}</td>
                  <td style={td}><Chip tone={STATUS[f.status]?.tone}>{STATUS[f.status]?.label ?? f.status}</Chip></td>
                  <td style={td}>{when(f.at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && !list.data.faults.length && <Empty title="Nothing here" body="Faults riders report in the app show here." />}
          {!list.data && !list.error && <Empty title="Loading…" />}
        </div>
      </Panel>
      {open && <FaultDrawer f={open} canControl={canControl} onClose={() => setOpen(null)} onDone={(t) => { setOpen(null); toast.show(t); void list.reload(true); }} />}
      {toast.node}
    </>
  );
}

function FaultDrawer({ f, canControl, onClose, onDone }: { f: Fault; canControl: boolean; onClose: () => void; onDone: (text: string) => void }) {
  const files = useOps<{ files: { video: boolean; url: string | null }[] }>(`faults/${f.id}`);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const isOpen = f.status === 'sent' || f.status === 'looking';

  async function act(action: 'looking' | 'fixed' | 'closed') {
    setBusy(true); setErr('');
    try { await opsPost(`faults/${f.id}`, { action, reply }); onDone('Saved. The rider has been told.'); } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  return (
    <Drawer open onClose={onClose} title={`${f.title} · ${f.chassis}`} sub={f.model}>
      <Field label="Status"><Chip tone={STATUS[f.status]?.tone}>{STATUS[f.status]?.label ?? f.status}</Chip></Field>
      <Field label="Kind">{AREA[f.area] ?? f.area}</Field>
      <Field label="Can it be ridden?">{f.canRide ? 'Rider says yes' : 'Rider says no'}</Field>
      <Field label="Rider">{f.rider}{f.phone ? ` · ${f.phone}` : ''}</Field>
      <Field label="Sent">{when(f.at)}</Field>
      {f.note && <Field label="What the rider says">{f.note}</Field>}
      {f.reply && <Field label="Last message to the rider">{f.reply}</Field>}

      <SubHead>Photos and videos</SubHead>
      <ErrorLine text={files.error} />
      {files.data && !files.data.files.length && <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>The rider didn’t add any.</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 10 }}>
        {files.data?.files.map((x, i) => {
          const box = { width: '100%', height: 150, objectFit: 'cover' as const, borderRadius: 10, background: 'var(--gray-100)', display: 'block' };
          if (!x.url) return <div key={i} style={{ ...box, padding: 12, fontSize: 13, color: 'var(--gray-500)' }}>This file couldn’t be opened.</div>;
          if (x.video) return <video key={i} src={x.url} controls preload="metadata" style={box} />;
          // eslint-disable-next-line @next/next/no-img-element -- a private link that expires can't go through the image optimiser
          return <a key={i} href={x.url} target="_blank" rel="noreferrer"><img src={x.url} alt={`Photo ${i + 1} from the rider`} style={box} /></a>;
        })}
      </div>

      {isOpen && canControl && (
        <>
          <SubHead>Answer the rider</SubHead>
          <ErrorLine text={err} />
          <label className="form-group" style={{ display: 'block' }}>
            <span className="form-label">Message (needed to close without fixing)</span>
            <textarea className="form-input" rows={3} maxLength={300} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="e.g. Bring it to the Yaba centre today, we have the part" />
          </label>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => act('looking')}>{f.status === 'sent' ? 'We’re on it' : 'Send update'}</button>
            <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => act('fixed')}>Mark fixed</button>
            <button className="btn btn-sm btn-ghost" disabled={busy || !reply.trim()} onClick={() => act('closed')}>Close without fixing</button>
          </div>
        </>
      )}
    </Drawer>
  );
}
