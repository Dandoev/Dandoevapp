'use client';

import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';

type Settings = {
    company: { name: string; address: string; phone: string; email: string; rcNumber: string; website: string };
    fields: Record<string, boolean>;
    signatures: { show: boolean; lines: string[] };
    footer: string;
    emailRider: boolean;
};

const card: React.CSSProperties = { padding: '1.5rem', marginBottom: '1rem' };
const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };

/** Admin → Loan Settings → Invoice: what the BNPL invoice (DEV-INV-…) shows. */
export default function InvoiceSettingsPanel() {
    const [s, setS] = useState<Settings | null>(null);
    const [fields, setFields] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        fetch('/api/admin/invoice-settings', { credentials: 'same-origin' })
            .then((r) => r.json())
            .then((d) => { setS(d.data.settings); setFields(d.data.fields); })
            .catch(() => setMessage({ ok: false, text: 'Could not load the invoice settings.' }));
    }, []);

    if (!s) return <div style={{ color: 'var(--gray-500)', padding: '1rem' }}>{message?.text ?? 'Loading invoice settings…'}</div>;

    const company = (k: keyof Settings['company']) => (e: React.ChangeEvent<HTMLInputElement>) => { setS({ ...s, company: { ...s.company, [k]: e.target.value } }); setMessage(null); };
    const line = (i: number, v: string) => setS({ ...s, signatures: { ...s.signatures, lines: s.signatures.lines.map((l, j) => (j === i ? v : l)) } });

    const save = async () => {
        setBusy(true);
        setMessage(null);
        try {
            const body = { ...s, signatures: { ...s.signatures, lines: s.signatures.lines.map((l) => l.trim()).filter(Boolean) } };
            const r = await fetch('/api/admin/invoice-settings', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not save.');
            setS(d.data.settings);
            setMessage({ ok: true, text: 'Saved. New invoices use these settings; invoices already issued stay as they were.' });
        } catch (e) {
            setMessage({ ok: false, text: (e as Error).message });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ marginTop: '2rem' }}>
            <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginBottom: '0.25rem' }}>Invoice</h2>
            <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                Issued automatically when you approve an application (DEV-INV-000001…). Choose what it shows.
            </p>

            <div className="card card-elevated" style={card}>
                <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Company details (top of the invoice)</h3>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                    <label style={label}><span className="form-label">Company name</span><input className="form-input" value={s.company.name} onChange={company('name')} /></label>
                    <label style={label}><span className="form-label">RC number</span><input className="form-input" value={s.company.rcNumber} onChange={company('rcNumber')} placeholder="e.g. 1234567" /></label>
                    <label style={{ ...label, gridColumn: '1 / -1' }}><span className="form-label">Address</span><input className="form-input" value={s.company.address} onChange={company('address')} placeholder="Office address" /></label>
                    <label style={label}><span className="form-label">Phone</span><input className="form-input" value={s.company.phone} onChange={company('phone')} /></label>
                    <label style={label}><span className="form-label">Email</span><input className="form-input" value={s.company.email} onChange={company('email')} /></label>
                    <label style={label}><span className="form-label">Website</span><input className="form-input" value={s.company.website} onChange={company('website')} /></label>
                </div>
            </div>

            <div className="card card-elevated" style={card}>
                <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Fields to show</h3>
                <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginBottom: '1rem' }}>The rider&apos;s name, the bike and the invoice number always show.</p>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.5rem 1rem' }}>
                    {Object.entries(fields).map(([k, text]) => (
                        <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                            <input type="checkbox" checked={s.fields[k] !== false} onChange={(e) => { setS({ ...s, fields: { ...s.fields, [k]: e.target.checked } }); setMessage(null); }} />
                            {text}
                        </label>
                    ))}
                </div>
            </div>

            <div className="card card-elevated" style={card}>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontWeight: 700, marginBottom: '0.75rem', cursor: 'pointer' }}>
                    <input type="checkbox" checked={s.signatures.show} onChange={(e) => setS({ ...s, signatures: { ...s.signatures, show: e.target.checked } })} />
                    Signature lines
                </label>
                {s.signatures.show && (
                    <div className="flex flex-col" style={{ gap: '0.5rem' }}>
                        {s.signatures.lines.map((l, i) => (
                            <div key={i} className="flex items-center" style={{ gap: '0.5rem' }}>
                                <input className="form-input" value={l} onChange={(e) => line(i, e.target.value)} placeholder="e.g. Rider" />
                                <button className="btn btn-ghost btn-sm" aria-label="Remove" onClick={() => setS({ ...s, signatures: { ...s.signatures, lines: s.signatures.lines.filter((_, j) => j !== i) } })}><Trash2 size={16} /></button>
                            </div>
                        ))}
                        {s.signatures.lines.length < 6 && (
                            <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setS({ ...s, signatures: { ...s.signatures, lines: [...s.signatures.lines, ''] } })}><Plus size={14} /> Add a signature line</button>
                        )}
                    </div>
                )}
            </div>

            <div className="card card-elevated" style={card}>
                <label style={label}><span className="form-label">Footer note</span>
                    <textarea className="form-input" rows={2} value={s.footer} onChange={(e) => setS({ ...s, footer: e.target.value })} /></label>
                <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: '1rem', fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                    <input type="checkbox" checked={s.emailRider} onChange={(e) => setS({ ...s, emailRider: e.target.checked })} />
                    Also email the rider their copy (needs the Resend key; riders who signed up with a phone number get it in the app only)
                </label>
            </div>

            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-danger'}`} style={{ marginBottom: '1rem' }}>{message.text}</div>}
            <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save invoice settings'}</button>
        </div>
    );
}
