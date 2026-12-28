'use client';
// Admin → Operations → Service: riders' service requests, fault reports and service centres. Book a time, record what was done
// and what it cost (the rider sees both), or add work done before.
import { useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { Plus } from 'lucide-react';
import OpsCentres from './OpsCentres';
import OpsFaults from './OpsFaults';
import { Chip, Drawer, Empty, ErrorLine, Field, Filters, naira, opsPost, Panel, rowHover, SubHead, td, th, useOps, useReasonPrompt, useToast, when } from './shared';

type Service = {
  id: string; status: string; type: string; note: string | null; preferredOn: string | null; scheduledAt: string | null; place: string | null; odometerKm: number | null;
  workDone: string | null; cost: number | null; completedAt: string | null; createdAt: string; chassis: string; model: string; rider: string | null; phone: string | null;
};
type List = { counts: Record<string, number>; services: Service[] };

const TYPES: Record<string, string> = { routine: 'Routine service', brakes: 'Brakes', tyres: 'Tyres', battery: 'Battery', motor: 'Motor', other: 'Something else' };
const STATUS: Record<string, { label: string; tone: 'warn' | 'info' | 'ok' | 'muted' }> = {
  requested: { label: 'Asked for', tone: 'warn' }, booked: { label: 'Booked', tone: 'info' }, done: { label: 'Done', tone: 'ok' }, cancelled: { label: 'Cancelled', tone: 'muted' },
};
const FILTERS = [{ id: 'open', label: 'Open' }, { id: 'requested', label: 'Asked for' }, { id: 'booked', label: 'Booked' }, { id: 'done', label: 'Done' }, { id: 'cancelled', label: 'Cancelled' }] as const;
type F = (typeof FILTERS)[number]['id'];
const day = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-NG', { timeZone: 'Africa/Lagos', weekday: 'short', day: 'numeric', month: 'short' }) : '—');

const PARTS = [{ id: 'services', label: 'Service requests' }, { id: 'faults', label: 'Fault reports' }, { id: 'centres', label: 'Service centres' }] as const;

export default function OpsService({ canControl }: { canControl: boolean }) {
  const [part, setPart] = useState<(typeof PARTS)[number]['id']>('services');
  return (
    <div className="animate-fade-in">
      <div style={{ marginBottom: 14 }}><Filters value={part} onChange={setPart} options={[...PARTS]} /></div>
      {part === 'services' ? <Requests canControl={canControl} /> : part === 'faults' ? <OpsFaults canControl={canControl} /> : <OpsCentres canControl={canControl} />}
    </div>
  );
}

function Requests({ canControl }: { canControl: boolean }) {
  const [filter, setFilter] = useState<F>('open');
  const [open, setOpen] = useState<Service | null>(null);
  const [adding, setAdding] = useState(false);
  const list = useOps<List>(`services?status=${filter}`, 30_000);
  const toast = useToast();
  const c = list.data?.counts;
  const count = (id: F) => (c ? (id === 'open' ? (c.requested ?? 0) + (c.booked ?? 0) : c[id] ?? 0) : undefined);
  const finish = (text: string) => { setOpen(null); setAdding(false); toast.show(text); void list.reload(true); };

  return (
    <div>
      <ErrorLine text={list.error} />
      <Panel pad={false} title={<Filters value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ ...f, count: count(f.id) }))} />}
        right={canControl && <button className="btn btn-sm btn-primary" onClick={() => setAdding(true)}><Plus size={15} /> Add past service</button>}>
        <div className="table-container" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Bike</th><th style={th}>Rider</th><th style={th}>What for</th><th style={th}>Status</th><th style={th}>When</th><th style={th}>Cost</th></tr></thead>
            <tbody>
              {list.data?.services.map((s) => (
                <tr key={s.id} style={rowHover} onClick={() => setOpen(s)}>
                  <td style={td}><div style={{ fontWeight: 600 }}>{s.chassis}</div><div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{s.model}</div></td>
                  <td style={td}>{s.rider ?? '—'}</td>
                  <td style={td}>{TYPES[s.type] ?? s.type}</td>
                  <td style={td}><Chip tone={STATUS[s.status]?.tone}>{STATUS[s.status]?.label ?? s.status}</Chip></td>
                  <td style={td}>{s.status === 'done' ? day(s.completedAt) : s.status === 'booked' ? when(s.scheduledAt) : `Wants ${day(s.preferredOn)}`}</td>
                  <td style={td}>{naira(s.cost)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && !list.data.services.length && <Empty title="Nothing here" body="Service requests from the rider app show here." />}
          {!list.data && !list.error && <Empty title="Loading…" />}
        </div>
      </Panel>
      {open && <ServiceDrawer s={open} canControl={canControl} onClose={() => setOpen(null)} onDone={finish} fail={(t) => toast.show(t, false)} />}
      {adding && <AddPast onClose={() => setAdding(false)} onDone={finish} />}
      {toast.node}
    </div>
  );
}

function ServiceDrawer({ s, canControl, onClose, onDone, fail }: { s: Service; canControl: boolean; onClose: () => void; onDone: (text: string) => void; fail: (text: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [at, setAt] = useState('');
  const [place, setPlace] = useState(s.place ?? '');
  const [done, setDone] = useState({ workDone: '', cost: '', odometerKm: '' });
  const reason = useReasonPrompt();
  const isOpen = s.status === 'requested' || s.status === 'booked';

  async function act(body: object, text: string) {
    setBusy(true);
    try { await opsPost(`services/${s.id}`, body); onDone(text); } catch (e) { fail((e as Error).message); setBusy(false); }
  }
  async function cancel() {
    const r = await reason.ask('Cancel this service?', { body: 'The rider is told, with this reason.', confirm: 'Cancel service', danger: true });
    if (r) await act({ action: 'cancel', reason: r }, 'Cancelled. The rider has been told.');
  }

  return (
    <Drawer open onClose={onClose} title={`${TYPES[s.type] ?? s.type} · ${s.chassis}`} sub={s.model}>
      <Field label="Status"><Chip tone={STATUS[s.status]?.tone}>{STATUS[s.status]?.label ?? s.status}</Chip></Field>
      <Field label="Rider">{s.rider}{s.phone ? ` · ${s.phone}` : ''}</Field>
      {s.preferredOn && <Field label="Day they asked for">{day(s.preferredOn)}</Field>}
      {s.scheduledAt && <Field label="Booked for">{when(s.scheduledAt)} · {s.place}</Field>}
      <Field label="Distance on the bike">{s.odometerKm != null ? `${Math.round(s.odometerKm).toLocaleString('en-NG')} km` : null}</Field>
      {s.note && <Field label="Rider’s note">{s.note}</Field>}
      {s.status === 'done' && <><Field label="Done">{day(s.completedAt)}</Field><Field label="Work done">{s.workDone}</Field><Field label="Cost">{naira(s.cost)}</Field></>}

      {isOpen && canControl && (
        <>
          <SubHead>{s.status === 'booked' ? 'Move the booking' : 'Book a time'}</SubHead>
          <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'book', scheduledAt: new Date(`${at}:00+01:00`).toISOString(), place }, 'Booked. The rider has been told.'); }}>
            <Row label="Date and time (Lagos)"><input className="form-input" type="datetime-local" required value={at} onChange={(e) => setAt(e.target.value)} /></Row>
            <Row label="Where (blank: the place in Ops settings)"><input className="form-input" value={place} onChange={(e) => setPlace(e.target.value)} /></Row>
            <button className="btn btn-sm btn-primary" disabled={busy || !at}>Book and tell the rider</button>
          </form>
          <SubHead>Finish it</SubHead>
          <form onSubmit={(e) => { e.preventDefault(); void act({ action: 'done', ...done }, 'Saved to the bike’s history.'); }}>
            <Row label="What was done (the rider sees this)"><textarea className="form-input" rows={3} required value={done.workDone} onChange={(e) => setDone({ ...done, workDone: e.target.value })} /></Row>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Row label="Cost (₦)"><input className="form-input" inputMode="numeric" value={done.cost} onChange={(e) => setDone({ ...done, cost: e.target.value.replace(/[^\d]/g, '') })} /></Row>
              <Row label="Distance, km (blank: from the bike)"><input className="form-input" inputMode="numeric" value={done.odometerKm} onChange={(e) => setDone({ ...done, odometerKm: e.target.value.replace(/[^\d]/g, '') })} /></Row>
            </div>
            <p style={{ fontSize: 12, color: 'var(--gray-500)', marginBottom: 10 }}>The cost is only recorded. It isn’t taken from the rider’s wallet.</p>
            <div style={{ display: 'flex', gap: 8 }}>
              <button className="btn btn-sm btn-primary" disabled={busy || !done.workDone.trim()}>Mark done</button>
              <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={cancel}>Cancel service</button>
            </div>
          </form>
        </>
      )}
      {reason.node}
    </Drawer>
  );
}

