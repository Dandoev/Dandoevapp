'use client';
// Admin → Operations → Bikes & devices: live state, remote lock / unlock (safe-stop rule),
// locate, position, command log, trips, alarms. Fitting a device to a chassis.
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Lock, LockOpen, MapPin, Volume2, Plus, Search } from 'lucide-react';
import {
  ago, Charge, Chip, COMMAND_STATUS, connTone, connWord, Drawer, Empty, ErrorLine, Field, Filters, naira, opsPost, Panel, rowHover, SubHead,
  td, th, useOps, useReasonPrompt, useToast, when,
} from './shared';

type Row = {
  bikeUnitId: string; chassis: string; model: string; unitStatus: string; rider: string | null;
  device: { imei: string; connection: string; lastSeenAt: string | null; speedKmh: number | null } | null;
  locked: boolean | null; chargePercent: number | null; position: { lat: number; lng: number; at: string | null } | null;
};
type List = { counts: Record<string, number>; bikes: Row[] };
type Detail = {
  bikeUnitId: string; chassis: string; model: string; unitStatus: string;
  rider: { id: string; name: string; phone: string | null; since: string; receiptType: string; appSignedIn: boolean } | null;
  battery: { serial: string; soc: number | null } | null;
  device: null | {
    id: string; imei: string; iccid: string | null; bleMac: string | null; firmware: string | null; connection: string; lastSeenAt: string | null;
    locked: boolean | null; lockedBy: string | null; staffHold: boolean; alarmOn: boolean; autoLockMin: number | null; lostAt: string | null; chargePercent: number | null; charging: boolean | null; speedKmh: number | null; modeName: string | null;
    odometerKm: number | null; tripKm: number | null; batteryVolts: number | null; iotVolts: number | null; signal: number | null;
    position: { lat: number; lng: number; at: string | null; satellites: number | null; hdop: number | null } | null;
    lastFault: number | null; lastAlarm: number | null; lastAlarmAt: string | null; speedLimits: { low: number; medium: number; high: number } | null;
    commands: Command[];
  };
  trips: { id: string; startedAt: string; endedAt: string | null; km: number; minutes: number; fromLabel: string | null; toLabel: string | null }[];
  incidents: { id: string; title: string; severity: string; status: string; createdAt: string }[];
  cards: { id: string; label: string; ending: string; lastUsedAt: string | null }[];
  alarms: { id: string; code: number; falseAlarm: boolean; at: string }[];
  check: { at: string; items: Record<string, 'ok' | 'problem'>; note: string | null } | null;
  services: { id: string; status: string; type: string; workDone: string | null; cost: number | null; scheduledAt: string | null; completedAt: string | null; createdAt: string }[];
  due: { status: 'ok' | 'soon' | 'due'; nextKm: number; kmLeft: number | null; nextOn: string } | null;
};
type Command = { id: string; kind: string; source: string; status: string; reason: string; note: string | null; result: string | null; attempts: number; requestedAt: string; finishedAt: string | null };

const FILTERS = [
  { id: 'all', label: 'All' }, { id: 'online', label: 'Online' }, { id: 'offline', label: 'Offline' }, { id: 'locked', label: 'Locked' },
  { id: 'low', label: 'Low charge' }, { id: 'no_device', label: 'No device' }, { id: 'unassigned', label: 'No rider' },
] as const;
type FilterId = (typeof FILTERS)[number]['id'];

const ALARMS: Record<number, string> = { 1: 'Moved while locked', 2: 'Fall', 3: 'Device removed', 4: 'Low battery', 6: 'Lifted', 7: 'Device reconnected' };
const WHO: Record<string, string> = { staff: 'by staff', rider: 'by the rider', auto: 'by itself (parked)', card: 'with a card' };
const LOCK_REASONS = ['Missed payments', 'Reported stolen', 'Rider asked', 'Safety check', 'Repossession'];
const UNLOCK_REASONS = ['Payment received', 'Recovered', 'Rider asked', 'Check finished'];

