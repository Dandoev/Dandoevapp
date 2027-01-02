'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Info, Plus, X } from 'lucide-react';
import { ROLE_LABEL, SECTION_ACCESS, type StaffRole } from '@/lib/admin-access';

type Staff = { id: string; firstName: string; lastName: string; email: string | null; phone: string | null; role: string; roleKey?: string; createdAt: string };
type Role = { key: string; name: string; description: string; base: StaffRole; sections: string[]; builtIn: boolean; staffCount: number };
type Person = { id: string; name: string; email: string | null; phone: string | null; role: string; verified: boolean };

const SECTION_NAMES: Record<string, string> = {
    overview: 'Dashboard', applications: 'Applications', compliance: 'Compliance', deletions: 'Account deletions', riders: 'Rider verification',
    fleet: 'Fleet map', bikes: 'Bikes', sales: 'Sales & receipts', payments: 'Payments & records', money: 'Money in & out', 'bank-accounts': 'Bank accounts (Mono)',
    reconciliation: 'Reconciliation', defaults: 'Defaults', reports: 'Reports', notifications: 'Notifications', activity: 'Audit logs',
    'loan-settings': 'Loan & charges settings', users: 'Users', settings: 'Settings (staff & roles)', integrations: 'Integrations', lookup: 'Lookup',
    'ops-overview': 'Operations overview', 'ops-bikes': 'Ops: bikes & devices', 'ops-batteries': 'Ops: batteries', 'ops-stations': 'Ops: swap stations',
    'ops-hazards': 'Ops: road reports', 'ops-swaps': 'Ops: swaps & payments', 'ops-incidents': 'Ops: incidents', 'ops-service': 'Ops: service', 'ops-geofences': 'Ops: geofences', 'ops-settings': 'Ops: settings',
};
const ALL_SECTIONS = Object.keys(SECTION_ACCESS);
const sectionName = (s: string) => SECTION_NAMES[s] ?? s;
/** The most a role built on this permission level can be shown. */
const ceilingFor = (base: StaffRole) => ALL_SECTIONS.filter((s) => (SECTION_ACCESS[s as keyof typeof SECTION_ACCESS] as readonly string[]).includes(base));
const LEVELS: StaffRole[] = ['finance_admin', 'compliance_officer', 'operations_admin'];

async function call<T>(url: string, init?: RequestInit): Promise<T> {
    const r = await fetch(url, { credentials: 'same-origin', ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) } });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.error || 'Something went wrong.');
    return d.data as T;
}

/** ⓘ What a role does, and what it sees and doesn't see, from its current sections. */
function RoleInfo({ role }: { role: Role }) {
    const [open, setOpen] = useState(false);
    const hidden = ALL_SECTIONS.filter((s) => !role.sections.includes(s));
    return (
        <span style={{ position: 'relative', display: 'inline-block' }}>
            <button type="button" className="btn btn-ghost btn-sm" aria-label={`What ${role.name} can see`} title={`What ${role.name} can see`}
                onClick={() => setOpen((o) => !o)} style={{ padding: '0.15rem 0.3rem', color: 'var(--primary)' }}>
                <Info size={16} />
            </button>
            {open && (
                <div role="dialog" style={{ position: 'absolute', zIndex: 30, top: '120%', left: 0, width: 320, background: 'white', border: '1px solid var(--gray-200)', borderRadius: 12, boxShadow: '0 10px 30px rgba(0,0,0,0.12)', padding: '0.9rem', fontSize: 'var(--text-sm)', textAlign: 'left', fontWeight: 400 }}>
                    <div className="flex items-center justify-between" style={{ marginBottom: '0.35rem' }}>
                        <strong>{role.name}</strong>
                        <button type="button" className="btn btn-ghost btn-sm" aria-label="Close" onClick={() => setOpen(false)} style={{ padding: '0.1rem' }}><X size={14} /></button>
                    </div>
                    {role.description && <p style={{ color: 'var(--gray-600)', marginBottom: '0.5rem' }}>{role.description}</p>}
                    {!role.builtIn && <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginBottom: '0.5rem' }}>Permission level: {ROLE_LABEL[role.base]}.</p>}
                    <div style={{ fontWeight: 600, color: 'var(--success)', fontSize: 'var(--text-xs)' }}>Can see</div>
                    <p style={{ marginBottom: '0.5rem' }}>{role.sections.map(sectionName).join(', ') || 'Nothing yet'}</p>
                    {hidden.length > 0 && <>
                        <div style={{ fontWeight: 600, color: 'var(--danger)', fontSize: 'var(--text-xs)' }}>Cannot see</div>
                        <p>{hidden.map(sectionName).join(', ')}</p>
                    </>}
                </div>
            )}
        </span>
    );
}

