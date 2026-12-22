'use client';
// Admin → Operations → Overview: fleet health at a glance, what needs a person, stations.
import OpsMap, { type OpsMapData } from './OpsMap';
import { ago, Chip, ErrorLine, Empty, Kpi, KpiRow, Panel, sevTone, useOps } from './shared';

type Overview = {
  kpis: { bikes: number; online: number; offline: number; locked: number; batteriesReady: number; batteriesCharging: number; batteriesQuarantined: number; swapsToday: number; swapsToFix: number; openIncidents: number; hazardsToReview: number };
  attention: { kind: 'hazard' | 'command' | 'incident'; id: string; severity: string; title: string; details?: string | null; at: string }[];
  cabinets: { id: string; code: string; name: string; online: boolean; lastSeenAt: string | null; ready: number; charging: number; empty: number; fault: number }[];
  map: OpsMapData;
};

export type OpsGo = (tab: 'ops-bikes' | 'ops-batteries' | 'ops-stations' | 'ops-hazards' | 'ops-swaps' | 'ops-incidents') => void;

export default function OpsOverview({ go }: { go: OpsGo }) {
  const { data, error } = useOps<Overview>('overview', 15_000);
  const k = data?.kpis;
  const n = (v: number | undefined) => (v == null ? '…' : v.toLocaleString('en-NG'));

  return (
    <div className="animate-fade-in">
      <ErrorLine text={error} />
      <KpiRow>
        <Kpi label="Bikes online" value={n(k?.online)} hint={k ? `of ${k.bikes} with a device` : ' '} onClick={() => go('ops-bikes')} />
        <Kpi label="Offline" value={n(k?.offline)} tone={k && k.offline > 0 ? 'warn' : undefined} hint="No signal for 5 min" onClick={() => go('ops-bikes')} />
        <Kpi label="Locked" value={n(k?.locked)} onClick={() => go('ops-bikes')} />
        <Kpi label="Batteries ready" value={n(k?.batteriesReady)} tone="ok" hint={k ? `${k.batteriesCharging} charging` : ' '} onClick={() => go('ops-batteries')} />
        <Kpi label="Quarantined" value={n(k?.batteriesQuarantined)} tone={k && k.batteriesQuarantined > 0 ? 'bad' : undefined} onClick={() => go('ops-batteries')} />
        <Kpi label="Swaps today" value={n(k?.swapsToday)} hint={k && k.swapsToFix > 0 ? `${k.swapsToFix} to sort out (7 days)` : 'None to sort out'} onClick={() => go('ops-swaps')} />
      </KpiRow>

      <Panel title="Live map" sub="Last known position of every bike with a device. Refreshes every 15 seconds." pad={false}>
        <OpsMap data={data?.map ?? null} />
      </Panel>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 20, alignItems: 'start' }}>
        <Panel title="Needs attention" sub="Newest first. Anything high is at the top." pad={false}
          right={<div style={{ display: 'flex', gap: 6 }}>
            <button className="btn btn-sm btn-outline" onClick={() => go('ops-hazards')}>Road reports{k?.hazardsToReview ? ` · ${k.hazardsToReview}` : ''}</button>
            <button className="btn btn-sm btn-outline" onClick={() => go('ops-incidents')}>Incidents{k?.openIncidents ? ` · ${k.openIncidents}` : ''}</button>
          </div>}>
          {!data ? <Empty title="Loading…" /> : data.attention.length === 0 ? (
            <Empty title="Nothing needs a person right now" body="New alarms, road reports and stuck swaps will show here." />
          ) : (
            <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
              {data.attention.map((a) => (
                <li key={`${a.kind}-${a.id}`}>
                  <button type="button" onClick={() => go(a.kind === 'hazard' ? 'ops-hazards' : a.kind === 'command' ? 'ops-bikes' : 'ops-incidents')}
                    style={{ display: 'flex', gap: 12, width: '100%', textAlign: 'left', padding: '12px 18px', background: 'none', border: 'none', borderBottom: '1px solid var(--gray-100, #F2F4F7)', cursor: 'pointer' }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, marginTop: 7, flexShrink: 0, background: a.severity === 'high' ? 'var(--danger, #B42318)' : a.severity === 'medium' ? 'var(--warning, #9A6400)' : 'var(--gray-300)' }} />
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontWeight: 550, fontSize: 14 }}>{a.title}</span>
                      {a.details && <span style={{ display: 'block', fontSize: 13, color: 'var(--gray-500)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.details}</span>}
                    </span>
                    <span style={{ fontSize: 12, color: 'var(--gray-400)', whiteSpace: 'nowrap' }}>{ago(a.at)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel title="Stations" sub="Doors by state, from each cabinet's last report." pad={false}
          right={<button className="btn btn-sm btn-outline" onClick={() => go('ops-stations')}>All stations</button>}>
          {!data ? <Empty title="Loading…" /> : data.cabinets.length === 0 ? (
            <Empty title="No stations yet" body="Add a cabinet under Stations. A test cabinet lets you try a full swap without hardware." />
          ) : data.cabinets.map((c) => {
            const total = c.ready + c.charging + c.empty + c.fault || 1;
            return (
              <button key={c.id} type="button" onClick={() => go('ops-stations')}
                style={{ display: 'block', width: '100%', textAlign: 'left', padding: '12px 18px', background: 'none', border: 'none', borderBottom: '1px solid var(--gray-100, #F2F4F7)', cursor: 'pointer' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span style={{ fontWeight: 550, fontSize: 14 }}>{c.name} <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>· {c.code}</span></span>
                  <Chip tone={c.online ? 'ok' : 'bad'} dot>{c.online ? 'Online' : `Offline · ${ago(c.lastSeenAt)}`}</Chip>
                </div>
                <div style={{ display: 'flex', height: 6, borderRadius: 999, overflow: 'hidden', marginTop: 8, background: 'var(--gray-100)' }}>
                  <span style={{ width: `${(c.ready / total) * 100}%`, background: 'var(--success, #1B7F4B)' }} />
                  <span style={{ width: `${(c.charging / total) * 100}%`, background: '#3B82F6' }} />
                  <span style={{ width: `${(c.fault / total) * 100}%`, background: 'var(--danger, #B42318)' }} />
                </div>
                <div style={{ display: 'flex', gap: 14, fontSize: 12, color: 'var(--gray-500)', marginTop: 6 }}>
                  <span>{c.ready} ready</span><span>{c.charging} charging</span><span>{c.empty} empty</span>{c.fault > 0 && <span style={{ color: 'var(--danger)' }}>{c.fault} out of service</span>}
                </div>
              </button>
            );
          })}
        </Panel>
      </div>
      {data && data.attention.some((a) => a.severity === 'high') && (
        <p style={{ fontSize: 12, color: 'var(--gray-500)' }}><Chip tone={sevTone('high')}>High</Chip> items open a work order automatically; close it from Incidents when sorted.</p>
      )}
    </div>
  );
}
