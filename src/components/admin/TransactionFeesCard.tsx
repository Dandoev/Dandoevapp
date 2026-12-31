'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@/lib/utils';

type Settings = { enabled: boolean; multiplier: number; cardPercent: number; cardFlat: number; cardFlatFrom: number; cardCap: number; transferInPercent: number; transferInCap: number; transferInBands: Band[]; payoutUpTo5k: number; payoutUpTo50k: number; payoutAbove50k: number };
type Band = { upTo: number | null; charge: number };
/** A fixed width: with a percentage, the table squeezes the box until the amount can't be read. */
const amountBox = { width: 120, padding: '0.5rem 0.75rem', flexShrink: 0 };
const cellRow = { display: 'flex', alignItems: 'center', gap: 8, whiteSpace: 'nowrap' as const };
type Example = { label: string; charge: number; paystack: number; dandoev: number };

/** Admin → Loan & Charges Settings: what customers pay on top-ups and withdrawals (Paystack's fee × a multiplier). */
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
        <input className="form-input" type="number" step="any" value={String(s[k])} onChange={e => setS({ ...s, [k]: Number(e.target.value) })} style={amountBox} />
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
                What customers pay to move money, so it never costs DandoEv. Card top-ups: Paystack&apos;s fee × the multiplier, paid on top. Bank transfers in: a fixed charge for each range, added on top of what they want in the wallet. Withdrawals: Paystack&apos;s fee × the multiplier, taken from the wallet on top.
            </p>
            <label style={row}><input type="checkbox" checked={s.enabled} onChange={e => setS({ ...s, enabled: e.target.checked })} /> <strong>Charge customers</strong></label>
            <div style={row}>Card top-ups and withdrawals: customer pays Paystack&apos;s fee × {num('multiplier')}</div>
            <div style={{ margin: '0.75rem 0' }}>
                <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600, marginBottom: 4 }}>Bank transfers in: a fixed charge for each range</div>
                <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: 6 }}>
                    By the amount the customer wants in their wallet. The app tells them to send that amount + the charge. Keep each charge at least Paystack&apos;s fee at the top of its range (1%, at most ₦300), or DandoEv pays the difference.
                </p>
                <div style={{ overflowX: 'auto' }}><table className="table" style={{ maxWidth: 760 }}>
                    <thead><tr><th>Wallet amount</th><th>Charge</th><th>Paystack takes (top of range)</th><th></th></tr></thead>
                    <tbody>{s.transferInBands.map((b, i) => {
                        const from = i === 0 ? 1 : (s.transferInBands[i - 1].upTo ?? 0) + 1;
                        const last = b.upTo === null;
                        const setBand = (patch: Partial<Band>) => setS({ ...s, transferInBands: s.transferInBands.map((x, j) => (j === i ? { ...x, ...patch } : x)) });
                        const top = b.upTo ?? 0;
                        const paystackTop = last ? s.transferInCap : Math.min(Math.ceil(((top + b.charge) * s.transferInPercent) / 100), s.transferInCap);
                        return (
                            <tr key={i}>
                                <td><div style={cellRow}>{formatNaira(from)} – {last ? 'and above' : <input className="form-input" type="number" value={String(b.upTo)} onChange={e => setBand({ upTo: Number(e.target.value) })} style={amountBox} />}</div></td>
                                <td><div style={cellRow}>₦<input className="form-input" type="number" value={String(b.charge)} onChange={e => setBand({ charge: Number(e.target.value) })} style={amountBox} /></div></td>
                                <td style={{ color: b.charge < paystackTop ? 'var(--danger, #c00)' : undefined }}>{formatNaira(paystackTop)}</td>
                                <td>{!last && s.transferInBands.length > 2 ? <button className="btn btn-ghost btn-sm" onClick={() => setS({ ...s, transferInBands: s.transferInBands.filter((_, j) => j !== i) })}>Remove</button> : null}</td>
                            </tr>
                        );
                    })}</tbody>
                </table></div>
                {s.transferInBands.length < 12 ? (
                    <button className="btn btn-secondary btn-sm" onClick={() => {
                        const bands = s.transferInBands;
                        const prevTop = bands.length > 1 ? bands[bands.length - 2].upTo ?? 0 : 0;
                        const lastCharge = bands[bands.length - 1].charge;
                        setS({ ...s, transferInBands: [...bands.slice(0, -1), { upTo: prevTop ? prevTop * 2 : 1000, charge: lastCharge }, bands[bands.length - 1]] });
                    }}>Add a range</button>
                ) : null}
            </div>
            <details style={{ margin: '0.5rem 0 0.75rem' }}>
                <summary style={{ cursor: 'pointer', fontSize: 'var(--text-sm)', fontWeight: 600 }}>Paystack&apos;s price list (change only if Paystack changes it)</summary>
                <div style={{ padding: '0.5rem 0 0 0.5rem' }}>
                    <div style={row}>Card: {num('cardPercent')} % + ₦{num('cardFlat')} from ₦{num('cardFlatFrom')}, at most ₦{num('cardCap')}</div>
                    <div style={row}>Bank transfer in: {num('transferInPercent')} %, at most ₦{num('transferInCap')}</div>
                    <div style={row}>Transfer out: ₦{num('payoutUpTo5k')} up to ₦5,000 · ₦{num('payoutUpTo50k')} up to ₦50,000 · ₦{num('payoutAbove50k')} above</div>
                </div>
            </details>
            <table className="table" style={{ marginBottom: '0.75rem' }}>
                <thead><tr><th>Example</th><th>Paystack takes</th><th>Customer pays</th><th>DandoEv keeps</th></tr></thead>
                <tbody>{examples.map(x => <tr key={x.label}><td>{x.label}</td><td>{formatNaira(x.paystack)}</td><td><strong>{formatNaira(x.charge)}</strong></td><td>{formatNaira(x.dandoev)}</td></tr>)}</tbody>
            </table>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            {note && <span style={{ marginLeft: 10, fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{note}</span>}
        </div>
    );
}
