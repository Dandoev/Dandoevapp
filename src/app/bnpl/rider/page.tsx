'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useWorkDetails, WorkAreaField, WorkDetailsCard, WorkTypeField } from '@/components/WorkDetails';
import { Bike, CheckCircle2, Clock, AlertTriangle, ImageIcon, Video } from 'lucide-react';

const BNPL_STEPS = ['Rider', 'Personal Info', 'Identity (KYC)', 'Financial', 'Loan Terms', 'Guarantor', 'Submit'];

function Stepper({ current }: { current: number }) {
    return (
        <div className="stepper" style={{ marginBottom: '2rem' }}>
            {BNPL_STEPS.map((label, i) => (
                <div key={i} className="stepper-step">
                    <div className={`stepper-dot ${i < current ? 'completed' : i === current ? 'active' : ''}`}>
                        {i < current ? '✓' : i + 1}
                    </div>
                    <span className="stepper-label">{label}</span>
                    {i < BNPL_STEPS.length - 1 && <div className={`stepper-line ${i < current ? 'completed' : ''}`} />}
                </div>
            ))}
        </div>
    );
}

type Platform = { id: string; name: string; logoUrl: string | null; requiresRiderId: boolean; riderIdLabel: string | null; instructions: string | null };
type Verification = { id: string; status: 'pending' | 'needs_info' | 'verified' | 'rejected' | 'expired'; rejectionReason: string | null; expiresAt: string | null; platform: { id: string; name: string } };

const IMAGE_MAX_MB = 8;
const VIDEO_MAX_MB = 40;

