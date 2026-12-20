'use client';

import { useEffect, useMemo, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Customer = { id: string; name: string; phone: string | null };
type Mandate = { id: string; provider?: string; status: string; readyToDebit: boolean; bankName: string | null; accountLast4: string | null; amountLimit: number; message: string | null; createdAt: string; loanId: string | null; customer: Customer };
type Check = { id: string; status: string; account: string | null; message: string | null; createdAt: string; loanId: string | null; customer: Customer };

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

const MANDATE: Record<string, { label: string; tone: string; hint: string }> = {
    ready: { label: 'On', tone: 'badge-success', hint: 'Payments can be taken from their bank.' },
    approved: { label: 'Approved', tone: 'badge-info', hint: 'Approved by the customer; their bank activates it within minutes to a day.' },
    initiated: { label: 'Not finished', tone: 'badge-warning', hint: 'The bank page (Paystack or Mono) was opened but the customer hasn’t approved yet.' },
    failed: { label: 'Failed', tone: 'badge-danger', hint: 'It couldn’t be started (reason below).' },
    rejected: { label: 'Rejected by bank', tone: 'badge-danger', hint: 'The bank didn’t approve it. The customer can try again.' },
    expired: { label: 'Expired', tone: 'badge-default', hint: 'Not approved in time. The customer can start again.' },
    cancelled: { label: 'Cancelled', tone: 'badge-default', hint: 'Cancelled.' },
};
const CHECK: Record<string, { label: string; tone: string }> = {
    completed: { label: 'Connected', tone: 'badge-success' },
    bank_linked: { label: 'Connected, reading statement', tone: 'badge-info' },
    link_started: { label: 'Started, not finished', tone: 'badge-warning' },
    failed: { label: 'Failed', tone: 'badge-danger' },
};

/** Admin → Bank accounts: every direct-debit set-up and bank-connection attempt, finished or not. */
export default function BankActivityPanel({ onOpenApplication }: { onOpenApplication?: (loanId: string) => void }) {
    const [data, setData] = useState<{ mandates: Mandate[]; checks: Check[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [tick, setTick] = useState(0);
    const [openCustomer, setOpenCustomer] = useState<string | null>(null);

    useEffect(() => {
        let live = true;
        fetch('/api/admin/bank-activity', { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load.'); if (live) { setData(d.data); setError(null); } })
            .catch((e) => { if (live) setError(e.message); });
        return () => { live = false; };
    }, [tick]);

    // Direct debits: one row per customer (their latest attempt), with all their attempts underneath.
    const byCustomer = useMemo(() => {
        const m = new Map<string, Mandate[]>();
        for (const x of data?.mandates ?? []) m.set(x.customer.id, [...(m.get(x.customer.id) ?? []), x]);
        return [...m.values()];
    }, [data]);

    const badge = (tone: string, label: string) => <span className={`badge ${tone}`}>{label}</span>;
    const link = (loanId: string | null, name: string) => loanId && onOpenApplication
        ? <button className="btn btn-sm btn-ghost" style={{ padding: 0, fontWeight: 600 }} onClick={(e) => { e.stopPropagation(); onOpenApplication(loanId); }}>{name}</button>
        : <strong>{name}</strong>;

    return (
        <div style={{ marginTop: '1.5rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '0.75rem' }}>
                <h3 style={{ fontWeight: 700 }}>Direct debit and bank connection attempts</h3>
                <button className="btn btn-sm btn-outline" onClick={() => { setData(null); setTick((t) => t + 1); }}><RefreshCw size={14} /> Refresh</button>
            </div>
            {error && <div className="alert alert-error" style={{ marginBottom: '1rem' }}>{error}</div>}
            {!data && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}

            {data && (
                <>
                    <div className="card card-elevated" style={{ padding: '1rem', marginBottom: '1rem', overflowX: 'auto' }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>Direct debit (pay automatically from bank)</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>Every customer who tried to set it up, with their latest result. Click a row to see all their attempts.</div>
                        <table className="table">
                            <thead><tr><th>Customer</th><th>Status</th><th>Bank</th><th>Attempts</th><th>Last try</th></tr></thead>
                            <tbody>
                                {byCustomer.map((list) => {
                                    const last = list[0];
                                    // A rider can have several bank accounts: show the best state and every working account.
                                    const working = list.filter((m) => m.status === 'ready' || m.status === 'approved');
                                    const main = list.find((m) => m.status === 'ready') ?? working[0] ?? last;
                                    const banks = (working.length ? working : [last]).map((m) => m.bankName ? `${m.bankName}${m.accountLast4 ? ` ••${m.accountLast4}` : ''}` : null).filter(Boolean);
                                    const s = MANDATE[main.status] ?? { label: main.status, tone: 'badge-default', hint: '' };
                                    const open = openCustomer === last.customer.id;
                                    return [
                                        <tr key={last.id} onClick={() => setOpenCustomer(open ? null : last.customer.id)} style={{ cursor: 'pointer' }}>
                                            <td>{open ? '▾' : '▸'} {link(last.loanId, last.customer.name)}{last.customer.phone ? <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{last.customer.phone}</div> : null}</td>
                                            <td>{badge(s.tone, s.label)}</td>
                                            <td>{banks.length ? banks.join(', ') : '—'}</td>
                                            <td>{list.length}</td>
                                            <td style={{ whiteSpace: 'nowrap' }}>{when(last.createdAt)}</td>
                                        </tr>,
                                        open && (
                                            <tr key={`${last.id}-open`} style={{ background: 'var(--gray-50)' }}>
                                                <td colSpan={5} style={{ fontSize: 'var(--text-sm)' }}>
                                                    <div style={{ color: 'var(--gray-600)', marginBottom: 6 }}>{s.hint}</div>
                                                    {list.map((m) => (
                                                        <div key={m.id} style={{ display: 'flex', gap: 10, flexWrap: 'wrap', padding: '3px 0' }}>
                                                            <span style={{ minWidth: 150, color: 'var(--gray-500)' }}>{when(m.createdAt)}</span>
                                                            {badge((MANDATE[m.status] ?? { tone: 'badge-default' }).tone, (MANDATE[m.status] ?? { label: m.status }).label)}
                                                            <span>{m.provider === 'paystack' ? 'Paystack' : 'Mono'}</span>
                                                            {m.bankName && <span>{m.bankName}{m.accountLast4 ? ` ••${m.accountLast4}` : ''}</span>}
                                                            {m.provider !== 'paystack' && <span>limit {formatNaira(m.amountLimit)}</span>}
                                                            {m.message && <span style={{ color: 'var(--danger, #b91c1c)' }}>{m.provider === 'paystack' ? 'Paystack' : 'Mono'}: {m.message}</span>}
                                                        </div>
                                                    ))}
                                                </td>
                                            </tr>
                                        ),
                                    ];
                                })}
                                {byCustomer.length === 0 && <tr><td colSpan={5} style={{ color: 'var(--gray-500)' }}>No one has tried to set up a direct debit yet.</td></tr>}
                            </tbody>
                        </table>
                    </div>

                    <div className="card card-elevated" style={{ padding: '1rem', overflowX: 'auto' }}>
                        <div style={{ fontWeight: 700, marginBottom: 4 }}>Bank connections for the affordability check</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>Every time a customer connected (or tried to connect) a bank so Mono could read their statement. Connected accounts also appear in the list above.</div>
                        <table className="table">
                            <thead><tr><th>Customer</th><th>Result</th><th>Account</th><th>Note</th><th>When</th></tr></thead>
                            <tbody>
                                {data.checks.map((c) => {
                                    const s = CHECK[c.status] ?? { label: c.status, tone: 'badge-default' };
                                    return (
                                        <tr key={c.id}>
                                            <td>{link(c.loanId, c.customer.name)}</td>
                                            <td>{badge(s.tone, s.label)}</td>
                                            <td>{c.account ?? '—'}</td>
                                            <td style={{ maxWidth: 380, fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{c.message || ''}</td>
                                            <td style={{ whiteSpace: 'nowrap' }}>{when(c.createdAt)}</td>
                                        </tr>
                                    );
                                })}
                                {data.checks.length === 0 && <tr><td colSpan={5} style={{ color: 'var(--gray-500)' }}>No bank connections yet.</td></tr>}
                            </tbody>
                        </table>
                    </div>
                </>
            )}
        </div>
    );
}