export default function OpsBikes({ canControl }: { canControl: boolean }) {
  const [filter, setFilter] = useState<FilterId>('all');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [fit, setFit] = useState(false);
  const list = useOps<List>(`bikes?filter=${filter}&q=${encodeURIComponent(query)}`, 20_000);

  return (
    <div className="animate-fade-in">
      <ErrorLine text={list.error} />
      <Panel pad={false}
        title={<div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <form onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }} style={{ position: 'relative' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, top: 10, color: 'var(--gray-400)' }} />
            <input className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chassis or IMEI" style={{ paddingLeft: 32, width: 240, height: 36 }} />
          </form>
        </div>}
        right={canControl && <button className="btn btn-sm btn-primary" onClick={() => setFit(true)}><Plus size={15} /> Fit a device</button>}>
        <div style={{ padding: '12px 18px', borderBottom: '1px solid var(--gray-100)' }}>
          <Filters value={filter} onChange={setFilter} options={FILTERS.map((f) => ({ ...f, count: list.data?.counts[f.id] }))} />
        </div>
        <div className="table-container" style={{ overflowX: 'auto' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead><tr><th style={th}>Chassis</th><th style={th}>Rider</th><th style={th}>Connection</th><th style={th}>Lock</th><th style={th}>Charge</th><th style={th}>Speed</th><th style={th}>Last fix</th></tr></thead>
            <tbody>
              {list.data?.bikes.map((b) => (
                <tr key={b.bikeUnitId} style={rowHover} onClick={() => setOpen(b.bikeUnitId)} className="ops-row">
                  <td style={td}><div style={{ fontWeight: 600, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 13 }}>{b.chassis}</div><div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{b.model}</div></td>
                  <td style={td}>{b.rider ?? <span style={{ color: 'var(--gray-400)' }}>—</span>}</td>
                  <td style={td}>{b.device ? <Chip tone={connTone(b.device.connection)} dot>{connWord(b.device.connection)}</Chip> : <Chip>No device</Chip>}</td>
                  <td style={td}>{b.locked == null ? '—' : b.locked ? <Chip tone="warn">Locked</Chip> : <Chip tone="ok">Unlocked</Chip>}</td>
                  <td style={td}><Charge value={b.chargePercent} /></td>
                  <td style={td}>{b.device?.speedKmh != null ? `${b.device.speedKmh} km/h` : '—'}</td>
                  <td style={{ ...td, color: 'var(--gray-500)', fontSize: 13 }}>{b.position ? ago(b.position.at) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {list.data && list.data.bikes.length === 0 && <Empty title="No bikes match" body={filter === 'no_device' ? 'Every bike in inventory has a device.' : 'Try another filter or search.'} />}
          {!list.data && !list.error && <Empty title="Loading bikes…" />}
        </div>
      </Panel>
      <style>{`.ops-row:hover td{background:var(--gray-50,#F9FAFB)}`}</style>
      {open && <BikeDrawer id={open} onClose={() => { setOpen(null); void list.reload(true); }} canControl={canControl} />}
      {fit && <FitDevice onClose={(ok) => { setFit(false); if (ok) void list.reload(); }} />}
    </div>
  );
}

function BikeDrawer({ id, onClose, canControl }: { id: string; onClose: () => void; canControl: boolean }) {
  const { data, error, reload } = useOps<Detail>(`bikes/${id}`, 4000);
  const reason = useReasonPrompt();
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const d = data?.device;
  const active = d?.commands.find((c) => c.source === 'staff' && ['lock', 'unlock'].includes(c.kind) && !['confirmed', 'failed', 'expired', 'cancelled'].includes(c.status));

  async function command(kind: 'lock' | 'unlock' | 'locate' | 'position') {
    let r: string | null = kind;
    if (kind === 'lock' && d?.locked) r = await reason.ask('Hold this bike locked?', { body: 'It is locked already. Holding it means only staff can unlock it, not the rider or a card.', confirm: 'Hold locked', danger: true, options: LOCK_REASONS });
    else if (kind === 'lock') r = await reason.ask('Lock this bike?', { body: 'The bike locks only once it has been stopped for a minute, so a moving rider is never cut off. The rider can’t unlock it. You can withdraw the request until then.', confirm: 'Request lock', danger: true, options: LOCK_REASONS });
    if (kind === 'unlock') r = await reason.ask('Unlock this bike?', { body: 'The rider will be able to ride straight away.', confirm: 'Request unlock', options: UNLOCK_REASONS });
    if (!r) return;
    setBusy(kind);
    try {
      await opsPost(`bikes/${id}/commands`, { kind, reason: r });
      toast.show(kind === 'lock' ? 'Lock requested. Waiting for the bike.' : kind === 'unlock' ? 'Unlock requested.' : kind === 'locate' ? 'The bike will beep.' : 'Asking the bike for its position.');
      await reload(true);
    } catch (e) { toast.show((e as Error).message, false); }
    finally { setBusy(''); }
  }

  async function staffAction(path: 'detach' | 'sign-out') {
    const r = await reason.ask(path === 'detach' ? 'Remove the device from this bike?' : 'Sign the rider out of the rider app?', {
      body: path === 'detach' ? 'Open commands are withdrawn. Fit the replacement with Fit a device; trips and history stay.' : 'Their sessions end now. They can sign in again with the chassis number and a code to their phone.',
      confirm: path === 'detach' ? 'Remove device' : 'Sign out', danger: true,
      options: path === 'detach' ? ['Device faulty', 'Replacing device', 'Bike written off'] : ['Phone lost or stolen', 'Bike reassigned', 'Rider asked'],
    });
    if (!r) return;
    setBusy(path);
    try { await opsPost(`bikes/${id}/${path}`, { reason: r }); toast.show(path === 'detach' ? 'Device removed.' : 'Rider signed out of the app.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
    finally { setBusy(''); }
  }

  async function recovered() {
    const r = await reason.ask('Is this bike back with its rider?', { body: 'Clears the stolen report and its pending lock, and tells the rider. If the bike is locked, the rider can unlock it again.', confirm: 'Mark recovered', options: ['Rider found it', 'Recovered by staff', 'Reported by mistake'] });
    if (r) await run('recovered', () => opsPost(`bikes/${id}/recovered`, { reason: r }), 'Stolen report cleared.');
  }

  async function run(key: string, fn: () => Promise<unknown>, done: string) {
    setBusy(key);
    try { await fn(); toast.show(done); await reload(true); return true; }
    catch (e) { toast.show((e as Error).message, false); return false; }
    finally { setBusy(''); }
  }

  async function withdraw(c: Command) {
    setBusy('cancel');
    try { await opsPost(`commands/${c.id}/cancel`); toast.show('Withdrawn.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
    finally { setBusy(''); }
  }

  return (
    <Drawer open onClose={onClose} width={600}
      title={<span style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' }}>{data?.chassis ?? '…'}</span>}
      sub={data ? `${data.model} · ${data.unitStatus.replace('_', ' ')}` : undefined}>
      <ErrorLine text={error} />
      {!data ? <Empty title="Loading…" /> : (
        <>
          {d ? (
            <>
              {d.lostAt && (
                <div className="alert alert-danger" style={{ marginBottom: 14, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                  <span><b>Reported stolen</b> {ago(d.lostAt)}. It locks once it has stood still.</span>
                  {canControl && <button className="btn btn-sm btn-outline" disabled={!!busy} onClick={recovered}>Mark recovered</button>}
                </div>
              )}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                <Stat label="Connection" value={<Chip tone={connTone(d.connection)} dot>{connWord(d.connection)}</Chip>} hint={ago(d.lastSeenAt)} />
                <Stat label="Lock" value={d.locked == null ? '—' : d.locked ? 'Locked' : 'Unlocked'} hint={d.locked ? (d.staffHold ? 'Held: only staff can unlock' : WHO[d.lockedBy ?? '']) : d.speedKmh != null ? `${d.speedKmh} km/h` : undefined} />
                <Stat label="Charge" value={d.chargePercent != null ? `${d.chargePercent}%` : '—'} hint={d.charging ? 'Charging' : d.batteryVolts ? `${d.batteryVolts} V` : undefined} />
              </div>

              {active && (
                <div style={{ marginTop: 14, padding: '12px 14px', borderRadius: 10, background: active.status === 'waiting_to_stop' ? 'rgba(154,100,0,0.08)' : 'rgba(37,99,235,0.06)', border: '1px solid var(--gray-200)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'center' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{active.kind === 'lock' ? 'Lock' : active.kind === 'unlock' ? 'Unlock' : active.kind} in progress</div>
                      <div style={{ fontSize: 13, color: 'var(--gray-600)' }}>
                        {COMMAND_STATUS[active.status]?.label ?? active.status}{active.status === 'waiting_to_stop' && ' · locks when the bike has been still for a minute'}
                      </div>
                    </div>
                    {canControl && <button className="btn btn-sm btn-outline" disabled={busy === 'cancel'} onClick={() => withdraw(active)}>Withdraw</button>}
                  </div>
                  <Steps status={active.status} />
                </div>
              )}

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
                {canControl && (d.locked ? (
                  <button className="btn btn-primary btn-sm" disabled={!!busy || !!active} onClick={() => command('unlock')}><LockOpen size={15} /> Unlock</button>
                ) : null)}
                {canControl && (d.locked ? !d.staffHold && (
                  <button className="btn btn-danger btn-sm" disabled={!!busy || !!active} onClick={() => command('lock')}><Lock size={15} /> Hold locked</button>
                ) : (
                  <button className="btn btn-danger btn-sm" disabled={!!busy || !!active} onClick={() => command('lock')}><Lock size={15} /> Lock</button>
                ))}
                <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => command('position')}><MapPin size={15} /> Get position</button>
                <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => command('locate')}><Volume2 size={15} /> Beep</button>
                {d.position && <a className="btn btn-ghost btn-sm" target="_blank" rel="noreferrer" href={`https://www.google.com/maps?q=${d.position.lat},${d.position.lng}`}>Open map</a>}
              </div>

              <SubHead>Rider</SubHead>
              {data.rider ? (
                <>
                  <Field label="Name">{data.rider.name}</Field>
                  <Field label="Phone">{data.rider.phone}</Field>
                  <Field label="Since">{when(data.rider.since)} · {data.rider.receiptType === 'outright' ? 'Bought outright' : 'BNPL'}</Field>
                  <Field label="Rider app">{data.rider.appSignedIn ? <Chip tone="ok">Signed in</Chip> : <Chip>Not signed in</Chip>}</Field>
                  {canControl && data.rider.appSignedIn && <button className="btn btn-sm btn-ghost" style={{ marginTop: 6 }} disabled={!!busy} onClick={() => staffAction('sign-out')}>Sign rider out of the app</button>}
                </>
              ) : <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>No rider. The bike isn&apos;t on an issued receipt.</p>}

              <SubHead>Device</SubHead>
              <Field label="IMEI"><code>{d.imei}</code></Field>
              <Field label="Mode">{d.modeName}</Field>
              <Field label="Odometer">{d.odometerKm != null ? `${d.odometerKm.toFixed(1)} km` : null}</Field>
              <Field label="Position">{d.position ? `${d.position.lat.toFixed(5)}, ${d.position.lng.toFixed(5)} · ${ago(d.position.at)}${d.position.satellites ? ` · ${d.position.satellites} sats` : ''}` : null}</Field>
              <Field label="Signal">{d.signal != null ? `${d.signal} / 31` : null}</Field>
              <Field label="IoT battery">{d.iotVolts != null ? `${d.iotVolts} V` : null}</Field>
              <Field label="Speed limits">{d.speedLimits ? `${d.speedLimits.low} / ${d.speedLimits.medium} / ${d.speedLimits.high} km/h` : null}</Field>
              <Field label="Last alarm">{d.lastAlarm != null ? `Code ${d.lastAlarm} · ${ago(d.lastAlarmAt)}` : 'None'}</Field>
              <Field label="Fault code">{d.lastFault ? String(d.lastFault) : 'None'}</Field>
              <Field label="Firmware">{d.firmware}</Field>
              <Field label="SIM ICCID">{d.iccid}</Field>
              {canControl && <button className="btn btn-sm btn-ghost" style={{ marginTop: 6 }} disabled={!!busy} onClick={() => staffAction('detach')}>Remove device (faulty or replacing)</button>}

              <SubHead>Security</SubHead>
              <Field label="Alarm sound">{d.alarmOn ? 'On' : 'Off (rider’s choice)'}</Field>
              <Field label="Locks itself when parked">{d.autoLockMin == null ? 'Fleet default' : d.autoLockMin ? `After ${d.autoLockMin} min` : 'Off'}</Field>
              {data.alarms.map((a) => (
                <div key={a.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
                  <span>{ALARMS[a.code] ?? `Alarm ${a.code}`} {a.falseAlarm && <Chip>Rider: it was me</Chip>}</span><span style={{ fontSize: 12, color: 'var(--gray-400)', whiteSpace: 'nowrap' }}>{when(a.at)}</span>
                </div>
              ))}

              <SubHead>Commands</SubHead>
              {d.commands.length === 0 ? <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>None sent yet.</p> : d.commands.map((c) => (
                <div key={c.id} style={{ display: 'flex', gap: 12, padding: '9px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
                  <div style={{ width: 70, fontWeight: 600, textTransform: 'capitalize' }}>{c.kind}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <Chip tone={COMMAND_STATUS[c.status]?.tone}>{COMMAND_STATUS[c.status]?.label ?? c.status}</Chip>
                    <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 3 }}>{c.source === 'rider' ? 'Rider: ' : ''}{c.reason}{c.result ? ` · ${c.result}` : ''}</div>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--gray-400)', whiteSpace: 'nowrap' }}>{when(c.requestedAt)}</div>
                </div>
              ))}
            </>
          ) : (
            <div style={{ padding: 16, borderRadius: 10, background: 'var(--gray-50)', fontSize: 14 }}>
              No IoT device is fitted to this bike, so it can&apos;t be tracked or locked. Use <b>Fit a device</b> with its IMEI.
            </div>
          )}

          <SubHead>Battery and NFC cards</SubHead>
          <Field label="Battery on this bike">{data.battery ? `${data.battery.serial} · ${data.battery.soc ?? '—'}%` : 'Not on record'}</Field>
          {canControl && <FitBattery key={data.battery?.serial ?? 'none'} busy={!!busy} fit={(serial) => run('battery', () => opsPost(`bikes/${id}/battery`, { serial }), 'Battery saved.')} />}
          <Cards cards={data.cards} canControl={canControl} busy={!!busy}
            add={(number, label) => run('card', () => opsPost(`bikes/${id}/cards`, { number, label }), 'Card added.')}
            remove={(card) => run('card', () => opsPost(`cards/${card}/remove`), 'Card removed. It no longer works.')} />

          <SubHead>Service</SubHead>
          {data.due && <Field label="Next service"><Chip tone={data.due.status === 'due' ? 'bad' : data.due.status === 'soon' ? 'warn' : 'ok'}>{data.due.status === 'due' ? 'Due now' : data.due.status === 'soon' ? 'Soon' : 'Not due'}</Chip> at {data.due.nextKm.toLocaleString('en-NG')} km or {new Date(data.due.nextOn).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}</Field>}
          {data.check && <Field label="Rider’s last check">{Object.entries(data.check.items).filter(([, v]) => v === 'problem').map(([k]) => k).join(', ') || 'All fine'} · {ago(data.check.at)}</Field>}
          {data.services.map((x) => (
            <Field key={x.id} label={`${x.type[0].toUpperCase()}${x.type.slice(1)} · ${when(x.completedAt ?? x.scheduledAt ?? x.createdAt)}`}>{x.status === 'done' ? `${x.workDone ?? 'Done'}${x.cost != null ? ` · ${naira(x.cost)}` : ''}` : x.status}</Field>
          ))}

          <SubHead>Recent trips</SubHead>
          {data.trips.length === 0 ? <p style={{ fontSize: 14, color: 'var(--gray-500)' }}>No trips recorded.</p> : data.trips.map((t) => (
            <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
              <span>{t.fromLabel ?? 'Start'} → {t.endedAt ? (t.toLabel ?? 'End') : <i>riding</i>}</span>
              <span style={{ color: 'var(--gray-500)', fontVariantNumeric: 'tabular-nums' }}>{t.km.toFixed(1)} km · {t.minutes} min · {when(t.startedAt)}</span>
            </div>
          ))}

          {data.incidents.length > 0 && (
            <>
              <SubHead>Alarms & incidents</SubHead>
              {data.incidents.map((i) => (
                <div key={i.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '8px 0', borderBottom: '1px solid var(--gray-100)', fontSize: 14 }}>
                  <span>{i.title}</span><span style={{ whiteSpace: 'nowrap' }}><Chip tone={i.status === 'closed' ? 'muted' : i.severity === 'high' ? 'bad' : 'warn'}>{i.status.replace('_', ' ')}</Chip></span>
                </div>
              ))}
            </>
          )}
        </>
      )}
      {reason.node}
      {toast.node}
    </Drawer>
  );
}

/** Swaps keep this up to date; staff set it for a new bike or after changing the battery by hand. */
function FitBattery({ busy, fit }: { busy: boolean; fit: (serial: string) => Promise<boolean> }) {
  const [serial, setSerial] = useState('');
  return (
    <form style={{ display: 'flex', gap: 8, padding: '10px 0', flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (await fit(serial)) setSerial(''); }}>
      <input className="form-input" aria-label="Battery serial" placeholder="Battery serial (BT code)" value={serial} onChange={(e) => setSerial(e.target.value.toUpperCase().replace(/[^0-9A-Z_-]/g, '').slice(0, 64))} style={{ height: 34, flex: '1 1 220px' }} />
      <button className="btn btn-sm btn-outline" disabled={busy || serial.length < 4}>Set battery</button>
    </form>
  );
}

function Cards({ cards, canControl, busy, add, remove }: { cards: Detail['cards']; canControl: boolean; busy: boolean; add: (number: string, label: string) => Promise<boolean>; remove: (id: string) => void }) {
  const [number, setNumber] = useState('');
  const [label, setLabel] = useState('');
  return (
    <>
      {cards.map((c) => (
        <Field key={c.id} label={`Card: ${c.label}`}>
          ending {c.ending}{c.lastUsedAt ? ` · used ${ago(c.lastUsedAt)}` : ''}
          {canControl && <button className="btn btn-sm btn-ghost" style={{ marginLeft: 8 }} disabled={busy} onClick={() => remove(c.id)}>Remove</button>}
        </Field>
      ))}
      {canControl && (
        <form style={{ display: 'flex', gap: 8, padding: '10px 0', flexWrap: 'wrap' }} onSubmit={async (e) => { e.preventDefault(); if (await add(number, label)) { setNumber(''); setLabel(''); } }}>
          <input className="form-input" aria-label="NFC card number" placeholder="NFC card number" value={number} onChange={(e) => setNumber(e.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 16))} style={{ height: 34, flex: '1 1 150px' }} />
          <input className="form-input" aria-label="Card name" placeholder="Name, e.g. Spare" value={label} onChange={(e) => setLabel(e.target.value)} style={{ height: 34, flex: '1 1 110px' }} />
          <button className="btn btn-sm btn-outline" disabled={busy || number.length < 8}>Add card</button>
        </form>
      )}
      {canControl && <p style={{ fontSize: 12, color: 'var(--gray-500)' }}>The card unlocks this bike if its device has a card reader. It doesn’t start a swap: riders scan the QR code on the cabinet. An NFC reader app on a phone shows a new card’s number.</p>}
    </>
  );
}

function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: string }) {
  return (
    <div style={{ padding: '10px 12px', borderRadius: 10, border: '1px solid var(--gray-200)' }}>
      <div style={{ fontSize: 12, color: 'var(--gray-500)' }}>{label}</div>
      <div style={{ fontWeight: 650, fontSize: 16, marginTop: 2 }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 1 }}>{hint}</div>}
    </div>
  );
}

const STEP_ORDER = ['requested', 'waiting_to_stop', 'sent', 'acknowledged', 'confirmed'];
function Steps({ status }: { status: string }) {
  const at = STEP_ORDER.indexOf(status);
  const labels = ['Requested', 'Bike stopped', 'Sent', 'Acknowledged', 'Confirmed'];
  return (
    <div style={{ display: 'flex', gap: 4, marginTop: 10 }}>
      {labels.map((l, i) => (
        <div key={l} style={{ flex: 1 }}>
          <div style={{ height: 3, borderRadius: 999, background: i <= at ? 'var(--gray-900, #101828)' : 'var(--gray-200)', transition: 'background .3s' }} />
          <div style={{ fontSize: 11, color: i <= at ? 'var(--gray-700)' : 'var(--gray-400)', marginTop: 4 }}>{l}</div>
        </div>
      ))}
    </div>
  );
}

function FitDevice({ onClose }: { onClose: (ok: boolean) => void }) {
  const [f, setF] = useState({ chassis: '', imei: '', iccid: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true); setErr('');
    try { await opsPost('devices', f); onClose(true); }
    catch (e) { setErr((e as Error).message); }
    finally { setBusy(false); }
  }
  return (
    <div className="modal-overlay" onClick={() => onClose(false)}>
      <div className="modal-content" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header"><h3 style={{ fontWeight: 700 }}>Fit an IoT device</h3></div>
        <div className="modal-body">
          <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 12 }}>Links the Omni device to the bike&apos;s chassis. The rider signs in to the rider app with this chassis number.</p>
          {err && <div className="alert alert-danger" style={{ marginBottom: 10 }}>{err}</div>}
          <div className="form-group"><label className="form-label">Chassis number</label><input className="form-input" value={f.chassis} onChange={(e) => setF({ ...f, chassis: e.target.value.toUpperCase() })} placeholder="e.g. LDEV2611A0042" /></div>
          <div className="form-group"><label className="form-label">Device IMEI (15 digits)</label><input className="form-input" inputMode="numeric" value={f.imei} onChange={(e) => setF({ ...f, imei: e.target.value.replace(/\D/g, '').slice(0, 15) })} /></div>
          <div className="form-group"><label className="form-label">SIM ICCID (optional)</label><input className="form-input" value={f.iccid} onChange={(e) => setF({ ...f, iccid: e.target.value.trim() })} /></div>
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn btn-ghost" onClick={() => onClose(false)}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || f.imei.length !== 15 || !f.chassis} onClick={save}>{busy ? 'Saving…' : 'Fit device'}</button>
        </div>
      </div>
    </div>
  );
}
