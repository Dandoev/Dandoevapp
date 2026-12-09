'use client';

import { useEffect, useMemo, useState } from 'react';

type Row = {
    id: string; ref: string; name: string | null; phoneLast4: string | null; customerSince: string | null;
    deletedAt: string | null; requestedAt: string; how: 'customer' | 'staff' | 'force'; by: string | null; reason: string | null;
    loans: { ref: string; bike: string | null; status: string; total: number; pickedUp: boolean; note: string | null }[];
};

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const day = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' }) : '—');
const HOW: Record<Row['how'], { label: string; cls: string }> = {
    customer: { label: 'Customer asked', cls: 'badge-info' },
    staff: { label: 'Deleted by staff', cls: 'badge-warning' },
    force: { label: 'Force deleted', cls: 'badge-danger' },
};

/** Account Deletions → Deleted accounts: who was deleted, when, by whom and why, and the plans kept on record. */
export default function DeletedAccountsPanel() {
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [q, setQ] = useState('');
    const [how, setHow] = useState<'' | Row['how']>('');

    useEffect(() => {
        fetch('/api/admin/deleted-accounts', { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load deleted accounts.'); setRows(d.data); })
            .catch((e) => setError(e.message));
    }, []);

    const shown = useMemo(() => (rows ?? []).filter((r) => {
        if (how && r.how !== how) return false;
        const s = q.trim().toLowerCase();
        if (!s) return true;
        return [r.name, r.ref, r.phoneLast4, r.reason, r.by, ...r.loans.map((l) => l.ref)].some((v) => v?.toLowerCase().includes(s));
    }), [rows, q, how]);

    return (
        <div className="card card-elevated" style={{ padding: '1.5rem', marginTop: '1.5rem' }}>
            <div className="flex items-center justify-between" style={{ gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                <div>
                    <h3 style={{ fontWeight: 700 }}>Deleted accounts{rows ? ` (${rows.length})` : ''}</h3>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                        Personal data is erased. We keep the first name, last initial and last 4 phone digits (accounts deleted from 10 Dec 2026), and the plans as financial records.
                    </p>
                </div>
                <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                    <input className="form-input" placeholder="Search name, ref, reason…" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: 220 }} />
                    <select className="form-input" value={how} onChange={(e) => setHow(e.target.value as '' | Row['how'])} style={{ width: 170 }}>
                        <option value="">All</option>
                        <option value="customer">Customer asked</option>
                        <option value="staff">Deleted by staff</option>
                        <option value="force">Force deleted</option>
                    </select>
                </div>
            </div>

            {error && <div className="alert alert-error" style={{ fontSize: 'var(--text-sm)' }}>{error}</div>}
            {!rows && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}
            {rows && shown.length === 0 && <div style={{ color: 'var(--gray-500)', padding: '1rem 0' }}>No deleted accounts{q || how ? ' match' : ' yet'}.</div>}

            {shown.length > 0 && (
                <div style={{ overflowX: 'auto' }}>
                    <table className="table" style={{ width: '100%', fontSize: 'var(--text-sm)' }}>
                        <thead>
                            <tr><th>Deleted</th><th>Account</th><th>How</th><th>By</th><th>Reason</th><th>Plans kept</th></tr>
                        </thead>
                        <tbody>
                            {shown.map((r) => (
                                <tr key={r.id}>
                                    <td style={{ whiteSpace: 'nowrap' }}>{day(r.deletedAt)}</td>
                                    <td>
                                        <div style={{ fontWeight: 600 }}>{r.name ?? 'Deleted user'}{r.phoneLast4 ? <span style={{ color: 'var(--gray-500)', fontWeight: 400 }}> · •••{r.phoneLast4}</span> : null}</div>
                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontFamily: 'monospace' }}>ref {r.ref}{r.customerSince ? ` · customer since ${new Date(r.customerSince).toLocaleDateString('en-NG', { dateStyle: 'medium' })}` : ''}</div>
                                    </td>
                                    <td><span className={`badge ${HOW[r.how].cls}`}>{HOW[r.how].label}</span></td>
                                    <td>{r.by ?? '—'}</td>
                                    <td style={{ maxWidth: 260 }}>{r.reason ?? '—'}</td>
                                    <td>
                                        {r.loans.length === 0 ? <span style={{ color: 'var(--gray-500)' }}>None</span> : r.loans.map((l) => (
                                            <div key={l.ref} style={{ marginBottom: 2 }}>
                                                <span style={{ fontFamily: 'monospace' }}>{l.ref}</span> · {l.bike ?? 'bike'} · {l.status}{l.pickedUp ? '' : ' (not picked up)'} · {naira(l.total)}
                                                {l.note && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)' }}>{l.note}</div>}
                                            </div>
                                        ))}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
