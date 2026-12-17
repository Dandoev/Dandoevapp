'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@/lib/utils';

type Settings = { enabled: boolean; multiplier: number; cardPercent: number; cardFlat: number; cardFlatFrom: number; cardCap: number; transferInPercent: number; transferInCap: number; payoutUpTo5k: number; payoutUpTo50k: number; payoutAbove50k: number };
type Example = { label: string; charge: number; paystack: number; dandoev: number };

/** Admin → Money: what customers pay on top-ups and withdrawals (Paystack's fee × a multiplier). */
export default function TransactionFeesCard() {
    const [s, setS] = useState<Settings | null>(null);
    const [examples, setExamples] = useState<Example[]>([]);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);

    useEffect(() => {
        fetch('/api/admin/money/fees', { credentials: 'same-origin' }).then(r => r.json()).then(d => { if (d?.data) { setS(d.data.settings); setExamples(d.data.examples); } }).catch(() => null);
    }, []);
    if (!s) return null;

    const num = (k: keyof Settings) => (
        <input className="form-input" type="number" step="any" value={String(s[k])} onChange={e => setS({ ...s, [k]: Number(e.target.value) })} style={{ maxWidth: 110 }} />
    );
    const save = async () => {
        setBusy(true); setNote(null);
        const r = await fetch('/api/admin/money/fees', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(s) }).catch(() => null);
        const d = r ? await r.json().catch(() => ({})) : {};
        setBusy(false);
        if (r?.ok) { setExamples(d.data.examples); setNote('Saved. New top-ups and withdrawals use these charges.'); } else setNote(d.error || 'Could not save.');
    };
    const row = { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' as const, fontSize: 'var(--text-sm)', marginBottom: 6 };

    return (
        <div className="card card-elevated" style={{ padding: '1.25rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: 4 }}>Transaction charges</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>
                Customers pay Paystack&apos;s fee × the multiplier on wallet top-ups and withdrawals, so moving money never costs DandoEV. Card top-ups: paid on top. Bank transfers in: taken from what arrives. Withdrawals: taken from the wallet on top.
            </p>
            <label style={row}><input type="checkbox" checked={s.enabled} onChange={e => setS({ ...s, enabled: e.target.checked })} /> <strong>Charge customers</strong></label>
            <div style={row}>Customer pays Paystack&apos;s fee × {num('multiplier')}</div>
            <details style={{ margin: '0.5rem 0 0.75rem' }}>
                <summary style={{ cursor: 'pointer', fontSize: 'var(--text-sm)', fontWeight: 600 }}>Paystack&apos;s price list (change only if Paystack changes it)</summary>
                <div style={{ padding: '0.5rem 0 0 0.5rem' }}>
                    <div style={row}>Card: {num('cardPercent')} % + ₦{num('cardFlat')} from ₦{num('cardFlatFrom')}, at most ₦{num('cardCap')}</div>
                    <div style={row}>Bank transfer in: {num('transferInPercent')} %, at most ₦{num('transferInCap')}</div>
                    <div style={row}>Transfer out: ₦{num('payoutUpTo5k')} up to ₦5,000 · ₦{num('payoutUpTo50k')} up to ₦50,000 · ₦{num('payoutAbove50k')} above</div>
                </div>
            </details>
            <table className="table" style={{ marginBottom: '0.75rem' }}>
                <thead><tr><th>Example</th><th>Paystack takes</th><th>Customer pays</th><th>DandoEV keeps</th></tr></thead>
                <tbody>{examples.map(x => <tr key={x.label}><td>{x.label}</td><td>{formatNaira(x.paystack)}</td><td><strong>{formatNaira(x.charge)}</strong></td><td>{formatNaira(x.dandoev)}</td></tr>)}</tbody>
            </table>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            {note && <span style={{ marginLeft: 10, fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{note}</span>}
        </div>
    );
}
