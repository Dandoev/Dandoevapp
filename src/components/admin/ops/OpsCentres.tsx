'use client';
// Admin → Operations → Service → Service centres: the authorised repair centres riders see
// in the app, nearest first.
import { useState } from 'react';
import type { FormEvent } from 'react';
import { Plus } from 'lucide-react';
import { Chip, Drawer, Empty, ErrorLine, opsPost, Panel, rowHover, td, th, useOps, useToast } from './shared';

type Centre = { id: string; name: string; address: string; phone: string | null; lat: number; lng: number; openFrom: string; openTo: string; openDays: number[]; active: boolean };
const DAYS = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']] as const;

export default function OpsCentres({ canControl }: { canControl: boolean }) {
  const list = useOps<Centre[]>('centres');
  const [edit, setEdit] = useState<Centre | 'new' | null>(null);
  const toast = useToast();
  return (
    <>
      <ErrorLine text={list.error} />
      <Panel pad={false} title="Authorised service centres" sub="Riders see these in the app, nearest first, with directions and a call button."
        right={canControl && <button className="btn btn-sm btn-primary" onClick={() => setEdit('new')}><Plus size={15} /> Add centre</button>}>
        <div className="table-container" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Centre</th><th style={th}>Phone</th><th style={th}>Opens</th><th style={th}>In the app</th></tr></thead>
            <tbody>
              {list.data?.map((c) => (
                <tr key={c.id} style={canControl ? rowHover : undefined} onClick={canControl ? () => setEdit(c) : undefined}>
                  <td style={td}><div style={{ fontWeight: 600 }}>{c.name}</div><div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{c.address}</div></td>
                  <td style={td}>{c.phone ?? '—'}</td>
                  <td style={td}>{c.openDays.length === 7 ? 'Every day' : DAYS.filter(([d]) => c.openDays.includes(d)).map(([, n]) => n).join(', ')}<div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{c.openFrom} – {c.openTo}</div></td>
                  <td style={td}><Chip tone={c.active ? 'ok' : 'muted'}>{c.active ? 'Shown' : 'Hidden'}</Chip></td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && !list.data.length && <Empty title="No service centres yet" body="Until you add one, the app tells riders to call DandoEv." />}
          {!list.data && !list.error && <Empty title="Loading…" />}
        </div>
      </Panel>
      {edit && <CentreForm c={edit === 'new' ? null : edit} onClose={() => setEdit(null)} onDone={() => { setEdit(null); toast.show('Saved.'); void list.reload(true); }} />}
      {toast.node}
    </>
  );
}

function CentreForm({ c, onClose, onDone }: { c: Centre | null; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    name: c?.name ?? '', address: c?.address ?? '', phone: c?.phone ?? '', position: c ? `${c.lat}, ${c.lng}` : '',
    openFrom: c?.openFrom ?? '08:00', openTo: c?.openTo ?? '18:00', openDays: c?.openDays ?? [1, 2, 3, 4, 5, 6], active: c?.active ?? true,
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const field = (label: string, k: 'name' | 'address' | 'phone' | 'position' | 'openFrom' | 'openTo', o: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="form-group" style={{ display: 'block' }}><span className="form-label">{label}</span>
      <input className="form-input" value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...o} />
    </label>
  );
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await opsPost(c ? `centres/${c.id}` : 'centres', f); onDone(); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Drawer open onClose={onClose} title={c ? c.name : 'Add a service centre'} sub="Riders see everything you enter here.">
      <ErrorLine text={err} />
      <form onSubmit={save}>
        {field('Name', 'name', { required: true, maxLength: 80, placeholder: 'e.g. DandoEv Service, Yaba' })}
        {field('Address', 'address', { required: true, maxLength: 200 })}
        {field('Phone', 'phone', { type: 'tel', maxLength: 20 })}
        {field('Position (in Google Maps, press and hold the place, then copy the numbers)', 'position', { required: true, placeholder: '6.5095, 3.3711' })}
        <div className="form-group">
          <span className="form-label">Days open</span>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            {DAYS.map(([d, n]) => (
              <label key={d} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
                <input type="checkbox" checked={f.openDays.includes(d)} onChange={(e) => setF({ ...f, openDays: e.target.checked ? [...f.openDays, d] : f.openDays.filter((x) => x !== d) })} /> {n}
              </label>
            ))}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          {field('Opens', 'openFrom', { type: 'time', required: true })}
          {field('Closes', 'openTo', { type: 'time', required: true })}
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, marginBottom: 16 }}>
          <input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Show it to riders
        </label>
        <button className="btn btn-sm btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </Drawer>
  );
}
