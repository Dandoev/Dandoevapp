'use client';

import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import UserAvatar from './UserAvatar';

type Payer = { name: string | null; bank: string | null; account: string | null; narration: string | null; method: string };
type Entry = {
    id: string; date: string; pot: string; type: string; details: string; moneyIn: number; moneyOut: number; balanceAfter: number;
    payer: Payer | null; fee: number | null; reference: string;
};
type Statement = {
    customer: { id: string; name: string; phone: string | null; email: string | null };
    balances: { main: number; locked: number };
    totals: { moneyIn: number; moneyOut: number; topUps: number };
    matches: boolean;
    entries: Entry[];
};

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });

/** Admin: one customer's wallet. Balances, and every movement in and out with who paid each top-up. */
export default function WalletDrawer({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
    const [data, setData] = useState<Statement | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        fetch(`/api/admin/users/${userId}/wallet`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load this wallet.'); setData(d.data); })
            .catch((e) => setError(e.message));
    }, [userId, version]);

    const stat = (label: string, value: string, tone?: string) => (
        <div className="stat-card" style={{ padding: 'var(--space-4)' }}>
            <div className="stat-value" style={{ fontSize: 'var(--text-xl)', color: tone }}>{value}</div>
            <div className="stat-label">{label}</div>
        </div>
    );

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(860px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--white)', padding: 'var(--space-6)', boxShadow: '-8px 0 30px rgba(0,0,0,0.12)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1.25rem', gap: '1rem' }}>
                    <div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Wallet</div>
                        <h2 className="flex items-center" style={{ gap: 10, fontSize: 'var(--text-xl)', fontWeight: 800 }}><UserAvatar userId={userId} name={name} size={40} />{data?.customer.name ?? (name || 'Customer')}</h2>
                        {data?.customer.phone && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginTop: 4 }}>{data.customer.phone}{data.customer.email ? ` · ${data.customer.email}` : ''}</div>}
                    </div>
                    <div className="flex" style={{ gap: 8 }}>
                        <a className="btn btn-outline btn-sm" href={`/api/admin/users/${userId}/wallet?format=csv`}><Download size={14} /> Download CSV</a>
                        <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                    </div>
                </div>

                {error && <div className="badge badge-danger" style={{ padding: '0.75rem 1rem' }}>{error}</div>}
                {!data && !error && <div style={{ color: 'var(--gray-500)' }}>Loading the wallet… (asking Paystack who paid older top-ups can take a few seconds)</div>}

                {data && (
                    <>
                        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 'var(--space-3)', marginBottom: '1rem' }}>
                            {stat('Main wallet balance', formatNaira(data.balances.main))}
                            {stat('Locked savings', formatNaira(data.balances.locked))}
                            {stat(`Money in (${data.totals.topUps} top-up${data.totals.topUps === 1 ? '' : 's'})`, formatNaira(data.totals.moneyIn), 'var(--success)')}
                            {stat('Money out', formatNaira(data.totals.moneyOut), 'var(--danger)')}
                        </div>
                        <PayOutBox userId={userId} onPaid={() => setVersion((v) => v + 1)} />

                        {!data.matches && (
                            <div className="badge badge-warning" style={{ padding: '0.6rem 1rem', marginBottom: '1rem', whiteSpace: 'normal' }}>
                                The wallet balance doesn&apos;t equal the movements below. Some money may have been moved without a record: check with the developer.
                            </div>
                        )}

                        <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                            <table className="table">
                                <thead>
                                    <tr><th>Date</th><th>What</th><th>Paid by / details</th><th style={{ textAlign: 'right' }}>In</th><th style={{ textAlign: 'right' }}>Out</th><th style={{ textAlign: 'right' }}>Balance</th></tr>
                                </thead>
                                <tbody>
                                    {data.entries.length === 0 && <tr><td colSpan={6} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>No money has gone in or out of this wallet yet.</td></tr>}
                                    {data.entries.map((e) => (
                                        <tr key={e.id}>
                                            <td style={{ whiteSpace: 'nowrap', fontSize: 'var(--text-sm)' }}>{when(e.date)}</td>
                                            <td>
                                                <div style={{ fontWeight: 600 }}>{e.type}</div>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{e.pot}</div>
                                            </td>
                                            <td style={{ fontSize: 'var(--text-sm)' }}>
                                                {e.payer ? (
                                                    <>
                                                        <div style={{ fontWeight: 600 }}>{e.payer.name ?? 'Payer not reported'}</div>
                                                        <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>
                                                            {[e.payer.method, e.payer.bank, e.payer.account].filter(Boolean).join(' · ')}
                                                            {e.payer.narration ? ` · “${e.payer.narration}”` : ''}
                                                            {e.fee !== null ? ` · Paystack fee ${formatNaira(e.fee)}` : ''}
                                                        </div>
                                                    </>
                                                ) : <div style={{ color: 'var(--gray-600)' }}>{e.details}</div>}
                                                <div style={{ color: 'var(--gray-400)', fontSize: 'var(--text-xs)', fontFamily: 'monospace' }}>{e.reference}</div>
                                            </td>
                                            <td style={{ textAlign: 'right', color: 'var(--success)', fontWeight: 600 }}>{e.moneyIn ? formatNaira(e.moneyIn) : ''}</td>
                                            <td style={{ textAlign: 'right', color: 'var(--danger)', fontWeight: 600 }}>{e.moneyOut ? formatNaira(e.moneyOut) : ''}</td>
                                            <td style={{ textAlign: 'right' }}>{formatNaira(e.balanceAfter)}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}

type PayoutInfo = { available: number; min: number; bank: { bankName: string; accountLast4: string; accountName: string | null; fromMono: boolean } | null; planInProgress: string | null };

/** Send wallet money to the customer's saved (connected) bank account. Super admin and finance admin. */
function PayOutBox({ userId, onPaid }: { userId: string; onPaid: () => void }) {
    const [info, setInfo] = useState<PayoutInfo | null>(null);
    const [denied, setDenied] = useState(false);
    const [open, setOpen] = useState(false);
    const [amount, setAmount] = useState('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
    const [version, setVersion] = useState(0);

    useEffect(() => {
        fetch(`/api/admin/users/${userId}/payout`, { credentials: 'same-origin' })
            .then(async (r) => { if (r.status === 403) { setDenied(true); return; } const d = await r.json(); if (r.ok) setInfo(d.data); })
            .catch(() => null);
    }, [userId, version]);

    if (denied || !info) return null;
    const n = Number(amount);
    const send = async () => {
        if (!info.bank) return;
        const warn = info.planInProgress ? `\n\nThis customer has a plan in progress (${info.planInProgress.replace(/_/g, ' ')}): wallet money is used for their payments.` : '';
        if (!confirm(`Send ${formatNaira(n)} from the wallet to ${info.bank.bankName} ••${info.bank.accountLast4} (${info.bank.accountName ?? 'customer'})?${warn}`)) return;
        setBusy(true); setMsg(null);
        try {
            const r = await fetch(`/api/admin/users/${userId}/payout`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: n, reason }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'The payout failed.');
            setMsg({ ok: true, text: d.message || 'Sent.' });
            setAmount(''); setReason(''); setOpen(false);
            setVersion((v) => v + 1);
            onPaid();
        } catch (e) {
            setMsg({ ok: false, text: (e as Error).message });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem' }}>
            <div className="flex items-center justify-between" style={{ gap: '1rem', flexWrap: 'wrap' }}>
                <div style={{ fontSize: 'var(--text-sm)' }}>
                    <strong>Pay to their bank</strong>
                    <div style={{ color: 'var(--gray-500)' }}>
                        {info.bank
                            ? <>{info.bank.bankName} ••{info.bank.accountLast4}{info.bank.accountName ? ` · ${info.bank.accountName}` : ''} · {info.bank.fromMono ? 'connected with Mono' : 'typed in by the customer'}</>
                            : 'No bank account saved. The customer needs to connect or add one in the app.'}
                    </div>
                </div>
                {info.bank && !open && <button className="btn btn-primary btn-sm" disabled={info.available < info.min} onClick={() => { setOpen(true); setMsg(null); }}>Pay out</button>}
            </div>
            {info.bank && info.available < info.min && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: 6 }}>The wallet has {formatNaira(info.available)}: nothing to pay out.</div>}
            {open && info.bank && (
                <div className="flex" style={{ gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap', alignItems: 'flex-end' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)' }}>
                        Amount (₦, up to {formatNaira(info.available)})
                        <input className="form-input" type="number" min={info.min} max={info.available} value={amount} onChange={(e) => setAmount(e.target.value)} style={{ width: 160 }} />
                    </label>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setAmount(String(info.available))}>All</button>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-xs)', flex: 1, minWidth: 200 }}>
                        Reason (kept in the audit log)
                        <input className="form-input" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Refund of extra top-up" />
                    </label>
                    <button className="btn btn-primary btn-sm" disabled={busy || !(n >= info.min && n <= info.available) || reason.trim().length < 3} onClick={send}>{busy ? 'Sending…' : 'Send'}</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button>
                </div>
            )}
            {info.planInProgress && open && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--warning, #b45309)', marginTop: 6 }}>This customer has a plan in progress: wallet money is used for their payments.</div>}
            {msg && <div style={{ fontSize: 'var(--text-sm)', marginTop: 8, color: msg.ok ? 'var(--success)' : 'var(--danger)' }}>{msg.text}</div>}
        </div>
    );
}
