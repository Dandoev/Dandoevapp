'use client';

import { useCallback, useEffect, useState } from 'react';
import { ROLE_LABEL, SECTION_ACCESS, STAFF_ROLES, type StaffRole } from '@/lib/admin-access';

type Staff = { id: string; firstName: string; lastName: string; email: string | null; phone: string | null; role: string; createdAt: string };

const SECTION_NAMES: Record<string, string> = {
    overview: 'Dashboard', applications: 'Applications', compliance: 'Compliance', deletions: 'Account deletions', riders: 'Rider verification',
    fleet: 'Fleet map', bikes: 'Bikes', sales: 'Sales & receipts', payments: 'Payments & records', 'bank-accounts': 'Bank accounts (Mono)',
    reconciliation: 'Reconciliation', defaults: 'Defaults', reports: 'Reports', notifications: 'Notifications', activity: 'Audit logs',
    'loan-settings': 'Loan settings', users: 'Users', settings: 'Settings', integrations: 'Integrations',
};
const sectionsFor = (r: StaffRole) => Object.entries(SECTION_ACCESS).filter(([, roles]) => (roles as readonly StaffRole[]).includes(r)).map(([k]) => SECTION_NAMES[k] ?? k);

/** Admin → Settings: staff and their roles (super admin only). */
export default function StaffRolesPanel({ myId }: { myId?: string }) {
    const [staff, setStaff] = useState<Staff[] | null>(null);
    const [identifier, setIdentifier] = useState('');
    const [role, setRole] = useState<StaffRole>('finance_admin');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(() => {
        fetch('/api/admin/staff', { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Only the super admin can manage staff.'); setStaff(d.data); })
            .catch((e) => setMessage({ ok: false, text: e.message }));
    }, []);
    useEffect(() => { load(); }, [load]);

    const save = async (who: string, newRole: string) => {
        setBusy(true);
        setMessage(null);
        try {
            const r = await fetch('/api/admin/staff', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: who, role: newRole }) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not change the role.');
            setMessage({ ok: true, text: `${d.data.name} is now ${newRole === 'customer' ? 'a customer (staff access removed)' : ROLE_LABEL[newRole as StaffRole]}. They need to sign out and in again for it to apply.` });
            setIdentifier('');
            load();
        } catch (e) {
            setMessage({ ok: false, text: (e as Error).message });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="animate-fade-in">
            <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Give someone a staff role</h3>
                <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>They must already have a DandoEv account (sign up in the app or on the website). Enter the email or phone number they signed up with.</p>
                <div className="flex items-end" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 240 }}>
                        <span className="form-label">Email or phone</span>
                        <input className="form-input" value={identifier} onChange={(e) => setIdentifier(e.target.value)} placeholder="e.g. ada@dandoev.com or 0803 123 4567" />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="form-label">Role</span>
                        <select className="form-select" value={role} onChange={(e) => setRole(e.target.value as StaffRole)}>
                            {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                        </select>
                    </label>
                    <button className="btn btn-primary" disabled={busy || identifier.trim().length < 5} onClick={() => save(identifier.trim(), role)}>Give role</button>
                </div>
                <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginTop: '0.75rem' }}><strong>{ROLE_LABEL[role]}</strong> sees: {sectionsFor(role).join(', ')}.</p>
            </div>

            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-danger'}`} style={{ marginBottom: '1rem' }}>{message.text}</div>}

            <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                <table className="table">
                    <thead><tr><th>Name</th><th>Email / phone</th><th>Role</th><th>Change role</th></tr></thead>
                    <tbody>
                        {!staff && <tr><td colSpan={4} style={{ color: 'var(--gray-500)', padding: '1.5rem' }}>Loading staff…</td></tr>}
                        {staff?.map((s) => (
                            <tr key={s.id}>
                                <td style={{ fontWeight: 600 }}>{s.firstName} {s.lastName}{s.id === myId ? <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}> (you)</span> : null}</td>
                                <td>{s.email ?? s.phone ?? '—'}</td>
                                <td><span className="badge badge-info">{ROLE_LABEL[s.role as StaffRole] ?? s.role}</span></td>
                                <td>
                                    {s.id === myId ? <span style={{ color: 'var(--gray-400)', fontSize: 'var(--text-xs)' }}>You can&apos;t change your own role</span> : (
                                        <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
                                            <select className="form-select" style={{ maxWidth: 190 }} defaultValue={s.role} disabled={busy}
                                                onChange={(e) => { if (e.target.value !== s.role && confirm(`Make ${s.firstName} ${ROLE_LABEL[e.target.value as StaffRole]}?`)) save(s.email ?? s.phone ?? '', e.target.value); else e.target.value = s.role; }}>
                                                {STAFF_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                                            </select>
                                            <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} disabled={busy}
                                                onClick={() => confirm(`Remove ${s.firstName}'s staff access? They keep their customer account.`) && save(s.email ?? s.phone ?? '', 'customer')}>Remove staff access</button>
                                        </div>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
