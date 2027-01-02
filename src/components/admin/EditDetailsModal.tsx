'use client';

import { useEffect, useState } from 'react';
import { UserPen, X } from 'lucide-react';
import { NIGERIAN_STATES } from '@/lib/constants';

type Current = {
    firstName: string; lastName: string; middleName: string | null; email: string | null; phone: string | null; dateOfBirth: string | null;
    address: string | null; city: string | null; state: string | null;
    ninVerified: boolean; bvnVerified: boolean; emailLocked: boolean; ninName: string | null; bvnName: string | null;
};
const FIELDS = ['firstName', 'lastName', 'middleName', 'email', 'phone', 'dateOfBirth', 'address', 'city', 'state'] as const;
type Form = Record<(typeof FIELDS)[number], string>;

/** Staff edit a customer's details. Only what changed is sent; the reason is kept in the audit log. */
export default function EditDetailsModal({ userId, onClose, onDone }: { userId: string; onClose: () => void; onDone: () => void }) {
    const [now, setNow] = useState<Current | null>(null);
    const [form, setForm] = useState<Form | null>(null);
    const [reason, setReason] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        fetch(`/api/admin/users/${userId}/details`, { credentials: 'same-origin' })
            .then(async (r) => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || 'Could not load.');
                setNow(d.data);
                setForm(Object.fromEntries(FIELDS.map((f) => [f, d.data[f] ?? ''])) as Form);
            })
            .catch((e) => setError(e.message));
    }, [userId]);

    const changed = (...fields: (typeof FIELDS)[number][]) => !!now && !!form && fields.some((f) => form[f].trim() !== (now[f] ?? ''));
    const nameChanged = changed('firstName', 'lastName', 'middleName');
    const addressChanged = changed('address', 'city', 'state');

    const save = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!form) return;
        setBusy(true);
        setError(null);
        try {
            const r = await fetch(`/api/admin/users/${userId}/details`, {
                method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...(nameChanged ? { name: { firstName: form.firstName, lastName: form.lastName, middleName: form.middleName } } : {}),
                    ...(changed('phone') ? { phone: form.phone } : {}),
                    ...(changed('email') ? { email: form.email } : {}),
                    ...(changed('dateOfBirth') ? { dateOfBirth: form.dateOfBirth } : {}),
                    ...(addressChanged ? { address: { address: form.address, city: form.city, state: form.state } } : {}),
                    reason,
                }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'The details were not changed.');
            onDone();
        } catch (err) {
            setError((err as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const label = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' } as const;
    const hint = { fontSize: 'var(--text-xs)', color: 'var(--gray-500)' } as const;
    const heading = { fontWeight: 700, margin: '1rem 0 0.5rem' } as const;
    const input = (f: (typeof FIELDS)[number], props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
        <input className="form-input" value={form![f]} onChange={(e) => setForm({ ...form!, [f]: e.target.value })} {...props} />
    );

    return (
        <div role="dialog" aria-modal="true" aria-label="Edit details" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <form onSubmit={save} onClick={(e) => e.stopPropagation()} style={{ width: 'min(520px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1rem' }}>
                    <h2 className="flex items-center" style={{ gap: 8, fontSize: 'var(--text-xl)', fontWeight: 800 }}><UserPen size={22} /> Edit details</h2>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </div>
                {!now && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}
                {now && form && (
                    <>
                        <h3 style={{ ...heading, marginTop: 0 }}>Name</h3>
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)', lineHeight: 1.7, marginBottom: '0.75rem' }}>
                            <div>Name on NIN: <strong>{now.ninName ?? 'Not on file yet'}</strong></div>
                            <div>Name on BVN: <strong>{now.bvnName ?? 'Not on file yet'}</strong></div>
                        </div>
                        <label style={label}><span className="form-label">Surname</span>{input('lastName', { maxLength: 60 })}</label>
                        <label style={label}><span className="form-label">First name</span>{input('firstName', { maxLength: 60 })}</label>
                        <label style={label}><span className="form-label">Middle name (if it&apos;s on their NIN)</span>{input('middleName', { maxLength: 60 })}</label>
                        <label style={label}><span className="form-label">Date of birth</span>{input('dateOfBirth', { type: 'date' })}</label>
                        {(now.ninVerified || now.bvnVerified) && (nameChanged || changed('dateOfBirth')) && (
                            <div className="alert alert-warning" style={{ marginBottom: '0.75rem' }}>
                                This customer&apos;s identity is already confirmed with the current name and date of birth. Only fix a mistake here, not a change to another person.
                            </div>
                        )}

                        <h3 style={heading}>Contact</h3>
                        <label style={label}><span className="form-label">Phone number</span>{input('phone', { type: 'tel', maxLength: 20, placeholder: '0803 123 4567' })}</label>
                        {changed('phone') && (
                            <div className="alert alert-warning" style={{ marginBottom: '0.75rem' }}>
                                The customer signs in and resets their password with this number. Make sure it is really theirs: whoever holds it can get into the account.
                            </div>
                        )}
                        <label style={label}>
                            <span className="form-label">Email</span>{input('email', { type: 'email', maxLength: 255, disabled: now.emailLocked, placeholder: 'None: signed up with a phone number' })}
                            {now.emailLocked && <span style={hint}>Locked: their transfer account, card or direct debit at Paystack is tied to it.</span>}
                            {!now.emailLocked && changed('email') && <span style={hint}>They will use this email to sign in and reset their password.</span>}
                        </label>

                        <h3 style={heading}>Home address</h3>
                        <label style={label}><span className="form-label">House number, street and area</span>{input('address', { maxLength: 300 })}</label>
                        <label style={label}><span className="form-label">Town or city</span>{input('city', { maxLength: 100 })}</label>
                        <label style={label}>
                            <span className="form-label">State</span>
                            <select className="form-input" value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })}>
                                <option value="">Choose…</option>
                                {now.state && !NIGERIAN_STATES.includes(now.state) && <option value={now.state}>{now.state}</option>}
                                {NIGERIAN_STATES.map((s) => <option key={s} value={s}>{s}</option>)}
                            </select>
                        </label>
                        {addressChanged && <p style={{ ...hint, marginBottom: '0.75rem' }}>A proof of address that was already approved stays approved. If they have moved, ask them for a new one.</p>}

                        <label style={{ ...label, marginTop: '1rem' }}><span className="form-label">Why? (kept in the audit log)</span><input className="form-input" value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Customer moved house; confirmed by phone call" /></label>
                        <p style={{ ...hint, marginBottom: '1rem' }}>The customer gets a notification of what was changed.</p>
                    </>
                )}
                {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}
                <div className="flex" style={{ gap: '0.75rem' }}>
                    <button type="button" className="btn btn-ghost" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
                    <button type="submit" className="btn btn-primary" disabled={!changed(...FIELDS) || reason.trim().length < 5 || busy} style={{ flex: 2 }}>{busy ? 'Saving…' : 'Save details'}</button>
                </div>
            </form>
        </div>
    );
}
