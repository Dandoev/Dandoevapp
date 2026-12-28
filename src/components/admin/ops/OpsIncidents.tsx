'use client';
// Admin → Operations → Incidents: work orders opened by alarms, quarantines, offline
// cabinets, stuck swaps and failed payments. Take one on, then close it.
import { useState } from 'react';
import { ago, Chip, Empty, ErrorLine, Filters, opsPost, Panel, sevTone, useOps, useToast, when } from './shared';

type Incident = { id: string; severity: string; kind: string; title: string; details: string | null; assetType: string | null; status: string; assignee: string | null; dueAt: string | null; createdAt: string; closedAt: string | null };

const KIND: Record<string, string> = {
  bike_alarm: 'Bike alarm', battery_quarantine: 'Battery', cabinet_offline: 'Cabinet offline', cabinet_alarm: 'Cabinet alarm', door_fault: 'Door fault',
  swap_incomplete: 'Swap', payment_failed: 'Payment', fault_code: 'Controller fault', price_not_set: 'Pricing', geofence: 'Geofence', rider_emergency: 'Rider emergency', rider_fault: 'Fault report',
};

export default function OpsIncidents({ go }: { go: (tab: 'ops-bikes' | 'ops-batteries' | 'ops-stations' | 'ops-swaps' | 'ops-service') => void }) {
  const [status, setStatus] = useState<'open' | 'closed'>('open');
  const { data, error, reload } = useOps<Incident[]>(`incidents?status=${status}`, 20_000);
  const toast = useToast();
  const [busy, setBusy] = useState('');
  const high = data?.filter((i) => i.severity === 'high').length ?? 0;

  async function act(i: Incident, action: 'start' | 'close') {
    setBusy(i.id);
    try { await opsPost(`incidents/${i.id}`, { action }); toast.show(action === 'close' ? 'Closed.' : 'Assigned to you.'); await reload(true); }
    catch (e) { toast.show((e as Error).message, false); }
    finally { setBusy(''); }
  }

  const goAsset = (i: Incident) => {
    if (i.kind === 'rider_fault') go('ops-service');
    else if (i.assetType === 'bike') go('ops-bikes');
    else if (i.assetType === 'battery') go('ops-batteries');
    else if (i.assetType === 'cabinet') go('ops-stations');
    else if (i.assetType === 'swap') go('ops-swaps');
  };

  return (
    <div className="animate-fade-in">
      <ErrorLine text={error} />
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10, flexWrap: 'wrap' }}>
        <Filters value={status} onChange={setStatus} options={[{ id: 'open', label: 'Open' }, { id: 'closed', label: 'Closed' }]} />
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          {status === 'open' && high > 0 && <Chip tone="bad" dot>{high} high priority</Chip>}
          <a className="btn btn-sm btn-outline" href={`/api/admin/ops/export/incidents?status=${status}`}>Export CSV</a>
        </div>
      </div>
      <Panel pad={false}>
        {!data && !error && <Empty title="Loading…" />}
        {data && data.length === 0 && <Empty title={status === 'open' ? 'All clear' : 'Nothing closed yet'} body="Alarms, quarantined packs, offline cabinets and swaps that didn't finish open a work order here." />}
        {data?.map((i) => (
          <div key={i.id} style={{ display: 'flex', gap: 14, padding: '14px 18px', borderBottom: '1px solid var(--gray-100)', alignItems: 'flex-start' }}>
            <span style={{ width: 8, height: 8, borderRadius: 999, marginTop: 7, flexShrink: 0, background: i.severity === 'high' ? 'var(--danger)' : i.severity === 'medium' ? 'var(--warning)' : 'var(--gray-300)' }} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 600, fontSize: 14 }}>{i.title}</span>
                <Chip tone={sevTone(i.severity)}>{i.severity}</Chip>
                <Chip>{KIND[i.kind] ?? i.kind}</Chip>
                {i.status === 'in_progress' && <Chip tone="info">In progress</Chip>}
              </div>
              {i.details && <div style={{ fontSize: 13, color: 'var(--gray-600)', marginTop: 3 }}>{i.details}</div>}
              <div style={{ fontSize: 12, color: 'var(--gray-400)', marginTop: 4 }}>
                Opened {ago(i.createdAt)} · {when(i.createdAt)}{i.closedAt ? ` · closed ${when(i.closedAt)}` : ''}
              </div>
            </div>
            <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
              {i.assetType && <button className="btn btn-sm btn-ghost" onClick={() => goAsset(i)}>View</button>}
              {i.status === 'open' && <button className="btn btn-sm btn-outline" disabled={busy === i.id} onClick={() => act(i, 'start')}>Take it</button>}
              {i.status !== 'closed' && <button className="btn btn-sm btn-primary" disabled={busy === i.id} onClick={() => act(i, 'close')}>Close</button>}
            </div>
          </div>
        ))}
      </Panel>
      {toast.node}
    </div>
  );
}
