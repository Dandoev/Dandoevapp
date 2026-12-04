'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { KYC_DOCUMENT_TYPES } from '@/lib/constants';
import { Lock, CheckCircle2 } from 'lucide-react';
import BvnVerification, { type BvnStatus } from '@/components/bnpl/BvnVerification';
import DocumentUpload, { type DocState } from '@/components/bnpl/DocumentUpload';
import SmileIdVerification from '@/components/bnpl/SmileIdVerification';
import BytidLiveCheck from '@/components/bnpl/BytidLiveCheck';
import AddressVisit from '@/components/bnpl/AddressVisit';

const BNPL_STEPS = ['Rider', 'Personal Info', 'Identity (KYC)', 'Financial', 'Guarantor', 'Loan Terms', 'Submit'];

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

type LevelLimit = { level: 1 | 2 | 3; maxLoan: number; maxBikes: number; needs: string };
type Progress = {
    details: { state: DocState; missing: string[] };
    rider: { state: DocState };
    level1: { state: DocState; bvn: DocState; nin: DocState };
    level2: { state: DocState; nin: DocState; idDocument: DocState; selfie: DocState; method: 'smile_id' | 'bytid' | 'manual' | null };
    level3: { state: DocState; method: 'visit' | 'document' | null };
    verifiedLevel: number;
    limits: { level: number; limits: LevelLimit[]; current: { maxLoan: number; maxBikes: number }; open: { bikes: number; amount: number } };
};

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const allowance = (l: { maxLoan: number; maxBikes: number }) =>
    l.maxBikes <= 0 ? 'not able to apply' : `up to ${l.maxBikes} bike${l.maxBikes === 1 ? '' : 's'} · ${naira(l.maxLoan)}`;

const submitted = (s: DocState | undefined) => s === 'pending' || s === 'verified';

const ADDRESS_TYPES = [
    { id: 'utility_bill', name: 'Utility bill', hint: 'Electricity (PHCN/DisCo), water or waste bill' },
    { id: 'bank_statement', name: 'Bank statement', hint: 'A statement that shows your home address' },
];

function LevelCard({ level, title, subtitle, state, locked, lockedText, unlocks, children }: {
    level: number; title: string; subtitle: string; state: DocState; locked: boolean; lockedText: string; unlocks?: string; children: React.ReactNode;
}) {
    return (
        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem', opacity: locked ? 0.6 : 1 }}>
            <div className="flex justify-between items-start" style={{ gap: '1rem', marginBottom: '1rem' }}>
                <div>
                    <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--primary)' }}>LEVEL {level}</div>
                    <h3 style={{ fontWeight: 700 }}>{title}</h3>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>{subtitle}</p>
                    {unlocks && state !== 'verified' && <p style={{ fontSize: 'var(--text-xs)', color: 'var(--primary)', fontWeight: 600, marginTop: '0.25rem' }}>Unlocks: {unlocks}</p>}
                </div>
                {state === 'verified' ? <span className="badge badge-success">Done</span>
                    : submitted(state) ? <span className="badge badge-warning">In progress</span>
                        : locked ? <span style={{ color: 'var(--gray-400)', display: 'flex' }}><Lock size={18} /></span> : null}
            </div>
            {locked ? <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>{lockedText}</div> : children}
        </div>
    );
}

