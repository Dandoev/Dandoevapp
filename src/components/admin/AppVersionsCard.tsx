'use client';

import { useEffect, useState } from 'react';

type P = { latest: number; minimum: number; storeUrl: string };
type V = { android: P; ios: P; message: string };
type Built = Record<string, { build: number; at: string }>;

/** Admin → Integrations: tell app users there's a new version, or make them update. */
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
            <label className="form-label">Latest build (others are told to update)</label>
            <input className="form-input" type="number" min={0} value={v[os].latest} onChange={e => set(os, 'latest', e.target.value)} style={{ marginBottom: 8 }} />
            <label className="form-label">Minimum build (older ones must update to continue)</label>
            <input className="form-input" type="number" min={0} value={v[os].minimum} onChange={e => set(os, 'minimum', e.target.value)} style={{ marginBottom: 8 }} />
            <label className="form-label">Store link</label>
            <input className="form-input" value={v[os].storeUrl} onChange={e => set(os, 'storeUrl', e.target.value)} placeholder={os === 'ios' ? 'https://apps.apple.com/…' : 'https://play.google.com/store/apps/details?id=…'} />
        </div>
    );

    return (
        <div className="card card-elevated" style={{ padding: '1.25rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: 4 }}>App updates</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>
                When a new build is live in the store, enter its number as <strong>Latest</strong>: phones on an older build see &quot;A new version is available&quot; with Update and Later. Raise <strong>Minimum</strong> only when old builds must stop (they see &quot;Please update to continue&quot;). 0 = off. Works from the build that includes this check onwards.
            </p>
            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
                {box('android', 'Android')}
                {box('ios', 'iPhone')}
            </div>
            <label className="form-label">What&apos;s new (optional, shown in the message)</label>
            <input className="form-input" value={v.message} maxLength={300} onChange={e => setV({ ...v, message: e.target.value })} placeholder="e.g. Pay automatically from your bank, and faster sign-up." style={{ marginBottom: '0.75rem' }} />
            <button className="btn btn-primary btn-sm" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
            {note && <span style={{ marginLeft: 10, fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{note}</span>}
        </div>
    );
}
