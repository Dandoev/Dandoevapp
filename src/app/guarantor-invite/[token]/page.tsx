'use client';

import { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { APP_NAME } from '@/lib/constants';
import { formatNaira } from '@/lib/utils';
import { Briefcase, CreditCard, ShieldCheck } from 'lucide-react';

type Invite = {
    applicant: string;
    bikeName: string;
    installmentAmount: number;
    frequency: string;
    tenure: number;
    guarantor: { fullName: string; relationship: string | null; kind: 'civil_servant' | 'family_member' };
    status: string;
    expired: boolean;
    closed: boolean;
    consentText: string;
};

const page: React.CSSProperties = { minHeight: '100vh', background: 'var(--gray-50)' };
const card: React.CSSProperties = { padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' };

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <div style={page}>
            <nav style={{ background: 'var(--primary)', padding: '1rem 0' }}>
                <div className="container-sm text-center">
                    <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.5rem', color: 'var(--white)' }}>{APP_NAME}</span>
                </div>
            </nav>
            <div className="container-sm" style={{ padding: '2rem 1rem' }}>{children}</div>
        </div>
    );
}

function Notice({ icon, title, text }: { icon: string; title: string; text: string }) {
    return (
        <Shell>
            <div className="card card-elevated" style={{ ...card, textAlign: 'center', maxWidth: 480, margin: '0 auto' }}>
                <div style={{ fontSize: '3rem', marginBottom: '0.75rem' }}>{icon}</div>
                <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginBottom: '0.5rem' }}>{title}</h2>
                <p style={{ color: 'var(--gray-600)', lineHeight: 1.6 }}>{text}</p>
            </div>
        </Shell>
    );
}

