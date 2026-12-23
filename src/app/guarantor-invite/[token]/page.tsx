'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { APP_NAME, NIGERIAN_STATES } from '@/lib/constants';
import { formatNaira } from '@/lib/utils';
import { Briefcase, Camera, Home, ShieldCheck } from 'lucide-react';

type Invite = {
    applicant: string;
    bikeName: string;
    installmentAmount: number;
    frequency: string;
    tenure: number | null;
    guarantor: { fullName: string; relationship: string | null; kind: 'family_friend' | 'professional'; jobType: string | null };
    status: string;
    expired: boolean;
    closed: boolean;
    consentText: string;
    certificate: {
        reference: string; applicant: string; guarantor: string; relationship: string | null;
        asset: string | null; principal: number | null; identity: string; signedAt: string | null;
    } | null;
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

const RELATIONSHIPS = ['Parent', 'Sibling', 'Spouse', 'Child', 'Relative', 'Friend', 'Employer / boss', 'Colleague', 'Neighbour', 'Other'];
const MAX = 8 * 1024 * 1024;
/** Too big to send: only PDFs (photos are shrunk before sending). */
const tooBig = (f: File | null) => !!f && f.size > MAX && !f.type.startsWith('image/');

/**
 * Phone photos are often 3–8 MB each; four of them together are slow to send on a weak
 * connection. Shrink photos to at most 1600 px as JPEG before sending (PDFs are left alone).
 * If the browser can't read the photo, the original is sent.
 */
async function shrinkPhoto(file: File): Promise<File> {
    if (!file.type.startsWith('image/') || file.size < 400 * 1024) return file;
    // Some phone browsers can't use createImageBitmap on a camera photo: fall back to an <img>.
    const decode = async (): Promise<{ src: CanvasImageSource; w: number; h: number; done: () => void }> => {
        try {
            const b = await createImageBitmap(file);
            return { src: b, w: b.width, h: b.height, done: () => b.close() };
        } catch {
            const url = URL.createObjectURL(file);
            const img = new Image();
            img.src = url;
            await img.decode();
            return { src: img, w: img.naturalWidth, h: img.naturalHeight, done: () => URL.revokeObjectURL(url) };
        }
    };
    try {
        const pic = await decode();
        const scale = Math.min(1, 1400 / Math.max(pic.w, pic.h));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(pic.w * scale);
        canvas.height = Math.round(pic.h * scale);
        canvas.getContext('2d')!.drawImage(pic.src, 0, 0, canvas.width, canvas.height);
        pic.done();
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.8));
        if (!blob || blob.size >= file.size) return file;
        return new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' });
    } catch {
        return file;
    }
}

const FILE_LABEL: Record<string, string> = { photo: 'your photo', addressProof: 'the proof of address', workplaceProof: 'the proof of workplace', idDocument: 'the ID document' };
const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;
/** The server's limit per file is 8 MB, and the whole form must stay well under the 25 MB the web server takes. */
const MAX_TOTAL = 20 * 1024 * 1024;

