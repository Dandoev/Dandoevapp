'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Kind = 'bnpl_payments' | 'outright' | 'bnpl';
type Col = { key: string; label: string; money?: boolean };
type Data = { columns: Col[]; rows: Record<string, string | number | null>[]; totals: Record<string, number> };

const TABS: { kind: Kind; label: string; hint: string }[] = [
    { kind: 'bnpl_payments', label: 'BNPL payments statement', hint: 'Every instalment paid on a BNPL plan.' },
    { kind: 'outright', label: 'Outright purchases', hint: 'Every bike paid for in full (including pre-orders).' },
    { kind: 'bnpl', label: 'BNPL plans', hint: 'Every approved plan, with its invoice, what has been paid and what is left.' },
];

const TOTAL_LABELS: Record<string, { label: string; money?: boolean }> = {
    payments: { label: 'Payments' }, paid: { label: 'Paid', money: true }, lateFees: { label: 'Late fees', money: true },
    orders: { label: 'Orders' }, bikes: { label: 'Bikes' }, total: { label: 'Total sales', money: true },
    plans: { label: 'Plans' }, financed: { label: 'Total repayable', money: true }, outstanding: { label: 'Outstanding', money: true },
};

/** Admin → Payments & Records: statement of BNPL payments, outright purchases and BNPL plans. */
export default function RecordsPanel() {
    const [kind, setKind] = useState<Kind>('bnpl_payments');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [q, setQ] = useState('');
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState<string | null>(null);

    const query = useCallback((extra = '') => {
        const p = new URLSearchParams({ type: kind });
        if (from) p.set('from', from);
        if (to) p.set('to', to);
        if (q.trim()) p.set('q', q.trim());
        return `/api/admin/records?${p.toString()}${extra}`;
    }, [kind, from, to, q]);

    useEffect(() => {
        const t = setTimeout(() => {
            setData(null);
            setError(null);
            fetch(query(), { credentials: 'same-origin' })
                .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load.'); setData(d.data); })
                .catch((e) => setError(e.message));
        }, 250); // wait for typing to pause
        return () => clearTimeout(t);
    }, [query]);

    const tab = TABS.find((t) => t.kind === kind)!;

    return (
        <div className="animate-fade-in">
            <div className="flex" style={{ gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                {TABS.map((t) => (
                    <button key={t.kind} className="btn btn-sm" onClick={() => setKind(t.kind)}
                        style={{ background: kind === t.kind ? 'var(--primary)' : 'var(--white)', color: kind === t.kind ? 'var(--white)' : 'var(--gray-700)', border: '1px solid var(--gray-200)' }}>
                        {t.label}
                    </button>
                ))}
            </div>
            <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>{tab.hint}</p>

            <div className="flex items-end" style={{ gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">From</span><input className="form-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">To</span><input className="form-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 200 }}><span className="form-label">Search</span><input className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rider, phone, bike, reference…" /></label>
                <a className="btn btn-primary" href={query('&format=csv')}><Download size={16} /> Download CSV</a>
            </div>

            {data && (
                <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 'var(--space-3)', marginBottom: '1rem' }}>
                    {Object.entries(data.totals).map(([k, v]) => (
                        <div key={k} className="stat-card">
                            <div className="stat-value" style={{ fontSize: 'var(--text-xl)' }}>{TOTAL_LABELS[k]?.money ? formatNaira(v) : v.toLocaleString('en-NG')}</div>
                            <div className="stat-label">{TOTAL_LABELS[k]?.label ?? k}</div>
                        </div>
                    ))}
                </div>
            )}

            {error && <div className="alert alert-danger">{error}</div>}
            {!data && !error && <div style={{ color: 'var(--gray-500)', padding: '1rem' }}>Loading…</div>}
            {data && (
                <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', overflowX: 'auto' }}>
                    <table className="table">
                        <thead><tr>{data.columns.map((c) => <th key={c.key} style={{ whiteSpace: 'nowrap' }}>{c.label}</th>)}</tr></thead>
                        <tbody>
                            {data.rows.length === 0 && <tr><td colSpan={data.columns.length} style={{ textAlign: 'center', color: 'var(--gray-500)', padding: '2rem' }}>Nothing for these dates.</td></tr>}
                            {data.rows.map((r, i) => (
                                <tr key={i}>
                                    {data.columns.map((c) => (
                                        <td key={c.key} style={{ whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                            {c.money && r[c.key] != null ? formatNaira(Number(r[c.key])) : (r[c.key] ?? '—')}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