/** Create a role, or change what a role sees. */
function RoleEditor({ role, onDone, onCancel }: { role: Role | null; onDone: () => void; onCancel: () => void }) {
    const [name, setName] = useState(role?.name ?? '');
    const [description, setDescription] = useState(role?.description ?? '');
    const [base, setBase] = useState<StaffRole>(role?.base ?? 'operations_admin');
    const ceiling = ceilingFor(base);
    const [sections, setSections] = useState<string[]>(role?.sections ?? ceiling);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const locked = role?.key === 'super_admin';

    const changeBase = (b: StaffRole) => { setBase(b); setSections((cur) => cur.filter((s) => ceilingFor(b).includes(s))); };
    const toggle = (s: string) => setSections((cur) => (cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s]));

    const save = async () => {
        setBusy(true); setError(null);
        try {
            await call('/api/admin/staff/roles', { method: 'POST', body: JSON.stringify({ key: role?.key, name, description, base: role?.builtIn ? undefined : base, sections }) });
            onDone();
        } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
    };

    return (
        <div className="card" style={{ padding: '1rem', marginTop: '0.75rem', border: '1px solid var(--primary)', borderRadius: 12 }}>
            <h4 style={{ fontWeight: 700, marginBottom: '0.75rem' }}>{role ? `Edit ${role.name}` : 'New role'}</h4>
            <div className="flex" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 200px' }}>
                    <span className="form-label">Name</span>
                    <input className="form-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="e.g. Customer care" />
                </label>
                {!role?.builtIn && (
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: '1 1 200px' }}>
                        <span className="form-label">Permission level</span>
                        <select className="form-select" value={base} onChange={(e) => changeBase(e.target.value as StaffRole)} disabled={!!role && role.staffCount > 0}>
                            {LEVELS.map((l) => <option key={l} value={l}>{ROLE_LABEL[l]}</option>)}
                        </select>
                    </label>
                )}
            </div>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: '0.75rem' }}>
                <span className="form-label">What this role does (shown in the ⓘ)</span>
                <textarea className="form-input" rows={2} maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Answers customers and checks their applications." />
            </label>
            {!role?.builtIn && <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginTop: '0.5rem' }}>
                The permission level is the most this role can do on the server. Below are the sections that level allows; untick any this role shouldn&apos;t see.
                {role && role.staffCount > 0 ? ' The level can’t change while staff are on this role.' : ''}
            </p>}
            <div style={{ marginTop: '0.75rem' }}>
                <span className="form-label">Sections this role sees</span>
                {locked ? <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>The super admin always sees everything.</p> : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: '0.35rem', marginTop: '0.35rem' }}>
                        {ceiling.map((s) => (
                            <label key={s} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 'var(--text-sm)' }}>
                                <input type="checkbox" checked={sections.includes(s)} onChange={() => toggle(s)} /> {sectionName(s)}
                            </label>
                        ))}
                    </div>
                )}
            </div>
            {error && <div className="alert alert-danger" style={{ marginTop: '0.75rem' }}>{error}</div>}
            <div className="flex" style={{ gap: '0.5rem', marginTop: '1rem' }}>
                <button className="btn btn-primary btn-sm" disabled={busy || name.trim().length < 2 || (!locked && sections.length === 0)} onClick={save}>{busy ? 'Saving…' : 'Save role'}</button>
                <button className="btn btn-ghost btn-sm" onClick={onCancel}>Cancel</button>
            </div>
        </div>
    );
}

