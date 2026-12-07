'use client';

import { useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Account = {
    id: string; name: string | null; accountNumber: string | null; balance: number | null; type: string | null; status: string | null;
    bankName: string | null; customerName: string | null; customerEmail: string | null;
    rider: { id: string; name: string; phone: string | null; loanId: string | null } | null;
};
type Data = { total: number; accounts: Account[]; checkedAt: string };

/** Admin → Bank accounts (Mono): every connected account with its balance, like Mono's dashboard. */
export default function MonoAccountsPanel({ onOpenApplication }: { onOpenApplication?: (loanId: string) => void }) {
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [tick, setTick] = useState(0);

    useEffect(() => {
        let live = true;
        fetch('/api/admin/mono-accounts', { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load.'); if (live) { setData(d.data); setError(null); } })
            .catch((e) => { if (live) setError(e.message); });
        return () => { live = false; };
    }, [tick]);

    const term = q.trim().toLowerCase();
    const rows = (data?.accounts ?? []).filter((a) => !term || [a.customerName, a.name, a.bankName, a.accountNumber, a.rider?.name, a.rider?.phone].some((v) => (v ?? '').toLowerCase().includes(term)));
    const totalBalance = rows.reduce((s, a) => s + (a.balance ?? 0), 0);

    return (
        <div className="animate-fade-in">
            <div className="flex items-end" style={{ gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 220 }}>
                    <span className="form-label">Search</span>
                    <input className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Customer, bank, account number, rider…" />
                </label>
                <button className="btn btn-outline" onClick={() => { setData(null); setTick((t) => t + 1); }}><RefreshCw size={16} /> Refresh from Mono</button>
            </div>

            {data && (
                <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 'var(--space-3)', marginBottom: '1rem' }}>
                    <div className="stat-card"><div className="stat-value" style={{ fontSize: 'var(--text-xl)' }}>{data.total}</div><div className="stat-label">Connected accounts</div></div>
                    <div className="stat-card"><div className="stat-value" style={{ fontSize: 'var(--text-xl)' }}>{rows.filter((a) => a.rider).length}</div><div className="stat-label">Linked to a DandoEv rider</div></div>
                    <div className="stat-card"><div className="stat-value" style={{ fontSize: 'var(--text-xl)' }}>{formatNaira(totalBalance)}</div><div className="stat-label">Total balance shown</div></div>
                </div>
            )}

            {error && <div className="alert alert-danger">{error}</div>}
            {!data && !error && <div style={{ color: 'var(--gray-500)', padding: '1rem' }}>Asking Mono…</div>}
            {data && (
                <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', overflowX: 'auto' }}>
                    <table className="table">
                        <thead><tr><th>Customer</th><th>DandoEv rider</th><th>Bank</th><th>Account type</th><th style={{ textAlign: 'right' }}>Balance</th><th>Status</th></tr></thead>
                        <tbody>
                            {rows.length === 0 && <tr><td colSpan={6} style={{ textAlign: 'center', color: 'var(--gray-500)', padding: '2rem' }}>No connected accounts.</td></tr>}
                            {rows.map((a) => (
                                <tr key={a.id}>
                                    <td style={{ fontWeight: 600 }}>{a.customerName || a.name || '—'}</td>
                                    <td>
                                        {a.rider ? (
                                            <span>{a.rider.name}{a.rider.phone ? <span style={{ color: 'var(--gray-500)' }}> · {a.rider.phone}</span> : null}
                                                {a.rider.loanId && onOpenApplication ? <button className="btn btn-ghost btn-sm" onClick={() => onOpenApplication(a.rider!.loanId!)}>Application</button> : null}
                                            </span>
                                        ) : <span style={{ color: 'var(--gray-400)' }}>Not matched</span>}
                                    </td>
                                    <td>{a.bankName ?? '—'}{a.accountNumber ? <span style={{ color: 'var(--gray-500)' }}> · {a.accountNumber}</span> : null}</td>
                                    <td>{a.type ?? '—'}</td>
                                    <td style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums', fontWeight: 600, color: (a.balance ?? 0) < 0 ? 'var(--danger)' : undefined }}>{a.balance != null ? formatNaira(a.balance) : '—'}</td>
                                    <td><span className={`badge badge-${(a.status ?? '').toLowerCase() === 'active' || (a.status ?? '').toLowerCase() === 'successful' ? 'success' : 'default'}`}>{a.status ?? '—'}</span></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            {data && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.5rem' }}>Balances as Mono last read them (checked {new Date(data.checkedAt).toLocaleTimeString('en-NG')}).</div>}
        </div>
    );
}
