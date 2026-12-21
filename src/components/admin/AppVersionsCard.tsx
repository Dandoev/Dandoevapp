'use client';

import { useEffect, useState } from 'react';

type P = { latest: number; minimum: number; storeUrl: string };
type V = { android: P; ios: P; message: string };
type Built = Record<string, { build: number; at: string }>;

/**
 * Admin → Integrations. The app itself asks Google Play / the App Store for new versions; this card
 * only holds the optional "what's new" line and an emergency stop for old builds.
 */
export default function AppVersionsCard() {
    const [v, setV] = useState<V | null>(null);
    const [built, setBuilt] = useState<Built>({});
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);

    useEffect(() => {
        fetch('/api/admin/app-versions', { credentials: 'same-origin' }).then(r => r.json()).then(d => { if (d?.data) { setV(d.data.versions); setBuilt(d.data.lastBuilt ?? {}); } }).catch(() => null);
    }, []);
    if (!v) return null;

    const set = (os: 'android' | 'ios', k: keyof P, val: string) => setV({ ...v, [os]: { ...v[os], [k]: k === 'storeUrl' ? val : Number(val) || 0 } });
    const save = async () => {
        setBusy(true); setNote(null);
        const r = await fetch('/api/admin/app-versions', { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(v) }).catch(() => null);
        const d = r ? await r.json().catch(() => ({})) : {};
        setBusy(false);
        setNote(r?.ok ? 'Saved. Phones see it the next time the app opens.' : d.error || 'Could not save.');
    };
    const box = (os: 'android' | 'ios', label: string) => (
        <div style={{ flex: 1, minWidth: 240 }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>{label}</div>
            {built[os] && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: 6 }}>Last build from Codemagic: {built[os].build}</div>}
            <label className="form-label">Stop builds older than (0 = off)</label>
            <input className="form-input" type="number" min={0} value={v[os].minimum} onChange={e => set(os, 'minimum', e.target.value)} style={{ marginBottom: 8 }} />
            <label className="form-label">Store link</label>
            <input className="form-input" value={v[os].storeUrl} onChange={e => set(os, 'storeUrl', e.target.value)} placeholder={os === 'ios' ? 'https://apps.apple.com/…' : 'https://play.google.com/store/apps/details?id=…'} />
        </div>
    );

    return (
        <div className="card card-elevated" style={{ padding: '1.25rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: 4 }}>App updates</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>
                Nothing to do here for a new version: when the app opens it asks Google Play or the App Store, and tells the customer to update.
            </p>
            <label className="form-label">What&apos;s new (optional, shown in the message)</label>
            <input className="form-input" value={v.message} maxLength={300} onChange={e => setV({ ...v, message: e.target.value })} placeholder="e.g. Pay automatically from your bank, and faster sign-up." style={{ marginBottom: '0.75rem' }} />
            <details style={{ marginBottom: '0.75rem' }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Emergency: stop old versions</summary>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', margin: '6px 0 0.75rem' }}>
                    Only for a serious problem in an old version. Phones on an older build can&apos;t use the app until they update, so make sure the new build is live in the store first.
                </p>
                <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap' }}>
                    {box('android', 'Android')}
                    {box('ios', 'iPhone')}
                </div>
            </details>
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            {note && <span style={{ marginLeft: 10, fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{note}</span>}
        </div>
    );
}
