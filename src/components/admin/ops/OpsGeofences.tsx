'use client';
// Admin → Operations → Geofences (BRD GPS-03): circular zones for all bikes or chosen ones.
// Leaving a "keep in" zone or entering a "keep out" zone alerts staff. Never locks a bike.
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Plus } from 'lucide-react';
import OpsMap from './OpsMap';
import { Chip, Empty, ErrorLine, opsPost, Panel, td, th, useOps, useToast, when } from './shared';

type Zone = { id: string; name: string; kind: string; lat: number; lng: number; radiusM: number; bikeUnitIds: string[] | null; active: boolean; eventsThisWeek: number };
type Data = { geofences: Zone[]; events: { id: string; kind: string; chassis: string; zone: string; at: string; lat: number; lng: number }[] };

const KIND: Record<string, { label: string; hint: string }> = {
  keep_in: { label: 'Keep in', hint: 'Alert when a bike leaves' },
  keep_out: { label: 'Keep out', hint: 'Alert when a bike enters' },
  watch: { label: 'Watch', hint: 'Log only' },
};

export default function OpsGeofences({ canControl }: { canControl: boolean }) {
  const { data, error, reload } = useOps<Data>('geofences', 30_000);
  const [edit, setEdit] = useState<Zone | 'new' | null>(null);
  const toast = useToast();
  const active = data?.geofences.filter((z) => z.active) ?? [];

  async function remove(z: Zone) {
    if (!confirm(`Remove "${z.name}"? Past entries and exits are kept.`)) return;
    try { await opsPost(`geofences/${z.id}/delete`); toast.show('Removed.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
  }

  return (
    <div className="animate-fade-in">
      <ErrorLine text={error} />
      <Panel pad={false} title="Zones" sub="A zone never locks a bike or cuts power. It logs entries and exits and alerts staff."
        right={canControl && <button className="btn btn-sm btn-primary" onClick={() => setEdit('new')}><Plus size={15} /> Add zone</button>}>
        <OpsMap height={300} data={{ bikes: [], cabinets: [], hazards: [], zones: active }} />
        <div style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Name</th><th style={th}>Rule</th><th style={th}>Radius</th><th style={th}>Bikes</th><th style={th}>Events (7 days)</th><th style={th} /></tr></thead>
            <tbody>
              {active.map((z) => (
                <tr key={z.id}>
                  <td style={{ ...td, fontWeight: 600 }}>{z.name}<div style={{ fontSize: 12, color: 'var(--gray-500)', fontWeight: 400 }}>{z.lat.toFixed(5)}, {z.lng.toFixed(5)}</div></td>
                  <td style={td}><Chip tone={z.kind === 'keep_out' ? 'bad' : z.kind === 'keep_in' ? 'info' : 'muted'}>{KIND[z.kind]?.label ?? z.kind}</Chip></td>
                  <td style={td}>{z.radiusM >= 1000 ? `${(z.radiusM / 1000).toFixed(1)} km` : `${z.radiusM} m`}</td>
                  <td style={td}>{z.bikeUnitIds?.length ? `${z.bikeUnitIds.length} chosen` : 'All bikes'}</td>
                  <td style={td}>{z.eventsThisWeek}</td>
                  <td style={{ ...td, textAlign: 'right', whiteSpace: 'nowrap' }}>
                    {canControl && <><button className="btn btn-sm btn-ghost" onClick={() => setEdit(z)}>Edit</button><button className="btn btn-sm btn-ghost" onClick={() => remove(z)}>Remove</button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {data && active.length === 0 && <Empty title="No zones yet" body="Add a zone around a depot, the service area, or places bikes shouldn't go." />}
          {!data && !error && <Empty title="Loading…" />}
        </div>
      </Panel>

      <Panel pad={false} title="Recent entries and exits">
        {data && data.events.length === 0 ? <Empty title="None yet" body="Each valid GPS fix is checked. Two fixes in a row must agree, so GPS drift doesn't trigger alerts." /> : data?.events.map((e) => (
          <div key={e.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '10px 18px', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
            <span><b style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{e.chassis}</b> {e.kind === 'enter' ? 'entered' : 'left'} {e.zone}</span>
            <span style={{ color: 'var(--gray-500)', fontSize: 13 }}>{when(e.at)}</span>
          </div>
        ))}
      </Panel>
      {edit && <ZoneForm zone={edit === 'new' ? null : edit} onClose={(ok) => { setEdit(null); if (ok) void reload(); }} />}
      {toast.node}
    </div>
  );
}

function ZoneForm({ zone, onClose }: { zone: Zone | null; onClose: (ok: boolean) => void }) {
  const [f, setF] = useState({ name: zone?.name ?? '', kind: zone?.kind ?? 'keep_in', lat: zone ? String(zone.lat) : '', lng: zone ? String(zone.lng) : '', radiusM: String(zone?.radiusM ?? 2000), chassis: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  async function save() {
    setBusy(true); setErr('');
    try {
      await opsPost(zone ? `geofences/${zone.id}` : 'geofences', { ...f, lat: Number(f.lat), lng: Number(f.lng), radiusM: Number(f.radiusM) });
      onClose(true);
    } catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="modal-overlay" onClick={() => onClose(false)}>
      <div className="modal-content" style={{ maxWidth: 500 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header"><h3 style={{ fontWeight: 700 }}>{zone ? 'Edit zone' : 'Add a zone'}</h3></div>
        <div className="modal-body">
          {err && <div className="alert alert-danger" style={{ marginBottom: 10 }}>{err}</div>}
          <div className="form-group"><label className="form-label">Name</label><input className="form-input" value={f.name} onChange={set('name')} placeholder="Lagos mainland service area" /></div>
          <div className="form-group"><label className="form-label">Rule</label>
            <select className="form-select" value={f.kind} onChange={set('kind')}>
              {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v.label}: {v.hint}</option>)}
            </select>
          </div>
          <div className="grid grid-2 gap-3">
            <div className="form-group"><label className="form-label">Centre latitude</label><input className="form-input" inputMode="decimal" value={f.lat} onChange={set('lat')} placeholder="6.5244" /></div>
            <div className="form-group"><label className="form-label">Centre longitude</label><input className="form-input" inputMode="decimal" value={f.lng} onChange={set('lng')} placeholder="3.3792" /></div>
          </div>
          <div className="form-group"><label className="form-label">Radius (metres)</label><input className="form-input" type="number" min={50} value={f.radiusM} onChange={set('radiusM')} /></div>
          <div className="form-group"><label className="form-label">Only these bikes (chassis numbers, optional)</label><input className="form-input" value={f.chassis} onChange={set('chassis')} placeholder={zone?.bikeUnitIds?.length ? `${zone.bikeUnitIds.length} chosen now. Leave blank for all bikes.` : 'Blank = all bikes'} /></div>
          <p style={{ fontSize: 12, color: 'var(--gray-500)' }}>Tip: right-click a place in Google Maps to copy its coordinates.</p>
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => onClose(false)}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !f.name || !f.lat || !f.lng} onClick={save}>{busy ? 'Saving…' : 'Save zone'}</button>
        </div>
      </div>
    </div>
  );
}
