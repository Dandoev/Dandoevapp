'use client';
// Admin → Operations → Road reports: riders' hazard reports. Approving alerts the riders
// whose bikes are inside the radius, once each.
import { useState } from 'react';
import { ago, Chip, Empty, ErrorLine, Filters, opsPost, Panel, useOps, useToast, when } from './shared';

type Hazard = {
  id: string; type: string; lat: number; lng: number; note: string | null; hasPhoto: boolean; status: string; radiusM: number | null;
  expiresAt: string | null; reach: number | null; createdAt: string; similar: number;
};
type List = { counts: Record<string, number>; hazards: Hazard[] };
type Rules = { road: { rules: Record<string, { radiusM: number; hours: number }> } };

const near = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(x)) < 300;
};

const TYPE: Record<string, string> = { crash: 'Crash', obstruction: 'Obstruction', road_closed: 'Road closed', flooding: 'Flooding', other: 'Other hazard' };
const STATUSES = [{ id: 'review', label: 'To review' }, { id: 'active', label: 'Live' }, { id: 'resolved', label: 'Resolved' }, { id: 'rejected', label: 'Rejected' }, { id: 'all', label: 'All' }] as const;
type S = (typeof STATUSES)[number]['id'];

export default function OpsHazards() {
  const [status, setStatus] = useState<S>('review');
  const list = useOps<List>(`hazards?status=${status}`, 20_000);
  const settings = useOps<Rules>('settings');
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const [tune, setTune] = useState<Record<string, { radiusM: number; hours: number }>>({});

  async function act(h: Hazard, action: string, intoId?: string) {
    setBusy(h.id + action);
    try {
      const r = await opsPost<{ reach?: number }>(`hazards/${h.id}`, { action, intoId, ...(action === 'approve' ? tune[h.id] : {}) });
      toast.show(action === 'merge' ? 'Merged: one report kept.' : action === 'approve' ? `Live. ${r.reach ?? 0} rider${r.reach === 1 ? '' : 's'} alerted.` : 'Saved.');
      await list.reload(true);
    } catch (e) { toast.show((e as Error).message, false); }
    finally { setBusy(''); }
  }

  return (
    <div className="animate-fade-in">
      <ErrorLine text={list.error} />
      <div style={{ marginBottom: 14 }}>
        <Filters value={status} onChange={setStatus} options={STATUSES.map((s) => ({ ...s, count: s.id === 'all' ? undefined : list.data?.counts[s.id] ?? 0 }))} />
      </div>
      {!list.data && !list.error && <Panel><Empty title="Loading…" /></Panel>}
      {list.data && list.data.hazards.length === 0 && <Panel><Empty title={status === 'review' ? 'Nothing to review' : 'None'} body="Riders report crashes, closures and flooding from the rider app. They wait here until someone checks them." /></Panel>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))', gap: 16 }}>
        {list.data?.hazards.map((h) => {
          const rule = tune[h.id] ?? settings.data?.road.rules[h.type] ?? settings.data?.road.rules.other ?? { radiusM: 500, hours: 2 };
          return (
            <Panel key={h.id} title={TYPE[h.type] ?? h.type} sub={`${ago(h.createdAt)} · ${when(h.createdAt)}`}
              right={<Chip tone={h.status === 'review' ? 'warn' : h.status === 'active' ? 'ok' : 'muted'}>{STATUSES.find((s) => s.id === h.status)?.label ?? h.status}</Chip>}>
              <p style={{ fontSize: 14, marginBottom: 8 }}>{h.note || <span style={{ color: 'var(--gray-400)' }}>No note</span>}</p>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', fontSize: 13, color: 'var(--gray-500)' }}>
                <a href={`https://www.google.com/maps?q=${h.lat},${h.lng}`} target="_blank" rel="noreferrer" style={{ color: 'var(--primary, #1D4ED8)' }}>{h.lat.toFixed(5)}, {h.lng.toFixed(5)}</a>
                {h.similar > 0 && <Chip tone="info">{h.similar} similar nearby</Chip>}
                {h.hasPhoto && <Chip>Photo attached</Chip>}
                {h.status === 'active' && <span>{h.reach ?? 0} alerted · {h.radiusM} m · ends {when(h.expiresAt)}</span>}
              </div>
              {h.status === 'review' && (
                <>
                  <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
                    <label style={{ fontSize: 12, color: 'var(--gray-500)', flex: 1 }}>Alert radius (m)
                      <input className="form-input" type="number" min={100} step={100} value={rule.radiusM} onChange={(e) => setTune({ ...tune, [h.id]: { ...rule, radiusM: Number(e.target.value) } })} style={{ height: 34, marginTop: 2 }} />
                    </label>
                    <label style={{ fontSize: 12, color: 'var(--gray-500)', flex: 1 }}>Live for (hours)
                      <input className="form-input" type="number" min={1} value={rule.hours} onChange={(e) => setTune({ ...tune, [h.id]: { ...rule, hours: Number(e.target.value) } })} style={{ height: 34, marginTop: 2 }} />
                    </label>
                  </div>
                  {list.data!.hazards.filter((o) => o.id !== h.id && o.type === h.type && ['review', 'active'].includes(o.status) && near(o, h)).slice(0, 3).map((o) => (
                    <div key={o.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10, padding: '8px 10px', borderRadius: 8, background: 'var(--gray-50)', fontSize: 13 }}>
                      <span>Same {(TYPE[o.type] ?? o.type).toLowerCase()} nearby, {ago(o.createdAt)}{o.status === 'active' ? ' (live)' : ''}</span>
                      <button className="btn btn-sm btn-outline" disabled={!!busy} onClick={() => act(h, 'merge', o.id)}>Merge into it</button>
                    </div>
                  ))}
                  <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                    <button className="btn btn-sm btn-primary" disabled={!!busy} onClick={() => act(h, 'approve')}>Approve and alert riders</button>
                    <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => act(h, 'reject')}>Reject</button>
                  </div>
                </>
              )}
              {h.status === 'active' && (
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button className="btn btn-sm btn-outline" disabled={!!busy} onClick={() => act(h, 'extend')}>Extend 1 hour</button>
                  <button className="btn btn-sm btn-ghost" disabled={!!busy} onClick={() => act(h, 'resolve')}>Mark cleared</button>
                </div>
              )}
            </Panel>
          );
        })}
      </div>
      {toast.node}
    </div>
  );
}
