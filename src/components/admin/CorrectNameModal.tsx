'use client';

import { useEffect, useState } from 'react';
import { UserPen, X } from 'lucide-react';

type Current = { firstName: string; lastName: string; middleName: string | null; ninVerified: boolean; bvnVerified: boolean; ninName: string | null; bvnName: string | null };

/** Staff correct a customer's name (e.g. to match their NIN). The reason is kept in the audit log. */
export default function CorrectNameModal({ userId, onClose, onDone }: { userId: string; onClose: () => void; onDone: () => void }) {
    const [now, setNow] = useState<Current | null>(null);
    const [firstName, setFirstName] = useState('');
    const [lastName, setLastName] = useState('');
    const [middleName, setMiddleName] = useState('');
    const [reason, setReason] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        fetch(`/api/admin/users/${userId}/name`, { credentials: 'same-origin' })
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || 'Could not load.');
                setNow(d.data);
                setFirstName(d.data.firstName);
                setLastName(d.data.lastName);
                setMiddleName(d.data.middleName ?? '');
            })
            .catch((e) => setError(e.message));
    }, [userId]);

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        try {
            const r = await fetch(`/api/admin/users/${userId}/name`, {
                method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ firstName, lastName, middleName, reason }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'The name was not changed.');
            onDone();
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const changed = !!now && (firstName.trim() !== now.firstName || lastName.trim() !== now.lastName || middleName.trim() !== (now.middleName ?? ''));
    const label = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' } as const;

    return (
        <div role="dialog" aria-modal="true" aria-label="Correct name" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <form onSubmit={save} onClick={(e) => e.stopPropagation()} style={{ width: 'min(480px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1rem' }}>
                    <h2 className="flex items-center" style={{ gap: 8, fontSize: 'var(--text-xl)', fontWeight: 800 }}><UserPen size={22} /> Correct name</h2>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </div>
                {!now && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}
                {now && (
                    <>
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)', lineHeight: 1.7, marginBottom: '1rem' }}>
                            <div>Name now: <strong>{[now.firstName, now.middleName, now.lastName].filter(Boolean).join(' ')}</strong></div>
                            <div>Name on NIN: <strong>{now.ninName ?? 'Not on file yet'}</strong></div>
                            <div>Name on BVN: <strong>{now.bvnName ?? 'Not on file yet'}</strong></div>
                        </div>
                        {(now.ninVerified || now.bvnVerified) && (
                            <div className="alert alert-warning" style={{ marginBottom: '1rem' }}>
                                This customer&apos;s identity is already confirmed in the current name. Only fix a spelling mistake here, not a change to another person.
                            </div>
                        )}
                        <label style={label}><span className="form-label">Surname</span><input className="form-input" value={lastName} maxLength={60} onChange={(e) => setLastName(e.target.value)} /></label>
                        <label style={label}><span className="form-label">First name</span><input className="form-input" value={firstName} maxLength={60} onChange={(e) => setFirstName(e.target.value)} /></label>
                        <label style={label}><span className="form-label">Middle name (if it&apos;s on their NIN)</span><input className="form-input" value={middleName} maxLength={60} onChange={(e) => setMiddleName(e.target.value)} /></label>
                        <label style={label}><span className="form-label">Why? (kept in the audit log)</span><input className="form-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Surname misspelt; checked against the NIN slip" /></label>
                        <p style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '1rem' }}>The customer gets a notification. If their NIN check failed because of the name, they can try it again.</p>
                    </>
                )}
                {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}
                <div className="flex" style={{ gap: '0.75rem' }}>
                    <button type="button" className="btn btn-ghost" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
                    <button type="submit" className="btn btn-primary" disabled={!changed || reason.trim().length < 5 || busy} style={{ flex: 2 }}>{busy ? 'Saving…' : 'Save name'}</button>
                </div>
            </form>
        </div>
    );
}
