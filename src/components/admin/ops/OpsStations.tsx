'use client';
// Admin → Operations → Stations: cabinets, their doors, door control, the Yunku link, adding a cabinet
// (or a test cabinet driven by the built-in simulator).
import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { Copy, Plus, RefreshCw } from 'lucide-react';
import { ago, Chip, Drawer, Empty, ErrorLine, Field, opsPost, Panel, SubHead, SWAP_STATUS, useOps, useReasonPrompt, useToast, when } from './shared';

type Door = { id: string; number: number; state: number; batterySerial: string | null; open: boolean; outOfService: boolean; updatedAt: string };
type Cabinet = {
  id: string; code: string; provider: string; name: string; address: string; lat: number; lng: number; openFrom: string; openTo: string; doors: number;
  online: boolean; lastSeenAt: string | null; status: number | null; maintenance: boolean; simulated: boolean; hours: string; openNow?: boolean;
  softVersion: string | null; hardVersion: string | null; doorList: Door[];
};
type Detail = {
  cabinet: Cabinet;
  packs: { serial: string; soc: number | null; soh: number | null; tempCell: number | null; status: string }[];
  commands: { id: string; door: number; purpose: string; status: string; reason: string | null; result: string | null; createdAt: string }[];
  swaps: { id: string; number: string; status: string; returnDoor: number; collectDoor: number | null; returnedSoc: number | null; startedAt: string }[];
};

const CAB_STATE = ['Starting', 'Idle', 'Swapping', 'Taking a return', 'Releasing', 'Fault'];
const DOOR_LOOK: Record<string, { bg: string; fg: string; label: string }> = {
  ready: { bg: 'rgba(27,127,75,0.10)', fg: 'var(--success, #1B7F4B)', label: 'Ready' },
  charging: { bg: 'rgba(37,99,235,0.08)', fg: '#1D4ED8', label: 'Charging' },
  empty: { bg: 'var(--gray-50, #F9FAFB)', fg: 'var(--gray-500)', label: 'Empty' },
  fault: { bg: 'rgba(180,35,24,0.08)', fg: 'var(--danger, #B42318)', label: 'Fault' },
  out: { bg: 'repeating-linear-gradient(45deg, var(--gray-100), var(--gray-100) 6px, #fff 6px, #fff 12px)', fg: 'var(--gray-500)', label: 'Out of service' },
  quarantined: { bg: 'rgba(180,35,24,0.08)', fg: 'var(--danger, #B42318)', label: 'Quarantined' },
};

function doorKind(d: Door, pack?: { status: string; soc: number | null }) {
  if (d.outOfService) return 'out';
  if (d.state === 3) return 'fault';
  if (pack?.status === 'quarantined') return 'quarantined';
  if (!d.batterySerial) return 'empty';
  return d.state === 1 || pack?.status === 'ready' ? 'ready' : 'charging';
}

export default function OpsStations({ canControl }: { canControl: boolean }) {
  const list = useOps<Cabinet[]>('cabinets', 15_000);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<Cabinet | 'new' | null>(null);

  return (
    <div className="animate-fade-in">
      <ErrorLine text={list.error} />
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 12 }}>
        {canControl && <button className="btn btn-sm btn-primary" onClick={() => setEdit('new')}><Plus size={15} /> Add station</button>}
      </div>
      <YunkuPanel canControl={canControl} onSynced={() => void list.reload(true)} />
      {!list.data && !list.error && <Panel><Empty title="Loading stations…" /></Panel>}
      {list.data && list.data.length === 0 && (
        <Panel><Empty title="No stations yet" body="Yunku cabinets appear here by themselves. For others, add the cabinet with the device ID it reports (devId). Tick 'test cabinet' to try swaps end to end without hardware." /></Panel>
      )}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: 16 }}>
        {list.data?.map((c) => {
          const count = (k: string) => c.doorList.filter((d) => doorKind(d) === k).length;
          return (
            <button key={c.id} type="button" onClick={() => setOpen(c.id)} className="card ops-card"
              style={{ textAlign: 'left', border: '1px solid var(--gray-200)', background: '#fff', padding: 16, cursor: 'pointer', transition: 'box-shadow .15s, border-color .15s' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 650 }}>{c.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-500)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{c.code} · {c.address}</div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                  <Chip tone={c.online ? 'ok' : 'bad'} dot>{c.online ? 'Online' : 'Offline'}</Chip>
                  {c.simulated && <Chip tone="info">Test</Chip>}
                  {c.maintenance && <Chip tone="warn">Maintenance</Chip>}
                </div>
              </div>
              <MiniGrid doors={c.doorList} />
              <div style={{ display: 'flex', gap: 12, fontSize: 12, color: 'var(--gray-500)', marginTop: 10, flexWrap: 'wrap' }}>
                <span><b style={{ color: 'var(--success)' }}>{count('ready')}</b> ready</span><span>{count('charging')} charging</span><span>{count('empty')} empty</span>
                <span style={{ marginLeft: 'auto' }}>{c.openNow === false ? 'Closed now' : c.hours}</span>
              </div>
            </button>
          );
        })}
      </div>
      <style>{`.ops-card:hover{border-color:var(--gray-300,#D0D5DD)!important;box-shadow:0 4px 14px rgba(16,24,40,.06)}`}</style>
      {open && <CabinetDrawer id={open} canControl={canControl} onEdit={(c) => setEdit(c)} onClose={() => { setOpen(null); void list.reload(true); }} />}
      {edit && <CabinetForm cabinet={edit === 'new' ? null : edit} onClose={(ok) => { setEdit(null); if (ok) void list.reload(); }} />}
    </div>
  );
}

