'use client';

import { useEffect, useState } from 'react';

type Msg = { key: string; label: string; when: string; defaultTitle: string; defaultText: string; title: string; text: string; customised: boolean };

/** Admin → Loan Settings: reword messages customers receive (e.g. the corporate bank account notice). */
export default function CustomerMessagesSettings({ canEdit }: { canEdit: boolean }) {
    const [items, setItems] = useState<Msg[] | null>(null);
    const [drafts, setDrafts] = useState<Record<string, { title: string; text: string }>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [message, setMessage] = useState<{ key: string; ok: boolean; text: string } | null>(null);

    const take = (list: Msg[]) => {
        setItems(list);
        setDrafts(Object.fromEntries(list.map(m => [m.key, { title: m.title, text: m.text }])));
    };

    useEffect(() => {
        let live = true;
        fetch('/api/admin/system/messages', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => { if (live && d?.data) take(d.data); })
            .catch(() => {});
        return () => { live = false; };
    }, []);

    if (!items) return null;

    const save = async (key: string, body: { title: string; text: string }) => {
        setBusy(key); setMessage(null);
        const res = await fetch('/api/admin/system/messages', {
            method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key, ...body }),
        });
        const d = await res.json().catch(() => ({}));
        setBusy(null);
        if (res.ok) { take(d.data); setMessage({ key, ok: true, text: 'Saved. Customers get this wording from now on.' }); }
        else setMessage({ key, ok: false, text: d.error || 'Could not save.' });
    };

    return (
        <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Customer messages</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                The wording customers see in the app and in notifications for these situations.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                {items.map(m => {
                    const d = drafts[m.key] ?? { title: m.title, text: m.text };
                    const changed = d.title !== m.title || d.text !== m.text;
                    return (
                        <div key={m.key} style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '1rem' }}>
                            <div style={{ fontWeight: 600 }}>{m.label}{m.customised && <span style={{ marginLeft: 8, fontSize: 'var(--text-xs)', color: 'var(--primary)' }}>edited</span>}</div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', margin: '0.25rem 0 0.75rem' }}>{m.when}</div>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                <span className="form-label">Title</span>
                                <input className="form-input" value={d.title} maxLength={80} disabled={!canEdit || busy === m.key}
                                    onChange={e => setDrafts({ ...drafts, [m.key]: { ...d, title: e.target.value } })} />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <span className="form-label">Message</span>
                                <textarea className="form-input" rows={3} value={d.text} maxLength={500} disabled={!canEdit || busy === m.key}
                                    onChange={e => setDrafts({ ...drafts, [m.key]: { ...d, text: e.target.value } })} />
                            </label>
                            {canEdit && (
                                <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem' }}>
                                    <button className="btn btn-primary btn-sm" disabled={!changed || busy === m.key} onClick={() => save(m.key, d)}>{busy === m.key ? 'Saving…' : 'Save message'}</button>
                                    {m.customised && (
                                        <button className="btn btn-ghost btn-sm" disabled={busy === m.key} onClick={() => save(m.key, { title: m.defaultTitle, text: m.defaultText })}>Use the default wording</button>
                                    )}
                                </div>
                            )}
                            {message?.key === m.key && <div className={`alert ${message.ok ? 'alert-success' : 'alert-error'}`} style={{ fontSize: 'var(--text-sm)', marginTop: '0.75rem' }}>{message.text}</div>}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