export default function KYCPage() {
    const router = useRouter();
    const [progress, setProgress] = useState<Progress | null>(null);
    const [bvnStatus, setBvnStatus] = useState<BvnStatus>('unverified');
    const [bvnLast4, setBvnLast4] = useState('');
    const [dateOfBirth, setDateOfBirth] = useState('');
    const [nin, setNin] = useState('');
    const [idType, setIdType] = useState<string>('national_id');
    const [addressType, setAddressType] = useState<string>('utility_bill');
    const [smileAvailable, setSmileAvailable] = useState(true);
    // Bytid's live selfie + NIN check stands in while Smile ID is not set up.
    const [bytidAvailable, setBytidAvailable] = useState(true);
    const [showManual, setShowManual] = useState(false);
    const [visitAvailable, setVisitAvailable] = useState(true);
    const [showBillUpload, setShowBillUpload] = useState(false);
    const [addressPrefill, setAddressPrefill] = useState<{ address?: string; city?: string; state?: string }>({});

    const loadProgress = useCallback(async () => {
        try {
            const r = await fetch('/api/kyc/status', { credentials: 'same-origin' });
            if (r.ok) setProgress((await r.json()).data);
        } catch {}
    }, []);

    useEffect(() => {
        loadProgress();
        try {
            const parsed = JSON.parse(sessionStorage.getItem('bnpl_data') || '{}');
            if (parsed.personalInfo?.dateOfBirth) setDateOfBirth(parsed.personalInfo.dateOfBirth);
            if (parsed.personalInfo) {
                setAddressPrefill({ address: parsed.personalInfo.address, city: parsed.personalInfo.city, state: parsed.personalInfo.state });
            }
            if (parsed.kyc?.nin) setNin(parsed.kyc.nin);
            if (parsed.kyc?.idType) setIdType(parsed.kyc.idType);
            if (parsed.kyc?.addressType) setAddressType(parsed.kyc.addressType);
        } catch {}
    }, [loadProgress]);

    // Tiered, like account limits: Level 1 details + work; Level 2 selfie + NIN, then BVN (Mono);
    // Level 3 proof of address. Each level allows more (Admin → Loan Settings). The rider only needs
    // the level their plan needs: the server checks it when they submit.
    const level = progress?.verifiedLevel ?? 0;
    const detailsDone = progress?.details.state === 'verified';
    const riderDone = submitted(progress?.rider.state);
    const faceDone = progress?.level2.state === 'verified';
    const bvnDone = bvnStatus === 'verified' || progress?.level1.bvn === 'verified';
    const faceCheckAvailable = smileAvailable || bytidAvailable;
    const limitOf = (n: 1 | 2 | 3) => progress?.limits?.limits.find(l => l.level === n);
    const unlocks = (n: 1 | 2 | 3) => { const l = limitOf(n); return l ? allowance(l) : undefined; };
    const canContinue = level >= 1;

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center gap-4">
                    <Link href="/bnpl/personal-info" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                    <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'var(--text-lg)' }}>Verify Your Identity</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Step 3 of 7</div>
                    </div>
                </div>
            </nav>

            <div className="container-sm" style={{ padding: '1.5rem 1rem' }}>
                <Stepper current={2} />

                <div style={{ marginBottom: '1.5rem' }}>
                    <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Identity Verification</h1>
                    <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                        Each level lets you take more bikes and borrow more. Do only what your plan needs; you can come back for more later. Every check is automatic.
                    </p>
                </div>

                {progress?.limits && (
                    <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem', background: 'var(--primary-50, #EEEEFA)' }}>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{level ? `You're on Level ${level}` : 'Not verified yet'}</div>
                        <div style={{ fontWeight: 700, marginTop: '0.2rem' }}>{level ? `You can apply for ${allowance(progress.limits.current)}` : 'Finish Level 1 to apply for a bike'}</div>
                        {progress.limits.open.bikes > 0 && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.2rem' }}>You have {progress.limits.open.bikes} bike{progress.limits.open.bikes === 1 ? '' : 's'} on a plan now.</div>}
                    </div>
                )}

                {/* ---- Level 1: your details and your work ---- */}
                <LevelCard level={1} title="Your details and work" subtitle="Your name, phone, address and date of birth (email optional), then the company you ride for, when you started and your dashboard."
                    state={level >= 1 ? 'verified' : detailsDone || riderDone ? 'pending' : 'not_started'} locked={false} lockedText="" unlocks={unlocks(1)}>
                    <div className="flex flex-col gap-2" style={{ fontSize: 'var(--text-sm)' }}>
                        <div className="flex justify-between items-center" style={{ gap: '1rem' }}>
                            <span>{detailsDone ? '✓ Your details' : `Your details: add your ${progress?.details.missing.join(', ') || 'details'}`}</span>
                            {!detailsDone && (progress?.details.missing.some(m => m === 'date of birth' || m === 'home address')
                                ? <Link href="/bnpl/personal-info" className="btn btn-primary btn-sm">Add them</Link>
                                : <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Confirm it in the DandoEV app</span>)}
                        </div>
                        <div className="flex justify-between items-center" style={{ gap: '1rem' }}>
                            <span>{riderDone ? '✓ Your work' : 'Your work: company, month started, dashboard screenshot'}</span>
                            {!riderDone && <Link href="/bnpl/rider" className="btn btn-primary btn-sm">Add work</Link>}
                        </div>
                    </div>
                </LevelCard>

                {/* ---- Level 2: selfie + NIN, then BVN ---- */}
                <LevelCard level={2} title="Selfie, NIN and BVN" subtitle="A live selfie matched to the photo on your NIN, then your BVN checked with your bank (Mono)."
                    state={level >= 2 ? 'verified' : faceDone ? 'pending' : (progress?.level2.state ?? 'not_started')} locked={level < 1}
                    lockedText="Unlocks after Level 1." unlocks={unlocks(2)}>
                    <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', marginBottom: '0.5rem' }}>1. Selfie and NIN {faceDone && '✓'}</div>
                    {!faceDone && (
                        <div className="form-group" style={{ marginBottom: '1rem' }}>
                            <label className="form-label" htmlFor="nin-input">National Identity Number (NIN)</label>
                            <input id="nin-input" className="form-input" placeholder="11 numbers" maxLength={11} inputMode="numeric"
                                value={nin} onChange={e => setNin(e.target.value.replace(/\D/g, ''))} />
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Dial *346# to get it. Your live selfie is matched to the photo on this NIN.</div>
                        </div>
                    )}
                    {faceCheckAvailable && !showManual && (
                        <>
                            {smileAvailable ? (
                                <SmileIdVerification
                                    nin={nin}
                                    state={progress?.level2.method === 'manual' ? 'not_started' : (progress?.level2.state ?? 'not_started')}
                                    refresh={loadProgress}
                                    onUnavailable={() => setSmileAvailable(false)}
                                />
                            ) : (
                                <BytidLiveCheck
                                    nin={nin}
                                    state={progress?.level2.method === 'manual' ? 'not_started' : (progress?.level2.state ?? 'not_started')}
                                    refresh={loadProgress}
                                    onUnavailable={() => setBytidAvailable(false)}
                                />
                            )}
                            {progress?.level2.state !== 'verified' && (
                                <button className="btn btn-ghost btn-sm" style={{ marginTop: '0.75rem' }} onClick={() => setShowManual(true)}>
                                    Can&apos;t do a selfie check? Upload your ID instead
                                </button>
                            )}
                        </>
                    )}
                    {(!faceCheckAvailable || showManual) && (
                    <div className="flex flex-col gap-3">
                        {faceCheckAvailable && (
                            <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowManual(false)}>← Use the selfie check instead</button>
                        )}
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Upload a photo of your ID and a selfie. The automatic selfie check above is faster.</div>
                        {nin.length !== 11 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>Type your 11-digit NIN above first.</div>}
                        <div className="form-group">
                            <label className="form-label" htmlFor="id-type">ID document</label>
                            <select id="id-type" className="form-input" value={idType} onChange={e => setIdType(e.target.value)}
                                disabled={submitted(progress?.level2.idDocument)}>
                                {KYC_DOCUMENT_TYPES.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                            </select>
                        </div>
                        <DocumentUpload id="id-doc" type={idType} label="Upload your ID" hint="Photo or PDF of the front, all corners visible"
                            accept="image/png,image/jpeg,image/webp,application/pdf" state={progress?.level2.idDocument ?? 'not_started'} onUploaded={loadProgress} />
                        <DocumentUpload id="selfie" type="selfie" label="Take a selfie" hint="Face the camera in good light, no hat or glasses"
                            accept="image/png,image/jpeg,image/webp" capture="user" state={progress?.level2.selfie ?? 'not_started'} onUploaded={loadProgress} />
                    </div>
                    )}

                    <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', margin: '1.25rem 0 0.5rem' }}>2. BVN {bvnDone && '✓'}</div>
                    {!faceDone && !bvnDone ? (
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Opens after your selfie and NIN.</div>
                    ) : (
                        <BvnVerification
                            bare
                            dateOfBirth={dateOfBirth}
                            nin={nin}
                            onStatusChange={(status, last4) => { setBvnStatus(status); if (last4) setBvnLast4(last4); loadProgress(); }}
                        />
                    )}
                </LevelCard>

                {/* ---- Level 3: proof of address ---- */}
                <LevelCard level={3} title="Proof of address" subtitle="A recent utility bill for your home address, or confirm from home with your phone."
                    state={progress?.level3.state ?? 'not_started'} locked={level < 2} lockedText="Unlocks after Level 2." unlocks={unlocks(3)}>
                    {visitAvailable && !showBillUpload && (
                        <>
                            <AddressVisit
                                state={progress?.level3.method === 'document' ? 'not_started' : (progress?.level3.state ?? 'not_started')}
                                refresh={loadProgress}
                                prefill={addressPrefill}
                                onUnavailable={() => setVisitAvailable(false)}
                            />
                            {progress?.level3.state !== 'verified' && progress?.level3.state !== 'pending' && (
                                <button className="btn btn-ghost btn-sm" style={{ marginTop: '0.75rem' }} onClick={() => setShowBillUpload(true)}>
                                    Upload a utility bill instead
                                </button>
                            )}
                        </>
                    )}
                    {(!visitAvailable || showBillUpload) && (
                    <div className="flex flex-col gap-3">
                        {visitAvailable && (
                            <button className="btn btn-ghost btn-sm" style={{ alignSelf: 'flex-start' }} onClick={() => setShowBillUpload(false)}>← Confirm from home with my phone instead</button>
                        )}
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>A document from the last 3 months showing your name and home address.</div>
                        <div className="flex flex-col gap-2">
                            {ADDRESS_TYPES.map(t => (
                                <label key={t.id} style={{
                                    display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '0.85rem 1rem', cursor: 'pointer',
                                    borderRadius: 'var(--radius-xl)', border: addressType === t.id ? '2px solid var(--primary)' : '2px solid var(--gray-200)',
                                }}>
                                    <input type="radio" name="address-type" checked={addressType === t.id} onChange={() => setAddressType(t.id)} />
                                    <span style={{ fontSize: 'var(--text-sm)' }}><strong>{t.name}</strong> — {t.hint}</span>
                                </label>
                            ))}
                        </div>
                        <DocumentUpload id="address-doc" type={addressType} label="Upload proof of address" hint="Dated within the last 3 months; your name and address must be readable"
                            accept="image/png,image/jpeg,image/webp,application/pdf" state={progress?.level3.method === 'visit' ? 'not_started' : (progress?.level3.state ?? 'not_started')} onUploaded={loadProgress} />
                    </div>
                    )}
                </LevelCard>

                {progress && progress.verifiedLevel > 0 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: 'var(--text-sm)', color: 'var(--success)', marginBottom: '0.5rem' }}>
                        <CheckCircle2 size={16} /> Level {progress.verifiedLevel} done. If your plan needs a higher level, we&apos;ll tell you when you submit.
                    </div>
                )}

                <div className="flex justify-between" style={{ marginTop: '1.5rem' }}>
                    <Link href="/bnpl/personal-info" className="btn btn-ghost">← Back</Link>
                    <button
                        onClick={() => {
                            const saved = JSON.parse(sessionStorage.getItem('bnpl_data') || '{}');
                            // The full BVN and documents stay on the server; only progress is kept here.
                            sessionStorage.setItem('bnpl_data', JSON.stringify({ ...saved, kyc: { bvnStatus, bvnLast4, nin, idType, addressType } }));
                            router.push('/bnpl/financial');
                        }}
                        className={`btn btn-primary ${!canContinue ? 'disabled' : ''}`}
                        style={{ opacity: canContinue ? 1 : 0.5, pointerEvents: canContinue ? 'auto' : 'none' }}>
                        Continue →
                    </button>
                </div>
            </div>
        </div>
    );
}