type Yunku = { connected: false } | { connected: true; lastSyncAt: string | null; error: string | null; cabinets: number; signed: boolean; cardTapUrl: string | null; publicAddress: boolean };

/** The link to Yunku: is it working, how a swap starts, and registering batteries. */
function YunkuPanel({ canControl, onSynced }: { canControl: boolean; onSynced: () => void }) {
  const { data, reload } = useOps<Yunku>('yunku', 60_000);
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  if (!data) return null;
  if (!data.connected) {
    return <p style={{ fontSize: 13, color: 'var(--gray-500)', marginBottom: 14 }}>Yunku cabinets aren&apos;t connected. Save the app ID and key in Integrations → Yunku swap cabinets.</p>;
  }
  async function act(body: Record<string, unknown>, done: (r: { registered?: number; refused?: string[] }) => string) {
    setBusy(true);
    try { const r = await opsPost<{ registered?: number; refused?: string[] }>('yunku', body); toast.show(done(r), !r.refused?.length); await reload(true); onSynced(); return true; }
    catch (e) { toast.show((e as Error).message, false); return false; }
    finally { setBusy(false); }
  }
  return (
    <Panel title="Yunku swap cabinets"
      sub={data.error ? `Last check failed. ${data.error}` : data.lastSyncAt ? `${data.cabinets} ${data.cabinets === 1 ? 'cabinet' : 'cabinets'} on the account · checked ${ago(data.lastSyncAt)}` : 'Not checked yet'}
      right={<div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        <Chip tone={data.error ? 'bad' : data.lastSyncAt ? 'ok' : 'muted'} dot>{data.error ? 'Problem' : data.lastSyncAt ? 'Connected' : 'Waiting'}</Chip>
        {canControl && <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => act({ action: 'sync' }, () => 'Up to date.')}><RefreshCw size={14} /> Check now</button>}
      </div>}>
      <Field label="Swaps start with">{data.cardTapUrl ? 'QR code or card' : 'QR code on the cabinet'}</Field>
      {data.cardTapUrl && <Field label="Card-tap address for Yunku">
        <span style={{ display: 'inline-flex', gap: 8, alignItems: 'center', maxWidth: '100%' }}>
          <code style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 300 }}>{data.cardTapUrl}</code>
          <button className="btn btn-sm btn-ghost" onClick={() => navigator.clipboard.writeText(data.cardTapUrl!).then(() => toast.show('Copied. Send it to Yunku.'), () => toast.show('Copy it by hand.', false))}><Copy size={14} /> Copy</button>
        </span>
      </Field>}
      <Field label="Signed updates">{data.signed ? <Chip tone="ok">Checked</Chip> : 'Yunku’s public key isn’t saved; results are confirmed with Yunku instead'}</Field>
      {!data.publicAddress && <p style={{ fontSize: 13, color: 'var(--warning)' }}>This server has no public https address set, so Yunku can&apos;t send updates to it.</p>}
      {canControl && <button className="btn btn-sm btn-ghost" style={{ marginTop: 6 }} onClick={() => setForm(!form)}>{form ? 'Close' : 'Register batteries'}</button>}
      {form && <RegisterBatteries busy={busy} act={act} />}
      {toast.node}
    </Panel>
  );
}

