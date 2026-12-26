'use client';

import { useEffect, useState } from 'react';

type Contact = { phone: string; whatsapp: string; email: string; hours: string };

/** Admin → Loan Settings: how customers reach support (customer app Profile → Contact support, and the DandoEv Riders app's sign-in, account and swap-help screens). */
export default function SupportContactSettings({ canEdit }: { canEdit: boolean }) {
    const [saved, setSaved] = useState<Contact | null>(null);
    const [form, setForm] = useState<Contact | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    useEffect(() => {
        let live = true;
        fetch('/api/admin/system/support', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (live && d?.data) { setSaved(d.data); setForm(d.data); } })
            .catch(() => {});
        return () => { live = false; };
    }, []);

    if (!saved || !form) return null;
    const changed = (Object.keys(form) as (keyof Contact)[]).some(k => form[k] !== saved[k]);
    const set = (k: keyof Contact) => (e: React.ChangeEvent<HTMLInputElement>) => setForm({ ...form, [k]: e.target.value });

    const save = async () => {
        setBusy(true); setMessage(null);
        const res = await fetch('/api/admin/system/support', {
            method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
        });
        const body = await res.json().catch(() => ({}));
        setBusy(false);
        if (res.ok) { setSaved(body.data); setForm(body.data); setMessage({ ok: true, text: 'Saved. Shows in the DandoEv app and the Rider app.' }); }
        else setMessage({ ok: false, text: body.error || 'Could not save.' });
    };

    const field = (k: keyof Contact, label: string, placeholder: string, type = 'text') => (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 220px' }}>
            <span className="form-label">{label}</span>
            <input className="form-input" type={type} value={form[k]} placeholder={placeholder} disabled={!canEdit || busy} onChange={set(k)} />
        </label>
    );

    return (
        <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Customer support contact</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                Customers reach you with these from Profile → Contact support in the DandoEv app. The phone number is also the support line in the Rider app (sign-in, account and swap help). Leave a box empty to hide that option.
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem' }}>
                {field('phone', 'Phone (calls)', '0803 000 0000', 'tel')}
                {field('whatsapp', 'WhatsApp number', '+234 803 000 0000', 'tel')}
                {field('email', 'Email', 'support@…', 'email')}
                {field('hours', 'Opening hours (optional)', 'Mon–Sat, 8am–6pm')}
            </div>
            {canEdit && (
                <button className="btn btn-primary btn-sm" style={{ marginTop: '1rem' }} disabled={!changed || busy} onClick={save}>{busy ? 'Saving…' : 'Save contact'}</button>
            )}
            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-error'}`} style={{ fontSize: 'var(--text-sm)', marginTop: '0.75rem' }}>{message.text}</div>}
        </div>
    );
}