/** Pick someone who already has a DandoEv account: type a name, email or phone and choose from the list. */
function PersonPicker({ value, onChange }: { value: Person | null; onChange: (p: Person | null) => void }) {
    const [q, setQ] = useState('');
    const [results, setResults] = useState<Person[] | null>(null);
    const [searching, setSearching] = useState(false);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        if (timer.current) clearTimeout(timer.current);
        if (q.trim().length < 2) return; // the list is hidden below 2 characters
        timer.current = setTimeout(() => {
            setSearching(true);
            call<Person[]>(`/api/admin/staff/search?q=${encodeURIComponent(q.trim())}`)
                .then(setResults).catch(() => setResults([])).finally(() => setSearching(false));
        }, 300);
        return () => { if (timer.current) clearTimeout(timer.current); };
    }, [q]);

    if (value) return (
        <div className="flex items-center" style={{ gap: '0.5rem', padding: '0.5rem 0.75rem', border: '1px solid var(--gray-200)', borderRadius: 10, background: 'var(--gray-50)' }}>
            <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 600 }}>{value.name}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{[value.email, value.phone].filter(Boolean).join(' · ')}</div>
            </div>
            <button className="btn btn-ghost btn-sm" onClick={() => { onChange(null); setQ(''); }}>Change</button>
        </div>
    );

    return (
        <div style={{ position: 'relative' }}>
            <input className="form-input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name, email or phone" autoComplete="off" />
            {q.trim().length >= 2 && (
                <div style={{ position: 'absolute', zIndex: 20, top: '105%', left: 0, right: 0, background: 'white', border: '1px solid var(--gray-200)', borderRadius: 10, boxShadow: '0 8px 24px rgba(0,0,0,0.1)', maxHeight: 280, overflowY: 'auto' }}>
                    {searching && !results && <div style={{ padding: '0.6rem 0.75rem', color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Searching…</div>}
                    {results?.length === 0 && (
                        <div style={{ padding: '0.6rem 0.75rem', color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>
                            No DandoEv account matches. They need to sign up in the app or on the website (and verify their email or phone) first.
                        </div>
                    )}
                    {results?.map((p) => (
                        <button key={p.id} type="button" onClick={() => onChange(p)}
                            style={{ display: 'block', width: '100%', textAlign: 'left', padding: '0.55rem 0.75rem', border: 'none', borderBottom: '1px solid var(--gray-100)', background: 'white', cursor: 'pointer' }}>
                            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>
                                {p.name}
                                {p.role !== 'customer' && <span className="badge badge-info" style={{ marginLeft: 6 }}>Staff</span>}
                                {!p.verified && <span className="badge badge-warning" style={{ marginLeft: 6 }}>Not verified</span>}
                            </div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{[p.email, p.phone].filter(Boolean).join(' · ') || '—'}</div>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/** Admin → Settings: staff, their roles, and what each role sees (super admin only). */
export default function StaffRolesPanel({ myId }: { myId?: string }) {
    const [staff, setStaff] = useState<Staff[] | null>(null);
    const [roles, setRoles] = useState<Role[]>([]);
    const [person, setPerson] = useState<Person | null>(null);
    const [roleKey, setRoleKey] = useState('finance_admin');
    const [busy, setBusy] = useState(false);
    const [editing, setEditing] = useState<Role | 'new' | null>(null);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(() => {
        call<Staff[]>('/api/admin/staff').then(setStaff).catch((e) => setMessage({ ok: false, text: e.message }));
        call<Role[]>('/api/admin/staff/roles').then(setRoles).catch(() => null);
    }, []);
    useEffect(() => { load(); }, [load]);

    const roleByKey = (k: string) => roles.find((r) => r.key === k);
    const roleLabel = (k: string) => roleByKey(k)?.name ?? ROLE_LABEL[k as StaffRole] ?? k;

    const save = async (who: { userId?: string; identifier?: string }, newRole: string) => {
        setBusy(true);
        setMessage(null);
        try {
            const d = await call<{ name: string; roleName: string }>('/api/admin/staff', { method: 'POST', body: JSON.stringify({ ...who, role: newRole }) });
            setMessage({ ok: true, text: `${d.name} is now ${newRole === 'customer' ? 'a customer (staff access removed)' : d.roleName}. They need to sign out and in again for it to apply.` });
            setPerson(null);
            load();
        } catch (e) {
            setMessage({ ok: false, text: (e as Error).message });
        } finally {
            setBusy(false);
        }
    };

    const removeRole = async (r: Role) => {
        if (!confirm(`Delete the ${r.name} role?`)) return;
        try { await call(`/api/admin/staff/roles?key=${encodeURIComponent(r.key)}`, { method: 'DELETE' }); load(); }
        catch (e) { setMessage({ ok: false, text: (e as Error).message }); }
    };

    const chosen = roleByKey(roleKey);
    return (
        <div className="animate-fade-in">
            <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Give someone a staff role</h3>
                <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>They must already have a DandoEv account (signed up and verified in the app or on the website). Search for them and pick them from the list.</p>
                <div className="flex items-end" style={{ gap: '0.75rem', flexWrap: 'wrap' }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, flex: 1, minWidth: 260 }}>
                        <span className="form-label">Person</span>
                        <PersonPicker value={person} onChange={setPerson} />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        <span className="form-label">Role</span>
                        <select className="form-select" value={roleKey} onChange={(e) => setRoleKey(e.target.value)}>
                            {roles.map((r) => <option key={r.key} value={r.key}>{r.name}</option>)}
                        </select>
                    </label>
                    <button className="btn btn-primary" disabled={busy || !person} onClick={() => person && save({ userId: person.id }, roleKey)}>Give role</button>
                </div>
                {chosen && <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginTop: '0.75rem' }}><strong>{chosen.name}</strong> sees: {chosen.sections.map(sectionName).join(', ')}.</p>}
            </div>

            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-danger'}`} style={{ marginBottom: '1rem' }}>{message.text}</div>}

            <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                <div className="flex items-center justify-between" style={{ marginBottom: '0.5rem' }}>
                    <div>
                        <h3 style={{ fontWeight: 700 }}>Roles</h3>
                        <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Choose what each role sees in the dashboard, or create new roles. A section you untick is hidden from that role and its pages refuse them.</p>
                    </div>
                    <button className="btn btn-outline btn-sm" onClick={() => setEditing('new')}><Plus size={14} /> New role</button>
                </div>
                {editing === 'new' && <RoleEditor role={null} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
                <div className="table-container" style={{ marginTop: '0.75rem' }}>
                    <table className="table">
                        <thead><tr><th>Role</th><th>Sees</th><th>Staff</th><th></th></tr></thead>
                        <tbody>
                            {roles.map((r) => (
                                <tr key={r.key}>
                                    <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>
                                        {r.name} <RoleInfo role={r} />
                                        {!r.builtIn && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 400 }}>on {ROLE_LABEL[r.base]}</div>}
                                    </td>
                                    <td style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)' }}>{r.key === 'super_admin' ? 'Everything' : `${r.sections.length} of ${ALL_SECTIONS.length} sections`}</td>
                                    <td>{r.staffCount}</td>
                                    <td style={{ whiteSpace: 'nowrap' }}>
                                        <button className="btn btn-ghost btn-sm" onClick={() => setEditing(r)}>Edit</button>
                                        {!r.builtIn && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} onClick={() => removeRole(r)}>Delete</button>}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                {editing && editing !== 'new' && <RoleEditor key={editing.key} role={editing} onCancel={() => setEditing(null)} onDone={() => { setEditing(null); load(); }} />}
            </div>

            <div className="table-container" style={{ borderRadius: 'var(--radius-2xl)' }}>
                <table className="table">
                    <thead><tr><th>Name</th><th>Email / phone</th><th>Role</th><th>Change role</th></tr></thead>
                    <tbody>
                        {!staff && <tr><td colSpan={4} style={{ color: 'var(--gray-500)', padding: '1.5rem' }}>Loading staff…</td></tr>}
                        {staff?.map((s) => {
                            const current = s.roleKey ?? s.role;
                            const r = roleByKey(current);
                            return (
                                <tr key={s.id}>
                                    <td style={{ fontWeight: 600 }}>{s.firstName} {s.lastName}{s.id === myId ? <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}> (you)</span> : null}</td>
                                    <td>{s.email ?? s.phone ?? '—'}</td>
                                    <td style={{ whiteSpace: 'nowrap' }}><span className="badge badge-info">{roleLabel(current)}</span>{r && <RoleInfo role={r} />}</td>
                                    <td>
                                        {s.id === myId ? <span style={{ color: 'var(--gray-400)', fontSize: 'var(--text-xs)' }}>You can&apos;t change your own role</span> : (
                                            <div className="flex" style={{ gap: 6, flexWrap: 'wrap' }}>
                                                <select className="form-select" style={{ maxWidth: 190 }} value={current} disabled={busy}
                                                    onChange={(e) => { const v = e.target.value; if (v !== current && confirm(`Make ${s.firstName} ${roleLabel(v)}?`)) save({ userId: s.id }, v); }}>
                                                    {roles.map((x) => <option key={x.key} value={x.key}>{x.name}</option>)}
                                                    {!r && <option value={current}>{roleLabel(current)}</option>}
                                                </select>
                                                <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} disabled={busy}
                                                    onClick={() => confirm(`Remove ${s.firstName}'s staff access? They keep their customer account.`) && save({ userId: s.id }, 'customer')}>Remove staff access</button>
                                            </div>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