function RegisterBatteries({ busy, act }: { busy: boolean; act: (body: Record<string, unknown>, done: (r: { registered?: number; refused?: string[] }) => string) => Promise<boolean> }) {
  const [serials, setSerials] = useState('');
  const [typeId, setTypeId] = useState('');
  const [type, setType] = useState({ name: '', capacityAh: '', volts: '' });
  const small = { height: 34 } as const;
  return (
    <div style={{ marginTop: 10, display: 'grid', gap: 12 }}>
      <p style={{ fontSize: 13, color: 'var(--gray-600)' }}>A cabinet locks its door on a battery Yunku doesn&apos;t know, so register each one first.</p>
      <form style={{ display: 'grid', gap: 8 }} onSubmit={async (e) => { e.preventDefault(); if (await act({ action: 'register', serials, typeId }, (r) => r.refused?.length ? `${r.registered} registered. Yunku refused: ${r.refused.join(', ')}` : `${r.registered} registered.`)) setSerials(''); }}>
        <textarea className="form-input" rows={3} aria-label="Battery serials" placeholder="Battery serials (BT codes), one per line" value={serials} onChange={(e) => setSerials(e.target.value)} />
        <div style={{ display: 'flex', gap: 8 }}>
          <input className="form-input" aria-label="Battery type ID" placeholder="Battery type ID in Yunku" inputMode="numeric" value={typeId} onChange={(e) => setTypeId(e.target.value.replace(/\D/g, ''))} style={{ ...small, maxWidth: 220 }} />
          <button className="btn btn-sm btn-primary" disabled={busy || !serials.trim() || !typeId}>Register</button>
        </div>
      </form>
      <form style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (await act({ action: 'add_type', ...type }, () => 'Type added. Its ID is in the Yunku console.')) setType({ name: '', capacityAh: '', volts: '' }); }}>
        <input className="form-input" aria-label="New type name" placeholder="New battery type" value={type.name} onChange={(e) => setType({ ...type, name: e.target.value })} style={{ ...small, flex: '1 1 160px' }} />
        <input className="form-input" aria-label="Capacity in Ah" placeholder="Ah" inputMode="numeric" value={type.capacityAh} onChange={(e) => setType({ ...type, capacityAh: e.target.value.replace(/\D/g, '') })} style={{ ...small, width: 80 }} />
        <input className="form-input" aria-label="Volts" placeholder="Volts" inputMode="numeric" value={type.volts} onChange={(e) => setType({ ...type, volts: e.target.value.replace(/\D/g, '') })} style={{ ...small, width: 80 }} />
        <button className="btn btn-sm btn-outline" disabled={busy || !type.name || !type.capacityAh || !type.volts}>Add type</button>
      </form>
    </div>
  );
}

