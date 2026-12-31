'use client';

import { useEffect, useRef, useState } from 'react';
import { ImagePlus, Plus, RotateCcw, Trash2 } from 'lucide-react';

type Settings = {
    company: { name: string; address: string; phone: string; email: string; rcNumber: string; website: string; logoUrl: string };
    fields: Record<string, boolean>;
    signatures: { show: boolean; lines: string[] };
    footer: string;
    emailRider: boolean;
};

const card: React.CSSProperties = { padding: '1.5rem', marginBottom: '1rem' };
const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4 };
const MAX_LOGO_MB = 5;

/** Admin → Loan Settings → Invoice: what the BNPL invoice (DEV-INV-…) shows. */
export default function InvoiceSettingsPanel() {
    const [s, setS] = useState<Settings | null>(null);
    const [fields, setFields] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState(false);
    const [logoBusy, setLogoBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const logoInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        fetch('/api/admin/invoice-settings', { credentials: 'same-origin' })
            .then((r) => r.json())
            .then((d) => { setS(d.data.settings); setFields(d.data.fields); })
            .catch(() => setMessage({ ok: false, text: 'Could not load the invoice settings.' }));
    }, []);

    if (!s) return <div style={{ color: 'var(--gray-500)', padding: '1rem' }}>{message?.text ?? 'Loading invoice settings…'}</div>;

    const company = (k: keyof Settings['company']) => (e: React.ChangeEvent<HTMLInputElement>) => { setS({ ...s, company: { ...s.company, [k]: e.target.value } }); setMessage(null); };
    const line = (i: number, v: string) => setS({ ...s, signatures: { ...s.signatures, lines: s.signatures.lines.map((l, j) => (j === i ? v : l)) } });

    const uploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
            setMessage({ ok: false, text: 'Please upload a PNG, JPG or WebP image for the logo.' });
            return;
        }
        if (file.size > MAX_LOGO_MB * 1024 * 1024) {
            setMessage({ ok: false, text: `Logo image must be ${MAX_LOGO_MB} MB or smaller.` });
            return;
        }
        setLogoBusy(true);
        setMessage(null);
        try {
            const body = new FormData();
            body.append('file', file);
            const r = await fetch('/api/admin/invoice-settings/logo', { method: 'POST', credentials: 'same-origin', body });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not upload the logo.');
            setS((prev) => (prev ? { ...prev, company: { ...prev.company, logoUrl: d.data.logoUrl } } : prev));
            setMessage({ ok: true, text: 'Logo updated and saved. New invoices use this logo.' });
        } catch (err) {
            setMessage({ ok: false, text: (err as Error).message });
        } finally {
            setLogoBusy(false);
        }
    };

    const setLogoPreview = (logoUrl: string, text: string) => {
        setS({ ...s, company: { ...s.company, logoUrl } });
        setMessage({ ok: true, text });
    };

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
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '1rem', marginBottom: '1.25rem', paddingBottom: '1rem', borderBottom: '1px solid var(--gray-200)' }}>
                    <div style={{ width: 160, height: 64, borderRadius: 8, border: '1px solid var(--gray-200)', background: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 6, overflow: 'hidden' }}>
                        {s.company.logoUrl ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={s.company.logoUrl} alt="Company logo" style={{ maxHeight: 50, maxWidth: 146, width: 'auto', height: 'auto', objectFit: 'contain' }} />
                        ) : (
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)' }}>No logo</span>
                        )}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                        <span className="form-label" style={{ marginBottom: 0 }}>Company logo</span>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
                            <input ref={logoInputRef} type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={uploadLogo} />
                            <button type="button" className="btn btn-outline btn-sm" onClick={() => logoInputRef.current?.click()} disabled={logoBusy || busy}>
                                <ImagePlus size={14} /> {logoBusy ? 'Uploading…' : s.company.logoUrl ? 'Change logo' : 'Upload logo'}
                            </button>
                            {s.company.logoUrl !== '/logo.png' && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLogoPreview('/logo.png', 'Default logo selected. Click Save invoice settings below to apply.')} disabled={logoBusy || busy}>
                                    <RotateCcw size={14} /> Use default
                                </button>
                            )}
                            {s.company.logoUrl && (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setLogoPreview('', 'Logo removed from preview. Click Save invoice settings below to apply.')} disabled={logoBusy || busy}>
                                    <Trash2 size={14} /> Remove
                                </button>
                            )}
                        </div>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>PNG, JPG or WebP up to {MAX_LOGO_MB} MB.</span>
                    </div>
                </div>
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
                    Also email the rider their copy on the day they pick up the bike (needs the Resend key; riders who signed up with a phone number get it in the app only)
                </label>
            </div>

            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-danger'}`} style={{ marginBottom: '1rem' }}>{message.text}</div>}
            <button className="btn btn-primary" onClick={save} disabled={busy}>{busy ? 'Saving…' : 'Save invoice settings'}</button>
        </div>
    );
}