function FilePicker({ id, label, hint, accept, file, onChange, required, icon }: {
    id: string; label: string; hint: string; accept: string; file: File | null;
    onChange: (f: File | null) => void; required?: boolean; icon: React.ReactNode;
}) {
    const [preview, setPreview] = useState<string | null>(null);
    useEffect(() => {
        if (!file || !file.type.startsWith('image/')) { setPreview(null); return; }
        const url = URL.createObjectURL(file);
        setPreview(url);
        return () => URL.revokeObjectURL(url);
    }, [file]);

    return (
        <label htmlFor={id} style={{
            display: 'flex', gap: '1rem', alignItems: 'center', padding: '1rem', cursor: 'pointer',
            borderRadius: 'var(--radius-xl)', border: file ? '2px solid var(--success)' : '2px dashed var(--gray-300)',
            background: file ? 'var(--success-bg)' : 'var(--gray-50)',
        }}>
            <div style={{ width: 56, height: 56, borderRadius: 'var(--radius-lg)', overflow: 'hidden', flex: 'none', display: 'grid', placeItems: 'center', background: 'var(--white)', color: 'var(--gray-400)' }}>
                {preview ? <img src={preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : file ? <CheckCircle2 size={24} color="var(--success)" /> : icon}
            </div>
            <div style={{ minWidth: 0, flex: 1 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label} {required ? <span style={{ color: 'var(--danger)' }}>*</span> : <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>(optional)</span>}</div>
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file ? file.name : hint}</div>
            </div>
            <input id={id} type="file" accept={accept} style={{ display: 'none' }} onChange={e => onChange(e.target.files?.[0] ?? null)} />
        </label>
    );
}

export default function RiderVerificationPage() {
    const router = useRouter();
    const [platforms, setPlatforms] = useState<Platform[]>([]);
    const [verifications, setVerifications] = useState<Verification[]>([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);

    const [platformId, setPlatformId] = useState('');
    const [riderId, setRiderId] = useState('');
    const [platformPhone, setPlatformPhone] = useState('');
    const [profileShot, setProfileShot] = useState<File | null>(null);
    const [activityShot, setActivityShot] = useState<File | null>(null);
    // Month they started on the platform, YYYY-MM (Level 1)
    const [startedAt, setStartedAt] = useState('');
    const work = useWorkDetails();
    const [recording, setRecording] = useState<File | null>(null);
    const [confirmed, setConfirmed] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState('');

    const load = async () => {
        setLoading(true);
        try {
            const [p, v] = await Promise.all([
                fetch('/api/rider-platforms', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : { data: [] })),
                fetch('/api/rider-verification', { credentials: 'same-origin' }).then(r => (r.ok ? r.json() : { data: [] })),
            ]);
            setPlatforms(p.data || []);
            setVerifications(v.data || []);
            const open = (v.data || []).some((x: Verification) => x.status === 'pending' || (x.status === 'verified' && (!x.expiresAt || new Date(x.expiresAt) > new Date())));
            setShowForm(!open);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => { load(); }, []);

    const platform = platforms.find(p => p.id === platformId);
    const latest = verifications[0];
    const canContinue = verifications.some(v => v.status === 'pending' || (v.status === 'verified' && (!v.expiresAt || new Date(v.expiresAt) > new Date())));

    const tooBig = (f: File | null, mb: number) => !!f && f.size > mb * 1024 * 1024;
    const startedOk = /^\d{4}-\d{2}$/.test(startedAt) && startedAt <= new Date().toISOString().slice(0, 7);
    const formValid = !!platform && !!activityShot && startedOk && work.complete && confirmed && (!platform.requiresRiderId || riderId.trim().length > 0)
        && !tooBig(profileShot, IMAGE_MAX_MB) && !tooBig(activityShot, IMAGE_MAX_MB) && !tooBig(recording, VIDEO_MAX_MB);

    const submit = async () => {
        if (!formValid || !platform) return;
        setSubmitting(true);
        setError('');
        const body = new FormData();
        body.set('platformId', platform.id);
        if (riderId.trim()) body.set('riderId', riderId.trim());
        if (platformPhone.trim()) body.set('platformPhone', platformPhone.trim());
        if (profileShot) body.set('profileScreenshot', profileShot);
        body.set('activityScreenshot', activityShot!);
        body.set('startedAt', startedAt);
        body.set('workType', work.workType);
        body.set('workAreas', JSON.stringify(work.areas));
        if (recording) body.set('recording', recording);
        try {
            const res = await fetch('/api/rider-verification', { method: 'POST', body, credentials: 'same-origin' });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { setError(d.error || 'Could not submit your verification.'); return; }
            setProfileShot(null); setActivityShot(null); setRecording(null); setConfirmed(false);
            work.load();
            await load();
        } catch {
            setError('Could not reach DandoEv. Check your connection and try again.');
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center gap-4">
                    <Link href="/bikes" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                    <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'var(--text-lg)' }}>Rider Verification</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Step 1 of 7</div>
                    </div>
                </div>
            </nav>

            <div className="container-sm" style={{ padding: '1.5rem 1rem' }}>
                <Stepper current={0} />

                <div style={{ marginBottom: '1.5rem' }}>
                    <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Your work</h1>
                    <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                        DandoEv finances e-bikes for active delivery and ride-hailing riders. Show us you ride for a platform, then we&apos;ll verify your identity.
                    </p>
                </div>

                {loading && <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--gray-400)' }}>Loading…</div>}

                {/* ---- Existing verifications ---- */}
                {!loading && verifications.length > 0 && (
                    <div className="flex flex-col gap-2" style={{ marginBottom: '1rem' }}>
                        {verifications.slice(0, 5).map(v => {
                            const expired = v.status === 'expired' || (v.status === 'verified' && v.expiresAt && new Date(v.expiresAt) < new Date());
                            const tone = expired || v.status === 'rejected' ? 'danger' : v.status === 'verified' ? 'success' : 'warning';
                            return (
                                <div key={v.id} className="card" style={{ padding: '1rem 1.25rem', display: 'flex', gap: '0.75rem', alignItems: 'flex-start', background: `var(--${tone}-bg)` }}>
                                    <span style={{ color: `var(--${tone})`, display: 'flex', paddingTop: 2 }}>
                                        {v.status === 'verified' && !expired ? <CheckCircle2 size={20} /> : v.status === 'pending' ? <Clock size={20} /> : <AlertTriangle size={20} />}
                                    </span>
                                    <div style={{ fontSize: 'var(--text-sm)' }}>
                                        <div style={{ fontWeight: 700 }}>
                                            {v.platform.name}: {expired ? 'verification expired' : v.status === 'verified' ? 'verified' : v.status === 'pending' ? 'under review' : v.status === 'needs_info' ? 'more information needed' : 'not approved'}
                                        </div>
                                        {v.status === 'pending' && <div style={{ color: 'var(--gray-600)' }}>You can continue your application while we review it.</div>}
                                        {v.status === 'verified' && !expired && v.expiresAt && <div style={{ color: 'var(--gray-600)' }}>Valid until {new Date(v.expiresAt).toLocaleDateString('en-NG')}</div>}
                                        {v.rejectionReason && (v.status === 'needs_info' || v.status === 'rejected') && <div style={{ color: 'var(--gray-700)' }}>{v.rejectionReason}</div>}
                                        {expired && <div style={{ color: 'var(--gray-600)' }}>Please submit new screenshots.</div>}
                                    </div>
                                </div>
                            );
                        })}
                        {!showForm && (
                            <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowForm(true)}>+ Add another company</button>
                        )}
                    </div>
                )}

                {/* Already sent their work details: add or change the kind of work and areas here */}
                {!loading && verifications.length > 0 && !showForm && <WorkDetailsCard work={work} />}

                {/* ---- Submission form ---- */}
                {!loading && showForm && (
                    <>
                        {latest && (latest.status === 'needs_info' || latest.status === 'rejected') && (
                            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)', marginBottom: '0.75rem' }}>Send new evidence below.</div>
                        )}

                        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem' }}>
                            <WorkTypeField work={work} />
                            <h3 style={{ fontWeight: 700, margin: '1.25rem 0 1rem' }}>Which company do you ride for?</h3>
                            {platforms.length === 0 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>No platforms are available yet. Please check back soon.</div>}
                            <div className="flex flex-col gap-2">
                                {platforms.map(p => (
                                    <button key={p.id} type="button" onClick={() => setPlatformId(p.id)}
                                        style={{
                                            display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.9rem 1rem',
                                            borderRadius: 'var(--radius-xl)', width: '100%', textAlign: 'left', cursor: 'pointer',
                                            border: platformId === p.id ? '2px solid var(--primary)' : '2px solid var(--gray-200)',
                                            background: platformId === p.id ? 'rgba(45,10,78,0.03)' : 'var(--white)',
                                        }}>
                                        {p.logoUrl
                                            ? <img src={p.logoUrl} alt="" style={{ width: 28, height: 28, borderRadius: 6, objectFit: 'contain' }} />
                                            : <Bike size={22} color={platformId === p.id ? 'var(--primary)' : 'var(--gray-500)'} />}
                                        <span style={{ fontWeight: 600, fontSize: 'var(--text-sm)', flex: 1 }}>{p.name}</span>
                                        <span style={{ width: 20, height: 20, borderRadius: '50%', border: platformId === p.id ? '6px solid var(--primary)' : '2px solid var(--gray-300)' }} />
                                    </button>
                                ))}
                            </div>
                        </div>

                        {platform && (
                            <div className="card card-elevated animate-fade-in-up" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem' }}>
                                <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Your {platform.name} account</h3>
                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                                    {platform.instructions || `Open the ${platform.name} rider app and take screenshots of your profile and your recent activity.`}
                                </p>

                                <div className="flex flex-col gap-4">
                                    <WorkAreaField work={work} />
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="rider-id">
                                            {platform.riderIdLabel || 'Rider ID'} {platform.requiresRiderId ? <span style={{ color: 'var(--danger)' }}>*</span> : <span style={{ color: 'var(--gray-400)', fontWeight: 400 }}>(if you have one)</span>}
                                        </label>
                                        <input id="rider-id" className="form-input" maxLength={100} value={riderId} onChange={e => setRiderId(e.target.value)} />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="platform-phone">Phone number on your {platform.name} account</label>
                                        <input id="platform-phone" className="form-input" inputMode="tel" placeholder="08012345678" maxLength={15}
                                            value={platformPhone} onChange={e => setPlatformPhone(e.target.value.replace(/[^\d+]/g, ''))} />
                                    </div>

                                    <div className="form-group">
                                        <label className="form-label" htmlFor="started-at">When did you start with {platform.name}? <span style={{ color: 'var(--danger)' }}>*</span></label>
                                        <input id="started-at" className="form-input" type="month" max={new Date().toISOString().slice(0, 7)}
                                            value={startedAt} onChange={e => setStartedAt(e.target.value)} />
                                    </div>
                                    <FilePicker id="activity-shot" required label="Dashboard work activity" accept="image/png,image/jpeg,image/webp"
                                        hint="A screenshot of your trips or earnings for the last 30 days" file={activityShot} onChange={setActivityShot} icon={<ImageIcon size={24} />} />
                                    <FilePicker id="profile-shot" label="Profile screenshot (optional)" accept="image/png,image/jpeg,image/webp"
                                        hint="Your name and photo in the rider app" file={profileShot} onChange={setProfileShot} icon={<ImageIcon size={24} />} />
                                    <FilePicker id="recording" label="Screen recording" accept="video/mp4,video/quicktime"
                                        hint={`10–20 seconds: open the app, scroll from profile to activity (max ${VIDEO_MAX_MB} MB)`} file={recording} onChange={setRecording} icon={<Video size={24} />} />

                                    {(tooBig(profileShot, IMAGE_MAX_MB) || tooBig(activityShot, IMAGE_MAX_MB)) && (
                                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>Each screenshot must be under {IMAGE_MAX_MB} MB.</div>
                                    )}
                                    {tooBig(recording, VIDEO_MAX_MB) && (
                                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>The recording must be under {VIDEO_MAX_MB} MB.</div>
                                    )}

                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', lineHeight: 1.6 }}>
                                        Tips: screenshots must be recent (this week), show your full name, and not be edited. A short screen recording helps us approve you faster.
                                    </div>

                                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                                        <input id="rider-confirm" type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)}
                                            style={{ marginTop: '0.2rem', width: 18, height: 18, accentColor: 'var(--primary)' }} />
                                        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                                            These screenshots are from my own {platform.name} account and have not been edited.
                                        </span>
                                    </label>

                                    {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}

                                    <button onClick={submit} disabled={!formValid || submitting} className="btn btn-primary" style={{ opacity: formValid ? 1 : 0.5 }}>
                                        {submitting ? 'Uploading…' : 'Submit for review'}
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}

                <div className="flex justify-between" style={{ marginTop: '1.5rem' }}>
                    <Link href="/bikes" className="btn btn-ghost">Cancel</Link>
                    <button onClick={() => router.push('/bnpl/kyc')} className={`btn btn-primary ${!canContinue ? 'disabled' : ''}`}
                        style={{ opacity: canContinue ? 1 : 0.5, pointerEvents: canContinue ? 'auto' : 'none' }}>
                        Continue to KYC →
                    </button>
                </div>
            </div>
        </div>
    );
}