function MiniGrid({ doors }: { doors: Door[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${Math.min(12, Math.max(6, Math.ceil(doors.length / 2)))}, 1fr)`, gap: 3, marginTop: 12 }}>
      {doors.map((d) => {
        const k = DOOR_LOOK[doorKind(d)];
        return <span key={d.id} title={`Door ${d.number}: ${k.label}`} style={{ height: 14, borderRadius: 3, background: k.bg, border: `1px solid ${k.fg}33` }} />;
      })}
    </div>
  );
}

function CabinetDrawer({ id, canControl, onClose, onEdit }: { id: string; canControl: boolean; onClose: () => void; onEdit: (c: Cabinet) => void }) {
  const { data, error, reload } = useOps<Detail>(`cabinets/${id}`, 5000);
  const [door, setDoor] = useState<number | null>(null);
  const reason = useReasonPrompt();
  const toast = useToast();
  const c = data?.cabinet;
  const packOf = (serial: string | null) => data?.packs.find((p) => p.serial === serial);
  const sel = c?.doorList.find((d) => d.number === door);

  async function doorAct(action: 'open' | 'out_of_service' | 'in_service') {
    if (door == null) return;
    const title = action === 'open' ? `Open door ${door}?` : action === 'out_of_service' ? `Take door ${door} out of service?` : `Put door ${door} back in service?`;
    const r = await reason.ask(title, { body: action === 'open' ? 'Only open a door with a technician at the cabinet. A battery inside can be taken.' : undefined, danger: action === 'open', confirm: action === 'open' ? 'Open door' : 'Confirm' });
    if (!r) return;
    try { await opsPost(`cabinets/${id}/doors/${door}`, { action, reason: r }); toast.show(action === 'open' ? (c?.provider === 'yunku' ? 'The cabinet is opening the door.' : 'Open command queued.') : 'Saved.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
  }

  return (
    <Drawer open onClose={onClose} width={640} title={c?.name ?? '…'}
      sub={c ? <span>{c.code} · {c.address}</span> : undefined}>
      <ErrorLine text={error} />
      {!c || !data ? <Empty title="Loading…" /> : (
        <>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
            <Chip tone={c.online ? 'ok' : 'bad'} dot>{c.online ? `Online · ${ago(c.lastSeenAt)}` : `Offline since ${ago(c.lastSeenAt)}`}</Chip>
            {c.status != null && <Chip tone={c.status === 5 ? 'bad' : 'muted'}>{CAB_STATE[c.status] ?? `State ${c.status}`}</Chip>}
            {c.simulated && <Chip tone="info">Test cabinet (simulated)</Chip>}
            {c.provider === 'yunku' && <Chip>Yunku</Chip>}
            {c.maintenance && <Chip tone="warn">Maintenance: no swaps</Chip>}
            {canControl && <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} onClick={() => onEdit(c)}>Edit station</button>}
          </div>

          {c.provider === 'yunku' && c.maintenance && canControl && (
            <p style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 10 }}>Riders can&apos;t see this station yet. Check its name, address, location and hours in Edit station, then untick Maintenance.</p>
          )}
          <SubHead right={<span style={{ fontSize: 12, color: 'var(--gray-500)' }}>Select a door</span>}>Doors</SubHead>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
            {c.doorList.map((d) => {
              const pack = packOf(d.batterySerial);
              const k = doorKind(d, pack);
              const look = DOOR_LOOK[k];
              const on = door === d.number;
              return (
                <button key={d.id} type="button" onClick={() => setDoor(on ? null : d.number)}
                  style={{ padding: '10px 10px 9px', borderRadius: 10, background: look.bg, border: `1.5px solid ${on ? 'var(--gray-900)' : `${look.fg}40`}`, textAlign: 'left', cursor: 'pointer', minHeight: 74, transition: 'border-color .15s' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                    <b>{d.number}</b>{d.open && <span style={{ color: 'var(--warning)' }}>open</span>}
                  </div>
                  <div style={{ fontSize: 12, fontWeight: 600, color: look.fg, marginTop: 6 }}>{look.label}</div>
                  <div style={{ fontSize: 12, color: 'var(--gray-600)', fontVariantNumeric: 'tabular-nums' }}>{pack?.soc != null ? `${pack.soc}%` : d.batterySerial ? '—' : ''}</div>
                </button>
              );
            })}
          </div>

          {sel && (
            <div style={{ marginTop: 12, padding: 14, borderRadius: 10, border: '1px solid var(--gray-200)', animation: 'opsFade .15s ease-out' }}>
              <div style={{ fontWeight: 650 }}>Door {sel.number}</div>
              <Field label="Battery">{sel.batterySerial ?? 'Empty'}</Field>
              {packOf(sel.batterySerial) && <Field label="Pack">{(() => { const p = packOf(sel.batterySerial)!; return `${p.soc ?? '—'}% · health ${p.soh ?? '—'}% · ${p.tempCell ?? '—'}°C · ${p.status}`; })()}</Field>}
              <Field label="Last report">{when(sel.updatedAt)}</Field>
              {canControl && (
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button className="btn btn-sm btn-danger" disabled={!c.online} onClick={() => doorAct('open')}>Open door</button>
                  {sel.outOfService
                    ? <button className="btn btn-sm btn-primary" onClick={() => doorAct('in_service')}>Back in service</button>
                    : <button className="btn btn-sm btn-outline" onClick={() => doorAct('out_of_service')}>Out of service</button>}
                </div>
              )}
            </div>
          )}

          <SubHead>Station</SubHead>
          <Field label="Hours">{c.hours}</Field>
          <Field label="Location">{`${c.lat.toFixed(5)}, ${c.lng.toFixed(5)}`}</Field>
          <Field label="Firmware">{[c.hardVersion && `hw ${c.hardVersion}`, c.softVersion && `sw ${c.softVersion}`].filter(Boolean).join(' · ') || null}</Field>

          <SubHead>Recent swaps</SubHead>
          {data.swaps.length === 0 ? <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>No swaps yet.</p> : data.swaps.map((s) => (
            <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
              <span><code style={{ fontSize: 12 }}>{s.number}</code> · door {s.returnDoor}{s.collectDoor ? ` → ${s.collectDoor}` : ''}{s.returnedSoc != null ? ` · returned ${s.returnedSoc}%` : ''}</span>
              <Chip tone={SWAP_STATUS[s.status]?.tone}>{SWAP_STATUS[s.status]?.label ?? s.status}</Chip>
            </div>
          ))}

          <SubHead>Door commands</SubHead>
          {data.commands.length === 0 ? <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>None.</p> : data.commands.map((m) => (
            <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 13 }}>
              <span>Door {m.door} · {m.purpose.replace('_', ' ')}{m.result ? ` · ${m.result}` : ''}</span>
              <span style={{ whiteSpace: 'nowrap' }}><Chip tone={m.status === 'done' ? 'ok' : m.status === 'failed' ? 'bad' : 'info'}>{m.status}</Chip> <span style={{ color: 'var(--gray-400)' }}>{when(m.createdAt)}</span></span>
            </div>
          ))}
        </>
      )}
      {reason.node}
      {toast.node}
    </Drawer>
  );
}

function CabinetForm({ cabinet, onClose }: { cabinet: Cabinet | null; onClose: (ok: boolean) => void }) {
  const [f, setF] = useState({
    code: cabinet?.code ?? '', name: cabinet?.name ?? '', address: cabinet?.address ?? '',
    lat: cabinet ? String(cabinet.lat) : '', lng: cabinet ? String(cabinet.lng) : '',
    openFrom: cabinet?.openFrom ?? '06:00', openTo: cabinet?.openTo ?? '22:00', doors: String(cabinet?.doors ?? 12),
    simulated: cabinet?.simulated ?? false, maintenance: cabinet?.maintenance ?? false,
  });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });

  async function save() {
    setBusy(true); setErr('');
    try { await opsPost(cabinet ? `cabinets/${cabinet.id}` : 'cabinets', { ...f, lat: Number(f.lat), lng: Number(f.lng), doors: Number(f.doors) }); onClose(true); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }

  return (
    <div className="modal-overlay" style={{ zIndex: 70 }} onClick={() => onClose(false)}>
      <div className="modal-content" style={{ maxWidth: 520 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header"><h3 style={{ fontWeight: 700 }}>{cabinet ? 'Edit station' : 'Add a station'}</h3></div>
        <div className="modal-body">
          {err && <div className="alert alert-danger" style={{ marginBottom: 10 }}>{err}</div>}
          <div className="grid grid-2 gap-3">
            <div className="form-group"><label className="form-label">Cabinet ID (devId)</label><input className="form-input" value={f.code} onChange={set('code')} disabled={!!cabinet} /></div>
            <div className="form-group"><label className="form-label">Doors</label><input className="form-input" type="number" min={1} max={48} value={f.doors} onChange={set('doors')} /></div>
          </div>
          <div className="form-group"><label className="form-label">Name riders see</label><input className="form-input" value={f.name} onChange={set('name')} placeholder="Yaba station" /></div>
          <div className="form-group"><label className="form-label">Address</label><input className="form-input" value={f.address} onChange={set('address')} /></div>
          <div className="grid grid-2 gap-3">
            <div className="form-group"><label className="form-label">Latitude</label><input className="form-input" inputMode="decimal" value={f.lat} onChange={set('lat')} placeholder="6.5095" /></div>
            <div className="form-group"><label className="form-label">Longitude</label><input className="form-input" inputMode="decimal" value={f.lng} onChange={set('lng')} placeholder="3.3711" /></div>
            <div className="form-group"><label className="form-label">Opens (Lagos)</label><input className="form-input" type="time" value={f.openFrom} onChange={set('openFrom')} /></div>
            <div className="form-group"><label className="form-label">Closes</label><input className="form-input" type="time" value={f.openTo} onChange={set('openTo')} /></div>
          </div>
          <p style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: -4, marginBottom: 10 }}>Same open and close time means open 24 hours.</p>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, marginBottom: 6 }}><input type="checkbox" checked={f.maintenance} onChange={set('maintenance')} /> Maintenance (riders can&apos;t start swaps)</label>
          {!cabinet && <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14 }}><input type="checkbox" checked={f.simulated} onChange={set('simulated')} /> Test cabinet: simulated, with charged test packs</label>}
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => onClose(false)}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !f.code || !f.name || !f.lat || !f.lng} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </div>
    </div>
  );
}