/** A document: chosen from the photo gallery or files, or taken with the camera (the phone offers all three). */
function FileBox({ id, label, hint, file, onChange, accept }: { id: string; label: string; hint: string; file: File | null; onChange: (f: File | null) => void; accept: string }) {
    // A picture of what was chosen, so the guarantor can check it before sending (PDFs show a label).
    const preview = useMemo(() => (file && file.type.startsWith('image/') ? URL.createObjectURL(file) : null), [file]);
    useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
    return (
        <div className="form-group">
            <label className="form-label" htmlFor={id}>{label}</label>
            <label htmlFor={id} style={{ position: 'relative', border: '2px dashed var(--gray-300)', padding: file ? '0.75rem' : '1.25rem', borderRadius: 'var(--radius-lg)', textAlign: file ? 'left' : 'center', background: 'var(--gray-50)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '1rem' }}>
                {preview && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={preview} alt={label} style={{ width: 96, height: 72, objectFit: 'cover', borderRadius: 'var(--radius-md)', border: '1px solid var(--gray-200)', flexShrink: 0 }} />
                )}
                {file && !preview && <div style={{ width: 96, height: 72, borderRadius: 'var(--radius-md)', background: 'var(--gray-200)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 700, color: 'var(--gray-600)', flexShrink: 0 }}>PDF</div>}
                <div style={{ color: file ? 'var(--gray-800)' : 'var(--gray-500)', fontSize: 'var(--text-sm)', flex: 1 }}>
                    {file ? <><div style={{ fontWeight: 600, wordBreak: 'break-all' }}>{file.name}</div><div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>Tap to choose a different file</div></> : hint}
                </div>
                <input id={id} type="file" accept={accept}
                    style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }}
                    onChange={e => onChange(e.target.files?.[0] ?? null)} />
            </label>
            {tooBig(file) && <div style={{ color: 'var(--danger)', fontSize: 'var(--text-xs)', marginTop: 4 }}>That file is larger than 8 MB.</div>}
        </div>
    );
}

/** After accepting: the co-signing certificate (can be printed or saved as PDF). */
function Certificate({ c }: { c: NonNullable<Invite['certificate']> }) {
    const row = (k: string, v: React.ReactNode, color?: string) => (
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', padding: '0.7rem 0', borderTop: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
            <span style={{ color: 'var(--gray-500)' }}>{k}</span>
            <span style={{ fontWeight: 700, textAlign: 'right', color: color ?? 'var(--gray-900)' }}>{v}</span>
        </div>
    );
    const signed = c.signedAt ? new Date(c.signedAt).toUTCString().replace('GMT', 'GMT') : '—';
    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)', padding: '1.5rem 1rem' }}>
            <div className="card card-elevated" style={{ maxWidth: 480, margin: '0 auto', padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', textAlign: 'center' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src="/logo.png" alt={APP_NAME} style={{ height: 72, margin: '0 auto 0.75rem', objectFit: 'contain' }} />
                <div style={{ background: 'var(--gray-100)', borderRadius: 'var(--radius-full)', padding: '0.5rem 1rem', fontFamily: 'monospace', fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-700)', wordBreak: 'break-all' }}>
                    REF #{c.reference}
                </div>
                <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, margin: '1.25rem 0 0.5rem', lineHeight: 1.2 }}>Digital Co-Signing Executed</h1>
                <p style={{ color: 'var(--gray-600)', lineHeight: 1.6, fontSize: 'var(--text-sm)' }}>
                    Your identity and guarantor undertaking for <strong>{c.applicant}</strong> have been securely recorded under {APP_NAME}&apos;s NDPR data protection standards.
                </p>
                <div style={{ border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-xl)', padding: '0.25rem 1rem 0.5rem', margin: '1.25rem 0', textAlign: 'left' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '0.75rem 0', fontSize: 'var(--text-xs)', letterSpacing: '0.06em' }}>
                        <span style={{ color: 'var(--gray-500)', fontWeight: 700 }}>CERTIFICATE SPECIFICATION</span>
                        <span style={{ color: 'var(--success)', fontWeight: 800, fontFamily: 'monospace' }}>LEGALLY BINDING</span>
                    </div>
                    {row('Verified Guarantor:', c.guarantor)}
                    {row('Relationship:', c.relationship ?? '—')}
                    {row('Financed Asset:', c.asset ?? 'DandoEV bike plan', 'var(--primary)')}
                    {c.principal ? row('Financed Principal:', formatNaira(c.principal)) : null}
                    {row('Identity Verification:', c.identity, 'var(--success)')}
                    {row('Timestamp:', <span style={{ fontFamily: 'monospace', fontWeight: 500 }}>{signed}</span>)}
                </div>
                <button className="btn btn-outline w-full" onClick={() => window.print()} style={{ marginBottom: '0.75rem' }}>🖨 Print certificate</button>
                <Link className="btn btn-primary w-full" href="/">Return to {APP_NAME} →</Link>
            </div>
        </div>
    );
}

/** The guarantor's own photo, with a preview so they can check it before sending. */
function PhotoBox({ file, onChange }: { file: File | null; onChange: (f: File | null) => void }) {
    const preview = useMemo(() => (file ? URL.createObjectURL(file) : null), [file]);
    useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);
    return (
        <div className="form-group">
            <label className="form-label" htmlFor="g-photo">Your photo</label>
            <label htmlFor="g-photo" style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '1rem', border: '2px dashed var(--gray-300)', padding: '1rem', borderRadius: 'var(--radius-lg)', background: 'var(--gray-50)', cursor: 'pointer' }}>
                <div style={{ width: 72, height: 72, borderRadius: '50%', overflow: 'hidden', flexShrink: 0, background: 'var(--gray-200)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {preview ? <img src={preview} alt="Your photo" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <Camera size={28} color="var(--gray-500)" />}
                </div>
                <div style={{ fontSize: 'var(--text-sm)', color: file ? 'var(--gray-800)' : 'var(--gray-500)' }}>
                    {file ? 'Tap to take a different photo' : 'Take a clear photo of your face: good light, no sunglasses or cap'}
                </div>
                <input id="g-photo" type="file" accept="image/jpeg,image/png,image/webp" capture="user"
                    style={{ opacity: 0, position: 'absolute', inset: 0, cursor: 'pointer' }}
                    onChange={e => onChange(e.target.files?.[0] ?? null)} />
            </label>
        </div>
    );
}

/** Opened from the SMS / WhatsApp / email invite. No account needed: the link is the key. */
export default function GuarantorInvitePage() {
    const { token } = useParams<{ token: string }>();
    const [invite, setInvite] = useState<Invite | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [step, setStep] = useState(1);
    const [form, setForm] = useState({ fullName: '', phone: '', relationship: '', nin: '', address: '', state: '', occupation: '' });
    const [files, setFiles] = useState<{ photo: File | null; addressProof: File | null; workplaceProof: File | null; idDocument: File | null }>({ photo: null, addressProof: null, workplaceProof: null, idDocument: null });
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
                setForm(f => ({ ...f, fullName: inv.guarantor.fullName, relationship: inv.guarantor.relationship ?? '' }));
            })
            .catch(e => setLoadError(e.message));
    }, [token]);

    if (loadError) return <Notice icon="🔗" title="Link not valid" text={loadError} />;
    if (!invite) return <Shell><div className="text-center" style={{ color: 'var(--gray-500)' }}>Loading…</div></Shell>;
    if ((done === 'accepted' || invite.status === 'accepted') && invite.certificate) return <Certificate c={invite.certificate} />;
    if (done === 'accepted' || invite.status === 'accepted') return <Notice icon="✅" title="Thank you" text={`You've accepted to be ${invite.applicant}'s guarantor. You can close this page.`} />;
    if (done === 'declined' || invite.status === 'declined') return <Notice icon="👋" title="Response recorded" text={`You've declined to be ${invite.applicant}'s guarantor. We've let them know. You can close this page.`} />;
    if (invite.closed) return <Notice icon="📁" title="Application closed" text="This application is no longer open, so no response is needed." />;
    if (invite.expired) return <Notice icon="⏰" title="Link expired" text={`This link has expired. Ask ${invite.applicant} to have a new one sent to you.`} />;

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => { setForm({ ...form, [k]: e.target.value }); setError(null); };
    const setFile = (k: keyof typeof files) => (f: File | null) => { setFiles({ ...files, [k]: f }); setError(null); };

    const submit = async (decision: 'accept' | 'decline') => {
        if (decision === 'decline' && !confirm(`Decline to be ${invite.applicant}'s guarantor?`)) return;
        setBusy(true);
        setError(null);
        let sentBytes = 0;
        let fileCount = 0;
        try {
            const body = new FormData();
            body.set('decision', decision);
            if (decision === 'accept') {
                Object.entries(form).forEach(([k, v]) => body.set(k, v));
                for (const [k, v] of Object.entries(files)) {
                    if (!v) continue;
                    const f = await shrinkPhoto(v);
                    if (f.size > MAX) {
                        setError(`${FILE_LABEL[k] ?? 'One document'} is too big (${mb(f.size)}; at most 8 MB). Take a new photo of it with the camera instead of using a scan or screenshot.`.replace(/^./, (c) => c.toUpperCase()));
                        setStep(2);
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                        return;
                    }
                    body.set(k, f);
                    sentBytes += f.size;
                    fileCount++;
                }
                if (sentBytes > MAX_TOTAL) {
                    setError(`Your documents are too big to send together (${mb(sentBytes)}). Take new photos with the camera (not scans, screenshots or PDFs) and try again.`);
                    setStep(2);
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                    return;
                }
                body.set('consent', String(consent));
            }
            let res: Response;
            try {
                res = await fetch(`/api/guarantor-invite/${encodeURIComponent(token)}`, { method: 'POST', body });
            } catch {
                // The form never got an answer: tell staff (a tiny request that usually gets through).
                fetch(`/api/guarantor-invite/${encodeURIComponent(token)}/report`, {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
                    body: JSON.stringify({ bytes: sentBytes, files: fileCount, online: navigator.onLine }),
                }).catch(() => null);
                setError(!navigator.onLine
                    ? 'You are offline. Connect to the internet and press Accept and submit again: your answers are still here.'
                    : `Your form did not get through: the connection dropped while sending ${sentBytes ? `${mb(sentBytes)} of photos` : 'it'}. Your answers are still here. Move to a stronger signal or Wi-Fi and press Accept and submit again.`);
                window.scrollTo({ top: 0, behavior: 'smooth' });
                return;
            }
            const d = await res.json().catch(() => ({}));
            if (!res.ok) {
                if (!d.error) {
                    // Refused before it reached the app (e.g. too large for the web server): tell staff too.
                    fetch(`/api/guarantor-invite/${encodeURIComponent(token)}/report`, {
                        method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
                        body: JSON.stringify({ bytes: sentBytes, files: fileCount, online: true, httpStatus: res.status }),
                    }).catch(() => null);
                }
                setError(d.error || (res.status === 413
                    ? `Your documents are too big to send (${mb(sentBytes)}). Take new photos with the camera (not scans, screenshots or PDFs) and try again.`
                    : `Something went wrong (error ${res.status}). Please try again in a few minutes.`));
                window.scrollTo({ top: 0, behavior: 'smooth' });
                const f = d.fields ?? {};
                if (f.fullName || f.phone || f.relationship || f.nin || f.address || f.state || f.occupation) setStep(1);
                else if (f.photo || f.addressProof || f.workplaceProof || f.idDocument) setStep(2);
                return;
            }
            // Accepted: load the co-signing certificate.
            if (d.data.status === 'accepted') {
                const fresh = await fetch(`/api/guarantor-invite/${encodeURIComponent(token)}`).then(r => r.json()).catch(() => null);
                if (fresh?.data) setInvite(fresh.data);
            }
            setDone(d.data.status);
        } catch {
            setError('Something went wrong on this page. Please press Accept and submit again; if it keeps happening, reload the page.');
        } finally {
            setBusy(false);
        }
    };

    // What still needs doing on each step, so Continue can say so instead of staying greyed out.
    const step1Missing = [
        form.fullName.trim().split(/\s+/).length < 2 && 'Type your full name (first and last name, as on your NIN).',
        !/^\+?\d{10,14}$/.test(form.phone.replace(/[^\d+]/g, '')) && 'Type your phone number (e.g. 08031234567).',
        !/^\d{11}$/.test(form.nin.replace(/\D/g, '')) && 'Type your NIN: 11 numbers. Dial *346# to see it.',
        !form.relationship && `Choose your relationship to ${invite.applicant}.`,
        form.address.trim().length < 8 && 'Type your home address (house number, street and area).',
        !form.state && 'Choose your state.',
        form.occupation.trim().length < 2 && 'Say where you work.',
    ].filter(Boolean) as string[];
    const step2Missing = [
        !files.photo && 'Add a photo of your face.',
        !files.addressProof && 'Add a photo of your proof of address (utility bill or bank statement).',
        !files.workplaceProof && 'Add your proof of workplace (work ID, staff letter or business document).',
        Object.values(files).some(tooBig) && 'One of your PDF files is larger than 8 MB: choose a smaller file, or take a photo of it instead.',
    ].filter(Boolean) as string[];
    const goTo = (next: number, missing: string[]) => {
        if (missing.length) { setError(missing.length > 1 ? `${missing[0]} (${missing.length - 1} more to fix)` : missing[0]); window.scrollTo({ top: 0, behavior: 'smooth' }); return; }
        setError(null);
        setStep(next);
        window.scrollTo({ top: 0 });
    };

    return (
        <Shell>
            <div className="card card-elevated" style={{ ...card, marginBottom: '1.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.75rem', color: 'var(--primary)', fontWeight: 700, fontSize: 'var(--text-xs)', textTransform: 'uppercase' }}>
                    <ShieldCheck size={16} /> Guarantor request
                </div>
                <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                    <strong>{invite.applicant}</strong> named you, <strong>{invite.guarantor.fullName}</strong>, as their {invite.guarantor.kind === 'professional' ? <strong>working-person guarantor{invite.guarantor.jobType ? ` (${invite.guarantor.jobType.toLowerCase()})` : ''}</strong> : <strong>family / friend guarantor</strong>} for a <strong>{invite.bikeName}</strong>{invite.tenure ? ` on a ${invite.tenure}-month plan` : ' payment plan'}.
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
                            <input id="g-name" className="form-input" value={form.fullName} onChange={set('fullName')} placeholder="Exactly as on your NIN" autoComplete="name" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-phone">Phone number</label>
                            <input id="g-phone" className="form-input" value={form.phone} onChange={set('phone')} placeholder="080…" type="tel" autoComplete="tel" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-nin">NIN (11 numbers)</label>
                            <input id="g-nin" className="form-input" value={form.nin} onChange={set('nin')} inputMode="numeric" maxLength={11} placeholder="Dial *346# to see your NIN" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-rel">Relationship to {invite.applicant}</label>
                            <select id="g-rel" className="form-select" value={form.relationship} onChange={set('relationship')}>
                                <option value="">Select</option>
                                {RELATIONSHIPS.map(r => <option key={r}>{r}</option>)}
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-addr">Home address</label>
                            <input id="g-addr" className="form-input" value={form.address} onChange={set('address')} placeholder="House number, street, area" autoComplete="street-address" />
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-state">State</label>
                            <select id="g-state" className="form-select" value={form.state} onChange={set('state')}>
                                <option value="">Select</option>
                                {NIGERIAN_STATES.map(s => <option key={s}>{s}</option>)}
                            </select>
                        </div>
                        <div className="form-group">
                            <label className="form-label" htmlFor="g-occ">{invite.guarantor.kind === 'professional' ? 'Your employer or business, and your job' : 'Where do you work?'}</label>
                            <input id="g-occ" className="form-input" value={form.occupation} onChange={set('occupation')} placeholder="e.g. Teacher at Lagos State Ministry of Education, or own shop in Ikeja" />
                        </div>
                        <button onClick={() => goTo(2, step1Missing)} className="btn btn-primary w-full" style={{ marginTop: '0.5rem' }}>Continue</button>
                        <button onClick={() => submit('decline')} disabled={busy} className="btn btn-ghost w-full">I don&apos;t want to be a guarantor</button>
                    </div>
                </div>
            )}

            {step === 2 && (
                <div className="card animate-fade-in-right" style={card}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem' }}>
                        <Home size={20} color="var(--primary)" />
                        <h2 style={{ fontWeight: 700 }}>Step 2 of 3: Photos</h2>
                    </div>
                    <div className="flex flex-col gap-4">
                        <PhotoBox file={files.photo} onChange={setFile('photo')} />
                        <FileBox id="g-addr-proof" label="Proof of address" accept="image/jpeg,image/png,image/webp"
                            hint="A photo of a utility bill (e.g. electricity) or bank statement from the last 3 months, showing your name and address"
                            file={files.addressProof} onChange={setFile('addressProof')} />
                        <FileBox id="g-work-proof" label="Proof of workplace" accept="image/jpeg,image/png,image/webp,application/pdf"
                            hint="Work ID card, staff letter, or a business / shop document"
                            file={files.workplaceProof} onChange={setFile('workplaceProof')} />
                        <FileBox id="g-id" label="ID card (optional)" accept="image/jpeg,image/png,application/pdf"
                            hint="NIN slip, national ID card, passport or driver’s licence"
                            file={files.idDocument} onChange={setFile('idDocument')} />
                        <div className="alert alert-info" style={{ fontSize: 'var(--text-xs)', display: 'flex', gap: 8 }}>
                            <Briefcase size={14} style={{ flexShrink: 0, marginTop: 2 }} />
                            Your NIN and documents are checked automatically and stored privately. They are only used for this application.
                        </div>
                        <div style={{ display: 'flex', gap: '1rem' }}>
                            <button onClick={() => { setError(null); setStep(1); }} className="btn btn-ghost" style={{ flex: 1 }}>Back</button>
                            <button onClick={() => goTo(3, step2Missing)} className="btn btn-primary" style={{ flex: 2 }}>Continue</button>
                        </div>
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
                        <input type="checkbox" checked={consent} onChange={e => { setConsent(e.target.checked); setError(null); }} style={{ marginTop: '0.25rem', width: 20, height: 20, accentColor: 'var(--primary)' }} />
                        <span>{invite.consentText}</span>
                    </label>
                    <div style={{ display: 'flex', gap: '1rem' }}>
                        <button onClick={() => { setError(null); setStep(2); }} className="btn btn-ghost" disabled={busy} style={{ flex: 1 }}>Back</button>
                        <button onClick={() => (consent ? submit('accept') : setError('Tick the box above to agree, then tap Accept and submit.'))} className="btn btn-primary" disabled={busy} style={{ flex: 2 }}>
                            {busy ? 'Sending… please wait' : 'Accept and submit'}
                        </button>
                    </div>
                </div>
            )}
        </Shell>
    );
}
