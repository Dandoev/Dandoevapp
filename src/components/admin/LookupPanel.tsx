'use client';

import { Fragment, useEffect, useState } from 'react';
import { Download, Search } from 'lucide-react';
import { LOOKUP_LABEL, LOOKUP_TYPES, type LookupRow, type LookupType } from '@/lib/lookup-types';
import LookupModal, { StatusBadge } from './LookupModal';

type Data = { rows: LookupRow[]; counts: Partial<Record<LookupType, number>>; total: number; limit: number };

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-NG', { hour: 'numeric', minute: '2-digit' });
/** A spreadsheet runs a cell that starts with = + - @ as a formula: a quote in front stops it. */
const cell = (v: string | null) => { const s = v ?? ''; return `"${(/^[=+\-@\t\r]/.test(s) ? `'${s}` : s).replace(/"/g, '""')}"`; };

/** Admin → Lookup (super admin): check a company, person, account or ID with Mono, and see past checks. */
export default function LookupPanel() {
    const [type, setType] = useState<LookupType | ''>('');
    const [days, setDays] = useState('30');
    const [source, setSource] = useState('');
    const [typed, setTyped] = useState('');
    const [q, setQ] = useState('');
    const [tick, setTick] = useState(0);
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [modal, setModal] = useState<{ open?: string } | null>(null);

    useEffect(() => { const t = setTimeout(() => setQ(typed.trim()), 350); return () => clearTimeout(t); }, [typed]);
    useEffect(() => {
        let live = true;
        fetch(`/api/admin/lookups?${new URLSearchParams({ type, days, source, q })}`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load the lookups.'); if (live) { setData(d.data); setError(null); } })
            .catch((e) => { if (live) setError(e.message); });
        return () => { live = false; };
    }, [type, days, source, q, tick]);

    const rows = data?.rows ?? [];
    const all = Object.values(data?.counts ?? {}).reduce((s, n) => s + n, 0);

    const exportCsv = () => {
        const lines = [['Name', 'Type', 'Number', 'Details', 'Status', 'Run by', 'Time'], ...rows.map((r) => [r.name, LOOKUP_LABEL[r.type], r.number, r.summary, r.status, r.by, r.createdAt])];
        const url = URL.createObjectURL(new Blob(['\ufeff' + lines.map((l) => l.map(cell).join(',')).join('\r\n')], { type: 'text/csv' }));
        const a = document.createElement('a');
        a.href = url; a.download = `lookups-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    return (
        <div className="animate-fade-in">
            <div className="flex items-center" style={{ gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <div style={{ position: 'relative', flex: 1, minWidth: 220 }}>
                    <Search size={16} style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', color: 'var(--gray-500)' }} />
                    <input className="form-input" style={{ paddingLeft: 40 }} value={typed} onChange={(e) => setTyped(e.target.value)} aria-label="Search lookups" placeholder="Search by name, full number or last 4 digits" />
                </div>
                <button className="btn btn-ghost" onClick={exportCsv} disabled={!rows.length}><Download size={16} /> Export</button>
                <button className="btn btn-primary" onClick={() => setModal({})}><Search size={16} /> Initiate lookup</button>
            </div>

            <div className="flex" style={{ gap: 4, overflowX: 'auto', marginBottom: '0.75rem' }}>
                {(['', ...LOOKUP_TYPES] as const).map((t) => (
                    <button key={t || 'all'} aria-pressed={type === t} onClick={() => setType(t)} style={{
                        padding: '0.4rem 0.8rem', borderRadius: 'var(--radius-md)', border: 'none', cursor: 'pointer', whiteSpace: 'nowrap', fontSize: 'var(--text-sm)',
                        background: type === t ? 'var(--info-bg)' : 'transparent', color: type === t ? 'var(--primary)' : 'var(--gray-700)', fontWeight: type === t ? 700 : 500,
                    }}>{t ? LOOKUP_LABEL[t] : 'All'} <span style={{ color: 'var(--gray-600)', fontWeight: 400 }}>{data ? (t ? data.counts[t] ?? 0 : all) : ''}</span></button>
                ))}
            </div>

            <div className="flex items-center" style={{ gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                <select className="form-input" style={{ width: 'auto' }} value={days} onChange={(e) => setDays(e.target.value)} aria-label="Period">
                    <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option><option value="365">Last 12 months</option><option value="">All time</option>
                </select>
                <select className="form-input" style={{ width: 'auto' }} value={source} onChange={(e) => setSource(e.target.value)} aria-label="Who ran it">
                    <option value="">Run by anyone</option><option value="staff">Run here by staff</option><option value="customer">Customers, in the app</option>
                </select>
                {data && <span style={{ marginLeft: 'auto', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{data.total} lookup{data.total === 1 ? '' : 's'}{data.total > rows.length ? ` · newest ${rows.length} shown` : ''}</span>}
            </div>

            {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}
            {!data && !error && <div style={{ color: 'var(--gray-600)', padding: '1rem' }}>Loading…</div>}
            {data && (
                <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)', overflowX: 'auto' }}>
                    <table className="table">
                        <thead><tr><th>Name</th><th>Type</th><th>Number</th><th>Details</th><th>Status</th><th>Run by</th><th style={{ textAlign: 'right' }}>Time</th></tr></thead>
                        <tbody>
                            {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign: 'center', color: 'var(--gray-600)', padding: '2.5rem' }}>{q || type || source ? 'No lookups match.' : 'No lookups yet. Use “Initiate lookup” to run the first one.'}</td></tr>}
                            {rows.map((r, i) => (
                                <Fragment key={`${r.source}-${r.id}`}>
                                    {(i === 0 || day(rows[i - 1].createdAt) !== day(r.createdAt)) && <tr><td colSpan={7} style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)', background: 'var(--gray-50)', padding: '0.5rem 1rem' }}>{day(r.createdAt)}</td></tr>}
                                    <tr>
                                        <td style={{ fontWeight: 600 }}>
                                            {r.source === 'staff'
                                                ? <button onClick={() => setModal({ open: r.id })} style={{ background: 'none', border: 'none', padding: 0, font: 'inherit', color: 'var(--primary)', cursor: 'pointer', textAlign: 'left' }}>{r.name || 'Open'}</button>
                                                : r.name || '—'}
                                        </td>
                                        <td>{LOOKUP_LABEL[r.type]}</td>
                                        <td style={{ fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{r.number ?? '—'}</td>
                                        <td>{r.summary ?? '—'}</td>
                                        <td><StatusBadge status={r.status} /></td>
                                        <td>{r.by ?? '—'}</td>
                                        <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{time(r.createdAt)}</td>
                                    </tr>
                                </Fragment>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
            <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)', marginTop: '0.75rem' }}>
                Shows lookups run on this page and BVN checks customers did in the app. Lookups run on Mono&apos;s own dashboard, and customers&apos; NIN checks, are only listed at Mono.
            </p>

            {modal && <LookupModal openId={modal.open} onClose={() => { setModal(null); setTick((t) => t + 1); }} />}
        </div>
    );
}