/** Opened from the SMS / WhatsApp / email invite. No account needed: the link is the key. */
export default function GuarantorInvitePage() {
    const { token } = useParams<{ token: string }>();
    const [invite, setInvite] = useState<Invite | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [step, setStep] = useState(1);
    const [form, setForm] = useState({ fullName: '', phone: '', relationship: '', occupation: '' });
    const [file, setFile] = useState<File | null>(null);
    const [consent, setConsent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<'accepted' | 'declined' | null>(null);

    useEffect(() => {
        fetch(`/api/guarantor-invite/${encodeURIComponent(token)}`)
            .then(async r => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || 'This invite link is not valid.');
                const inv: Invite = d.data;
                setInvite(inv);
                setForm(f => ({ ...f, fullName: inv.guarantor.fullName, relationship: inv.guarantor.kind === 'civil_servant' ? 'Civil Servant' : inv.guarantor.relationship ?? '' }));
            })
            .catch(e => setLoadError(e.message));
    }, [token]);

    if (loadError) return <Notice icon="🔗" title="Link not valid" text={loadError} />;
    if (!invite) return <Shell><div className="text-center" style={{ color: 'var(--gray-500)' }}>Loading…</div></Shell>;
    if (done === 'accepted' || invite.status === 'accepted') return <Notice icon="✅" title="Thank you" text={`You've accepted to be ${invite.applicant}'s guarantor. Our team will check your ID. You can close this page.`} />;
    if (done === 'declined' || invite.status === 'declined') return <Notice icon="👋" title="Response recorded" text={`You've declined to be ${invite.applicant}'s guarantor. We've let them know. You can close this page.`} />;
    if (invite.closed) return <Notice icon="📁" title="Application closed" text="This application is no longer open, so no response is needed." />;
    if (invite.expired) return <Notice icon="⏰" title="Link expired" text={`This link has expired. Ask ${invite.applicant} to have a new one sent to you.`} />;

    const civil = invite.guarantor.kind === 'civil_servant';
    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setForm({ ...form, [k]: e.target.value }); setError(null); };

    const submit = async (decision: 'accept' | 'decline') => {
        if (decision === 'decline' && !confirm(`Decline to be ${invite.applicant}'s guarantor?`)) return;
        setBusy(true);
        setError(null);
        try {
            const body = new FormData();
            body.set('decision', decision);
            if (decision === 'accept') {
                Object.entries(form).forEach(([k, v]) => body.set(k, v));
                if (file) body.set('idDocument', file);
                body.set('consent', String(consent));
            }
            const res = await fetch(`/api/guarantor-invite/${encodeURIComponent(token)}`, { method: 'POST', body });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(d.error || 'Something went wrong. Please try again.');
                if (d.fields?.fullName || d.fields?.phone || d.fields?.relationship || d.fields?.occupation) setStep(1);
                else if (d.fields?.idDocument) setStep(2);
                return;
            }
            setDone(d.data.status);
        } catch {
            setError('Could not reach the server. Check your connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    const step1Ok = form.fullName.trim().length >= 3 && /^\+?\d{10,14}$/.test(form.phone.replace(/[^\d+]/g, '')) && form.relationship && (!civil || form.occupation.trim().length >= 2);

    return (
        <Shell>
            <div className="card card-elevated" style={{ ...card, marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', color: 'var(--primary)', fontWeight: 700, fontSize: 'var(--text-xs)', textTransform: 'uppercase' }}>
                    <ShieldCheck size={16} /> Guarantor request
                </div>
                <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                    <strong>{invite.applicant}</strong> named you, <strong>{invite.guarantor.fullName}</strong>, as their {civil ? 'civil-servant' : 'family'} guarantor for a <strong>{invite.bikeName}</strong> on a {invite.tenure}-month plan.
                </p>
                {invite.installmentAmount > 0 && (
                    <div style={{ background: 'var(--white)', padding: '1rem', borderRadius: 'var(--radius-lg)', marginTop: '1rem' }}>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 600, textTransform: 'uppercase' }}>Their payments</div>
                        <div style={{ fontWeight: 800, color: 'var(--primary)', fontSize: 'var(--text-lg)' }}>
                            {formatNaira(invite.installmentAmount)} <span style={{ fontSize: 'var(--text-sm)', fontWeight: 500, color: 'var(--gray-600)' }}>{invite.frequency.toLowerCase()}</span>
                        </div>
                    </div>
                )}
            </div>

            {error && <div className="alert alert-danger" role="alert" style={{ marginBottom: '1rem' }}>{error}</div>}

            {step === 1 && (
                <div className="card animate-fade-in-right" style={card}>
                    <h2 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Step 1 of 3: Your details</h2>
                    <div className="flex flex-col gap-4">
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-name">Full name</label>
                            <input id="g-name" className="form-input" value={form.fullName} onChange={set('fullName')} placeholder="As it appears on your ID" autoComplete="name" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-phone">Phone number</label>
                            <input id="g-phone" className="form-input" value={form.phone} onChange={set('phone')} placeholder="080…" type="tel" autoComplete="tel" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-rel">Relationship to {invite.applicant}</label>
                            {civil ? (
                                <input id="g-rel" className="form-input" value="Civil Servant" disabled />
                            ) : (
                                <select id="g-rel" className="form-select" value={form.relationship} onChange={set('relationship')}>
                                    <option value="">Select</option>
                                    {['Parent', 'Sibling', 'Spouse', 'Child', 'Relative'].map(r => <option key={r}>{r}</option>)}
                                </select>
                            )}
                        </div>
                        {civil && (
                            <div className="form-group">
                                <label className="form-label" htmlFor="g-occ">Ministry, agency or employer</label>
                                <input id="g-occ" className="form-input" value={form.occupation} onChange={set('occupation')} placeholder="e.g. Lagos State Ministry of Health" />
                            </div>
                        )}
                        <button onClick={() => setStep(2)} disabled={!step1Ok} className="btn btn-primary w-full" style={{ marginTop: '0.5rem' }}>Continue</button>
                        <button onClick={() => submit('decline')} disabled={busy} className="btn btn-ghost w-full">I don&apos;t want to be a guarantor</button>
                    </div>
                </div>
            )}

            {step === 2 && (
                <div className="card animate-fade-in-right" style={card}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                        {civil ? <Briefcase size={20} color="var(--primary)" /> : <CreditCard size={20} color="var(--primary)" />}
                        <h2 style={{ fontWeight: 700 }}>Step 2 of 3: {civil ? 'Work ID' : 'Identity document'}</h2>
                    </div>
                    <div className="flex flex-col gap-4">
                        <label className="form-label" htmlFor="g-id">
                            {civil ? 'Upload your government work ID or employment letter' : 'Upload a valid ID (NIN slip, national ID card, passport or driver’s licence)'}
                        </label>
                        <label htmlFor="g-id" style={{ position: 'relative', border: '2px dashed var(--gray-300)', padding: '2rem', borderRadius: 'var(--radius-lg)', textAlign: 'center', background: 'var(--gray-50)', cursor: 'pointer', display: 'block' }}>
                            <div style={{ color: file ? 'var(--gray-800)' : 'var(--gray-400)', fontSize: 'var(--text-sm)' }}>
                                {file ? `📎 ${file.name}` : 'Tap to take a photo or choose a file (JPG, PNG or PDF, up to 8 MB)'}
                            </div>
                            <input id="g-id" type="file" accept="image/jpeg,image/png,application/pdf" capture="environment"
                                style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }}
                                onChange={e => { setFile(e.target.files?.[0] ?? null); setError(null); }} />
                        </label>
                        <div className="alert alert-info" style={{ fontSize: 'var(--text-xs)' }}>
                            Your document is stored privately and only seen by {APP_NAME} staff checking this application.
                        </div>
                        <div style={{ display: 'flex', gap: '1rem' }}>
                            <button onClick={() => setStep(1)} className="btn btn-ghost" style={{ flex: 1 }}>Back</button>
                            <button onClick={() => setStep(3)} disabled={!file || file.size > 8 * 1024 * 1024} className="btn btn-primary" style={{ flex: 2 }}>Continue</button>
                        </div>
                        {file && file.size > 8 * 1024 * 1024 && <div style={{ color: 'var(--danger)', fontSize: 'var(--text-xs)' }}>That file is larger than 8 MB.</div>}
                    </div>
                </div>
            )}

            {step === 3 && (
                <div className="card animate-fade-in-right" style={card}>
                    <h2 style={{ fontWeight: 700, marginBottom: '1.5rem' }}>Step 3 of 3: Agreement</h2>
                    <div className="alert alert-warning" style={{ fontSize: 'var(--text-sm)', marginBottom: '1.5rem' }}>
                        <strong>Please read:</strong> as a guarantor you take responsibility for {invite.applicant}&apos;s plan if they stop paying.
                    </div>
                    <label style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', cursor: 'pointer', marginBottom: '1.5rem', fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                        <input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} style={{ marginTop: '0.25rem', width: 20, height: 20, accentColor: 'var(--primary)' }} />
                        <span>{invite.consentText}</span>
                    </label>
                    <div style={{ display: 'flex', gap: '1rem' }}>
                        <button onClick={() => setStep(2)} className="btn btn-ghost" disabled={busy} style={{ flex: 1 }}>Back</button>
                        <button onClick={() => submit('accept')} className="btn btn-primary" disabled={busy || !consent} style={{ flex: 2 }}>
                            {busy ? 'Submitting…' : 'Accept and submit'}
                        </button>
                    </div>
                </div>
            )}
        </Shell>
    );
}
