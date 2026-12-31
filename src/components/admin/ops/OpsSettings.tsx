'use client';
// Admin → Operations → Settings: swap prices by returned charge, battery safety limits,
// bike defaults sent to devices, the safe-lock rule and road-alert rules.
// Pricing: super + finance admins. Everything else: super admin.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ErrorLine, naira, opsPost, Panel, useOps, useToast } from './shared';

type Band = { minPercent: number; maxPercent: number; price: number | null };
type Settings = {
  pricing: { bands: Band[] };
  battery: { readyMinSoc: number; readyMaxTempC: number; readyMinSoh: number; quarantineTempC: number; quarantineSpreadMv: number; quarantineOnFlags: boolean; riderLowChargeWarn: number };
  bike: { standbyAutoLock: boolean; autoLockMin: number; autoPowerOff: 'default' | 'on' | 'off'; speedLimits: { low: number; medium: number; high: number }; heartbeatSec: number; statusWhileRidingSec: number; trackingSec: number; sensitivity: 1 | 2 | 3; lockButtonEnabled: boolean };
  lock: { stoppedForSec: number; expiresAfterMin: number };
  road: { rules: Record<string, { radiusM: number; hours: number }>; reportsPerHour: number };
  swap: { stepTimeoutSec: number; cardTap: boolean };
  service: { intervalKm: number; intervalDays: number; remindBeforeKm: number; remind: boolean; place: string };
};
type Key = keyof Settings;

const ROAD: Record<string, string> = { crash: 'Crash', obstruction: 'Obstruction', road_closed: 'Road closed', flooding: 'Flooding', other: 'Other' };

