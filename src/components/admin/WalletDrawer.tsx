'use client';

import { useEffect, useState } from 'react';
import { Download, X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import UserAvatar from './UserAvatar';
import { GiveMoneyForm, ReceivedFromDandoEV } from './CustomerCredits';

type Payer = { name: string | null; bank: string | null; account: string | null; narration: string | null; method: string };
type Entry = {
    id: string; date: string; pot: string; type: string; details: string; moneyIn: number; moneyOut: number; balanceAfter: number;
    payer: Payer | null; fee: number | null; reference: string;
};
type Statement = {
    customer: { id: string; name: string; phone: string | null; email: string | null };
    balances: { shown: number; owed: { payments: number; savings: number; total: number }; main: number; locked: number };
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
                            {data.balances.owed.total > 0 && stat('Owed now', formatNaira(data.balances.owed.total), 'var(--danger)')}
                            {data.balances.owed.total > 0 && stat('Balance the customer sees', formatNaira(data.balances.shown), data.balances.shown < 0 ? 'var(--danger)' : undefined)}
                            {stat('Locked savings', formatNaira(data.balances.locked))}
                            {stat(`Money in (${data.totals.topUps} top-up${data.totals.topUps === 1 ? '' : 's'})`, formatNaira(data.totals.moneyIn), 'var(--success)')}
                            {stat('Money out', formatNaira(data.totals.moneyOut), 'var(--danger)')}
                        </div>
                        <ReceivedFromDandoEV userId={userId} version={version} />
                        <GiveMoneyForm userId={userId} name={data.customer.name} onDone={() => setVersion((v) => v + 1)} />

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