function AddPast({ onClose, onDone }: { onClose: () => void; onDone: (text: string) => void }) {
  const [f, setF] = useState({ chassis: '', type: 'routine', completedOn: '', workDone: '', cost: '', odometerKm: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setErr('');
    try { await opsPost('services', f); onDone('Added to the bike’s history.'); } catch (x) { setErr((x as Error).message); setBusy(false); }
  }
  return (
    <Drawer open onClose={onClose} title="Add a past service" sub="Goes into the bike’s history. A routine service also restarts its service countdown.">
      <ErrorLine text={err} />
      <form onSubmit={save}>
        <Row label="Chassis number"><input className="form-input" required value={f.chassis} onChange={(e) => setF({ ...f, chassis: e.target.value.toUpperCase() })} /></Row>
        <Row label="Kind"><select className="form-select" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}>{Object.entries(TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Row>
        <Row label="Day it was done"><input className="form-input" type="date" required value={f.completedOn} onChange={(e) => setF({ ...f, completedOn: e.target.value })} /></Row>
        <Row label="Distance on the bike then (km)"><input className="form-input" inputMode="numeric" value={f.odometerKm} onChange={(e) => setF({ ...f, odometerKm: e.target.value.replace(/[^\d]/g, '') })} /></Row>
        <Row label="What was done"><textarea className="form-input" rows={3} required value={f.workDone} onChange={(e) => setF({ ...f, workDone: e.target.value })} /></Row>
        <Row label="Cost (₦)"><input className="form-input" inputMode="numeric" value={f.cost} onChange={(e) => setF({ ...f, cost: e.target.value.replace(/[^\d]/g, '') })} /></Row>
        <button className="btn btn-sm btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Add'}</button>
      </form>
    </Drawer>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="form-group" style={{ display: 'block' }}><span className="form-label">{label}</span>{children}</label>
);