export default function OpsSettings({ canPricing, canAll }: { canPricing: boolean; canAll: boolean }) {
  const { data, error, reload } = useOps<Settings>('settings');
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState<Key | ''>('');
  const toast = useToast();
  useEffect(() => { if (data) setS(structuredClone(data)); }, [data]);

  const dirty = (k: Key) => !!s && !!data && JSON.stringify(s[k]) !== JSON.stringify(data[k]);
  async function save(k: Key) {
    if (!s) return;
    setSaving(k);
    try { await opsPost(`settings/${k}`, s[k]); toast.show('Saved. Applies from now.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
    finally { setSaving(''); }
  }
  const upd = <K extends Key>(k: K, v: Partial<Settings[K]>) => setS((p) => (p ? { ...p, [k]: { ...p[k], ...v } } : p));

  if (!s) return <div><ErrorLine text={error} /><Panel><p style={{ color: 'var(--gray-500)' }}>Loading…</p></Panel></div>;

  const actions = (k: Key, allowed: boolean) => allowed ? (
    <div style={{ display: 'flex', gap: 8 }}>
      {dirty(k) && <button className="btn btn-sm btn-ghost" onClick={() => data && setS({ ...s, [k]: structuredClone(data[k]) })}>Undo</button>}
      <button className="btn btn-sm btn-primary" disabled={!dirty(k) || saving === k} onClick={() => save(k)}>{saving === k ? 'Saving…' : 'Save'}</button>
    </div>
  ) : <span style={{ fontSize: 12, color: 'var(--gray-500)' }}>View only</span>;

  return (
    <div className="animate-fade-in" style={{ maxWidth: 980 }}>
      <ErrorLine text={error} />

      <Panel title="Swap prices" sub="Charged from the rider's wallet when the swap completes, by how much charge was left in the battery they returned. Blank means not charged yet (and flagged)." right={actions('pricing', canPricing)}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
          {s.pricing.bands.map((b, i) => (
            <div key={i} style={{ padding: 12, border: '1px solid var(--gray-200)', borderRadius: 10 }}>
              <div style={{ fontSize: 12, color: 'var(--gray-500)', marginBottom: 6 }}>{b.minPercent}–{b.maxPercent}% returned</div>
              <div style={{ position: 'relative' }}>
                <span style={{ position: 'absolute', left: 10, top: 8, color: 'var(--gray-500)' }}>₦</span>
                <input className="form-input" inputMode="numeric" disabled={!canPricing} value={b.price ?? ''} placeholder="Not set"
                  onChange={(e) => {
                    const v = e.target.value.replace(/[^\d]/g, '');
                    const bands = s.pricing.bands.map((x, j) => (j === i ? { ...x, price: v === '' ? null : Number(v) } : x));
                    upd('pricing', { bands });
                  }} style={{ paddingLeft: 24, height: 36 }} />
              </div>
              <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>{b.price != null ? naira(b.price) : 'Free for now'}</div>
            </div>
          ))}
        </div>
      </Panel>

      <Panel title="Battery safety" sub="A pack is only given to a rider when it meets all of these. Packs outside the limits are quarantined automatically." right={actions('battery', canAll)}>
        <Grid>
          <Num label="Ready at charge of at least" unit="%" v={s.battery.readyMinSoc} on={(v) => upd('battery', { readyMinSoc: v })} dis={!canAll} />
          <Num label="Ready below cell temperature" unit="°C" v={s.battery.readyMaxTempC} on={(v) => upd('battery', { readyMaxTempC: v })} dis={!canAll} />
          <Num label="Ready with health of at least" unit="%" v={s.battery.readyMinSoh} on={(v) => upd('battery', { readyMinSoh: v })} dis={!canAll} />
          <Num label="Quarantine at cell temperature" unit="°C" v={s.battery.quarantineTempC} on={(v) => upd('battery', { quarantineTempC: v })} dis={!canAll} />
          <Num label="Quarantine at cell spread over" unit="mV" v={s.battery.quarantineSpreadMv} on={(v) => upd('battery', { quarantineSpreadMv: v })} dis={!canAll} />
          <Num label="Warn rider below" unit="%" v={s.battery.riderLowChargeWarn} on={(v) => upd('battery', { riderLowChargeWarn: v })} dis={!canAll} />
        </Grid>
        <Check label="Quarantine on any BMS protection flag" v={s.battery.quarantineOnFlags} on={(v) => upd('battery', { quarantineOnFlags: v })} dis={!canAll} />
      </Panel>

      <Panel title="Bike defaults" sub="Sent to each bike's IoT device when it connects." right={actions('bike', canAll)}>
        <Grid>
          <Num label="Speed limit: low" unit="km/h" v={s.bike.speedLimits.low} on={(v) => upd('bike', { speedLimits: { ...s.bike.speedLimits, low: v } })} dis={!canAll} />
          <Num label="Speed limit: medium" unit="km/h" v={s.bike.speedLimits.medium} on={(v) => upd('bike', { speedLimits: { ...s.bike.speedLimits, medium: v } })} dis={!canAll} />
          <Num label="Speed limit: high" unit="km/h" v={s.bike.speedLimits.high} on={(v) => upd('bike', { speedLimits: { ...s.bike.speedLimits, high: v } })} dis={!canAll} />
          <Num label="Heartbeat" unit="s" v={s.bike.heartbeatSec} on={(v) => upd('bike', { heartbeatSec: v })} dis={!canAll} />
          <Num label="Status while riding" unit="s" v={s.bike.statusWhileRidingSec} on={(v) => upd('bike', { statusWhileRidingSec: v })} dis={!canAll} />
          <Num label="Position while riding" unit="s" v={s.bike.trackingSec} on={(v) => upd('bike', { trackingSec: v })} dis={!canAll} />
          <label style={{ fontSize: 13, color: 'var(--gray-600)' }}>Switch off by itself when idle
            <select className="form-select" disabled={!canAll} value={s.bike.autoPowerOff} onChange={(e) => upd('bike', { autoPowerOff: e.target.value as 'default' | 'on' | 'off' })} style={{ height: 36, marginTop: 4, width: '100%' }}>
              <option value="default">As the bike was made</option><option value="on">On (the bike decides when)</option><option value="off">Off</option>
            </select>
          </label>
          <Num label="Lock itself when parked for" unit="min" min={5} v={s.bike.autoLockMin} on={(v) => upd('bike', { autoLockMin: v })} dis={!canAll} />
          <label style={{ fontSize: 13, color: 'var(--gray-600)' }}>Movement alarm sensitivity
            <select className="form-select" disabled={!canAll} value={s.bike.sensitivity} onChange={(e) => upd('bike', { sensitivity: Number(e.target.value) as 1 | 2 | 3 })} style={{ height: 36, marginTop: 4, width: '100%' }}>
              <option value={1}>Low</option><option value={2}>Medium</option><option value={3}>High</option>
            </select>
          </label>
        </Grid>
        <Check label="Lock button on the bike works" v={s.bike.lockButtonEnabled} on={(v) => upd('bike', { lockButtonEnabled: v })} dis={!canAll} />
        <Check label={`Lock parked bikes by themselves after ${s.bike.autoLockMin} minutes (riders signed in to the app only; their own choice in the app wins)`} v={s.bike.standbyAutoLock} on={(v) => upd('bike', { standbyAutoLock: v })} dis={!canAll} />
      </Panel>

      <Panel title="Remote lock" sub="A lock is never sent to a moving bike. It waits until the bike has been still this long." right={actions('lock', canAll)}>
        <Grid>
          <Num label="Bike must be still for" unit="s" v={s.lock.stoppedForSec} min={30} on={(v) => upd('lock', { stoppedForSec: v })} dis={!canAll} />
          <Num label="Give up after" unit="min" v={s.lock.expiresAfterMin} on={(v) => upd('lock', { expiresAfterMin: v })} dis={!canAll} />
        </Grid>
      </Panel>

      <Panel title="Swaps" right={actions('swap', canAll)}>
        <Grid><Num label="Each step times out after" unit="s" v={s.swap.stepTimeoutSec} min={60} on={(v) => upd('swap', { stepTimeoutSec: v })} dis={!canAll} /></Grid>
        <Check label="Riders can tap a card on the cabinet to start a swap. Leave off: our Yunku cabinets take QR codes only" v={s.swap.cardTap} on={(v) => upd('swap', { cardTap: v })} dis={!canAll} />
      </Panel>

      <Panel title="Service" sub="When a bike is due a service: by distance or by time since the last one, whichever comes first. Riders see this in the app." right={actions('service', canAll)}>
        <Grid>
          <Num label="Every" unit="km" min={100} v={s.service.intervalKm} on={(v) => upd('service', { intervalKm: v })} dis={!canAll} />
          <Num label="Or every" unit="days" min={7} v={s.service.intervalDays} on={(v) => upd('service', { intervalDays: v })} dis={!canAll} />
          <Num label="Show as due soon within" unit="km" v={s.service.remindBeforeKm} on={(v) => upd('service', { remindBeforeKm: v })} dis={!canAll} />
          <label style={{ fontSize: 13, color: 'var(--gray-600)' }}>Where riders bring the bike
            <input className="form-input" disabled={!canAll} value={s.service.place} onChange={(e) => upd('service', { place: e.target.value })} placeholder="e.g. DandoEv depot, Yaba" style={{ height: 36, marginTop: 4, width: '100%' }} />
          </label>
        </Grid>
        <Check label="Send riders one reminder when their service is due" v={s.service.remind} on={(v) => upd('service', { remind: v })} dis={!canAll} />
      </Panel>

      <Panel title="Road alerts" sub="Default alert area and how long an approved report stays live. You can change both when approving." right={actions('road', canAll)}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
          {Object.entries(s.road.rules).map(([type, r]) => (
            <div key={type} style={{ padding: 12, border: '1px solid var(--gray-200)', borderRadius: 10 }}>
              <div style={{ fontWeight: 600, fontSize: 14, marginBottom: 8 }}>{ROAD[type] ?? type}</div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Num label="Radius" unit="m" v={r.radiusM} on={(v) => upd('road', { rules: { ...s.road.rules, [type]: { ...r, radiusM: v } } })} dis={!canAll} />
                <Num label="Live" unit="h" v={r.hours} on={(v) => upd('road', { rules: { ...s.road.rules, [type]: { ...r, hours: v } } })} dis={!canAll} />
              </div>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 12, maxWidth: 240 }}><Num label="Reports per rider per hour" v={s.road.reportsPerHour} on={(v) => upd('road', { reportsPerHour: v })} dis={!canAll} /></div>
      </Panel>
      {toast.node}
    </div>
  );
}

function Grid({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>{children}</div>;
}

function Num({ label, unit, v, on, dis, min = 0 }: { label: string; unit?: string; v: number; on: (v: number) => void; dis?: boolean; min?: number }) {
  return (
    <label style={{ fontSize: 13, color: 'var(--gray-600)', display: 'block', flex: 1 }}>{label}
      <div style={{ position: 'relative', marginTop: 4 }}>
        <input className="form-input" type="number" min={min} disabled={dis} value={Number.isFinite(v) ? v : ''} onChange={(e) => on(Number(e.target.value))} style={{ height: 36, paddingRight: unit ? 46 : undefined }} />
        {unit && <span style={{ position: 'absolute', right: 10, top: 8, fontSize: 13, color: 'var(--gray-400)' }}>{unit}</span>}
      </div>
    </label>
  );
}

function Check({ label, v, on, dis }: { label: string; v: boolean; on: (v: boolean) => void; dis?: boolean }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, marginTop: 12 }}>
      <input type="checkbox" checked={v} disabled={dis} onChange={(e) => on(e.target.checked)} /> {label}
    </label>
  );
}
