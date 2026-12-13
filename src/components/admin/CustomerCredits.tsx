'use client';

import { useEffect, useState } from 'react';
import { Gift } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

const KINDS: Record<string, string> = { bonus: 'Bonus', refund: 'Refund', compensation: 'Compensation (complaint)', top_up: 'Goodwill top-up' };
const GROUPS: Record<string, string> = { all: 'All customers', running_plan: 'Customers with a running plan', verified: 'Verified customers (BVN checked)' };

type Batch = {
  id: string; kind: string; amount: number; reason: string; message: string | null;
  target: { type: 'user'; userId: string; name: string } | { type: 'group'; group: string };
  sendOn: string | null; status: string; createdByName: string; createdAt: string; sentAt: string | null; paidCount: number; paidTotal: number; error: string | null;
};

const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

/**
 * Give money from DandoEV (bonus, refund, compensation, goodwill top-up) to one customer
 * or a group, now or on a date. It goes into their main wallet, marked "From DandoEV".
 */
export function GiveMoneyForm({ userId, name, onDone }: { userId?: string; name?: string; onDone?: () => void }) {
  const forGroup = !userId;
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('bonus');
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const [later, setLater] = useState(false);
  const [sendOn, setSendOn] = useState('');
  const [group, setGroup] = useState('running_plan');
  const [groupCount, setGroupCount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!forGroup || !open) return;
    let live = true;
    fetch(`/api/admin/money/credits?preview=${group}`)
      .then((r) => r.json()).then((d) => { if (live) setGroupCount(d?.data?.count ?? null); })
      .catch(() => null);
    return () => { live = false; };
  }, [forGroup, open, group]);

  const n = Number(amount);
  const ok = n > 0 && reason.trim().length >= 3 && (!later || sendOn >= today());
  const who = forGroup ? `${GROUPS[group]}${groupCount !== null ? ` (${groupCount})` : ''}` : name || 'this customer';

  const submit = async () => {
    const total = forGroup && groupCount !== null ? ` — ${formatNaira(n * groupCount)} in all` : '';
    if (!confirm(`${KINDS[kind]}: ${formatNaira(n)}${forGroup ? ' each' : ''} to ${who}${total}${later ? `, on ${sendOn}` : ', now'}?\n\nIt goes into their wallet as money from DandoEV.`)) return;
    setBusy(true); setMsg(null);
    try {
      const r = await fetch('/api/admin/money/credits', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, amount: n, reason, message: message || null, sendOn: later ? sendOn : null, ...(forGroup ? { group } : { userId }) }),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'It did not go through.');
      setMsg({ ok: true, text: d.message || 'Done.' });
      setAmount(''); setReason(''); setMessage(''); setLater(false); setSendOn(''); setOpen(false);
      onDone?.();
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', color: 'var(--gray-600)' };

  return (
    <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem' }}>
      <div className="flex items-center justify-between" style={{ gap: '1rem', flexWrap: 'wrap' }}>
        <div style={{ fontSize: 'var(--text-sm)' }}>
          <strong className="flex items-center" style={{ gap: 6 }}><Gift size={16} /> {forGroup ? 'Send money to many customers' : 'Give money from DandoEV'}</strong>
          <div style={{ color: 'var(--gray-500)' }}>
            Bonus, refund, compensation after a complaint, or a goodwill top-up. It goes into {forGroup ? 'each customer\'s' : 'their'} wallet, marked as from DandoEV. Bonuses and goodwill top-ups pay instalments only (they can't be withdrawn); refunds and compensation can be withdrawn. Locked savings are never touched.
          </div>
        </div>
        {!open && <button className="btn btn-primary btn-sm" onClick={() => { setOpen(true); setMsg(null); }}>{forGroup ? 'Send to a group' : 'Give money'}</button>}
      </div>

      {open && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.6rem', marginTop: '0.75rem', alignItems: 'end' }}>
          {forGroup && (
            <label style={label}>Who
              <select className="form-input" value={group} onChange={(e) => { setGroup(e.target.value); setGroupCount(null); }}>
                {Object.entries(GROUPS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          )}
          <label style={label}>What for
            <select className="form-input" value={kind} onChange={(e) => setKind(e.target.value)}>
              {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label style={label}>Amount (₦){forGroup ? ' each' : ''}
            <input className="form-input" type="number" min={1} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </label>
          <label style={label}>When
            <select className="form-input" value={later ? 'later' : 'now'} onChange={(e) => setLater(e.target.value === 'later')}>
              <option value="now">Now</option>
              <option value="later">On a date</option>
            </select>
          </label>
          {later && (
            <label style={label}>Date
              <input className="form-input" type="date" min={today()} value={sendOn} onChange={(e) => setSendOn(e.target.value)} />
            </label>
          )}
          <label style={{ ...label, gridColumn: '1 / -1' }}>Reason (for staff; kept in the audit log)
            <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Complaint 14 Dec: bike delivered late, agreed ₦5,000" />
          </label>
          <label style={{ ...label, gridColumn: '1 / -1' }}>Message to the customer (optional)
            <input className="form-input" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="e.g. Sorry about the late delivery. We've added ₦5,000 to your wallet." />
          </label>
          <div className="flex" style={{ gap: 8, gridColumn: '1 / -1' }}>
            <button className="btn btn-primary btn-sm" disabled={busy || !ok} onClick={submit}>{busy ? 'Sending…' : later ? 'Set for that date' : 'Send now'}</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
            {forGroup && n > 0 && groupCount !== null && <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)', alignSelf: 'center' }}>{groupCount} customers × {formatNaira(n)} = <strong>{formatNaira(n * groupCount)}</strong></span>}
          </div>
        </div>
      )}
      {msg && <div style={{ fontSize: 'var(--text-sm)', marginTop: 8, color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</div>}
    </div>
  );
}

/** Money in & out: send to a group, dated payments waiting (cancel), and every payment DandoEV has made. */
export function CustomerCreditsPanel() {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    let live = true;
    fetch('/api/admin/money/credits').then((r) => r.json()).then((d) => { if (live) setBatches(d?.data?.batches ?? []); }).catch(() => { if (live) setBatches([]); });
    return () => { live = false; };
  }, [version]);

  const cancel = async (b: Batch) => {
    if (!confirm(`Cancel the ${KINDS[b.kind]?.toLowerCase()} of ${formatNaira(b.amount)} set for ${b.sendOn}?`)) return;
    const r = await fetch(`/api/admin/money/credits/${b.id}`, { method: 'DELETE' });
    if (!r.ok) alert((await r.json().catch(() => ({}))).error || 'Could not cancel.');
    setVersion((v) => v + 1);
  };

  const waiting = (batches ?? []).filter((b) => b.status === 'scheduled');
  const done = (batches ?? []).filter((b) => b.status !== 'scheduled');
  const target = (b: Batch) => (b.target.type === 'user' ? b.target.name : GROUPS[b.target.group] ?? b.target.group);

  return (
    <div style={{ marginBottom: '1.5rem' }}>
      <GiveMoneyForm onDone={() => setVersion((v) => v + 1)} />
      {waiting.length > 0 && (
        <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem' }}>
          <h3 style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Waiting for their date ({waiting.length})</h3>
          {waiting.map((b) => (
            <div key={b.id} className="flex items-center justify-between" style={{ gap: '1rem', padding: '0.4rem 0', borderTop: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
              <span><strong>{b.sendOn}</strong> · {KINDS[b.kind]} · {formatNaira(b.amount)}{b.target.type === 'group' ? ' each' : ''} → {target(b)} · <span style={{ color: 'var(--gray-500)' }}>{b.reason} (by {b.createdByName})</span></span>
              <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => cancel(b)}>Cancel</button>
            </div>
          ))}
        </div>
      )}
      {done.length > 0 && (
        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
          <table className="table">
            <thead><tr><th>When</th><th>What</th><th>To</th><th>Paid</th><th>Reason</th><th>By</th></tr></thead>
            <tbody>
              {done.slice(0, 50).map((b) => (
                <tr key={b.id}>
                  <td style={{ whiteSpace: 'nowrap' }}>{when(b.sentAt ?? b.createdAt)}</td>
                  <td>{KINDS[b.kind]} · {formatNaira(b.amount)}{b.target.type === 'group' ? ' each' : ''}</td>
                  <td>{target(b)}</td>
                  <td>{b.status === 'sent' ? `${b.paidCount} · ${formatNaira(b.paidTotal)}` : b.status === 'cancelled' ? 'Cancelled' : b.status === 'failed' ? `Failed: ${b.error ?? ''}` : 'Sending…'}</td>
                  <td style={{ maxWidth: 280 }}>{b.reason}</td>
                  <td>{b.createdByName}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Wallet panel: what DandoEV has given this customer so far. */
export function ReceivedFromDandoEV({ userId, version }: { userId: string; version: number }) {
  const [data, setData] = useState<{ total: number; items: { amount: number; details: string | null; at: string }[] } | null>(null);
  useEffect(() => {
    let live = true;
    fetch(`/api/admin/users/${userId}/credits`).then((r) => r.json()).then((d) => { if (live) setData(d?.data ?? null); }).catch(() => null);
    return () => { live = false; };
  }, [userId, version]);
  if (!data || data.total <= 0) return null;
  return (
    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)', marginBottom: '1rem' }}>
      Received from DandoEV so far: <strong>{formatNaira(data.total)}</strong> ({data.items.length} payment{data.items.length === 1 ? '' : 's'}). The rest of the wallet is the customer&apos;s own money.
    </div>
  );
}
