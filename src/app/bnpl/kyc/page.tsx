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

type Progress = {
    rider: { state: DocState };
    level1: { state: DocState };
    level2: { state: DocState; nin: DocState; idDocument: DocState; selfie: DocState; method: 'smile_id' | 'bytid' | 'manual' | null };
    level3: { state: DocState; method: 'visit' | 'document' | null };
    verifiedLevel: number;
};

const submitted = (s: DocState | undefined) => s === 'pending' || s === 'verified';

const ADDRESS_TYPES = [
    { id: 'utility_bill', name: 'Utility bill', hint: 'Electricity (PHCN/DisCo), water or waste bill' },
    { id: 'bank_statement', name: 'Bank statement', hint: 'A statement that shows your home address' },
];

function LevelCard({ level, title, subtitle, state, locked, lockedText, children }: {
    level: number; title: string; subtitle: string; state: DocState; locked: boolean; lockedText: string; children: React.ReactNode;
}) {
    return (
        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem', opacity: locked ? 0.6 : 1 }}>
            <div className="flex justify-between items-start" style={{ gap: '1rem', marginBottom: '1rem' }}>
                <div>
                    <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--primary)' }}>LEVEL {level}</div>
                    <h3 style={{ fontWeight: 700 }}>{title}</h3>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>{subtitle}</p>
                </div>
                {state === 'verified' ? <span className="badge badge-success">Verified</span>
                    : submitted(state) ? <span className="badge badge-warning">In review</span>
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

    // Rider verification must be submitted before KYC.
    const riderDone = submitted(progress?.rider.state);
    const level1Done = bvnStatus !== 'unverified' || submitted(progress?.level1.state);
    const level2Docs = submitted(progress?.level2.selfie); // the live selfie matched to the NIN photo is the ID check
    // An automatic check confirms the NIN itself (including vNIN); manual uploads need the typed NIN.
    const autoMethod = progress?.level2.method === 'smile_id' || progress?.level2.method === 'bytid';
    const level2Done = level2Docs && (autoMethod || nin.length === 11);
    const faceCheckAvailable = smileAvailable || bytidAvailable;
    const level3Done = submitted(progress?.level3.state);
    const canContinue = riderDone && level1Done && level2Done && level3Done;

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
                        Three quick levels. Each one unlocks when you finish the one before. Your documents are stored privately and only seen by our verification team.
                    </p>
                </div>

                {progress && !riderDone && (
                    <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1rem', background: 'var(--warning-bg)', fontSize: 'var(--text-sm)' }}>
                        Please <Link href="/bnpl/rider" style={{ color: 'var(--primary)', fontWeight: 600, textDecoration: 'underline' }}>verify the platform you ride for</Link> before starting identity verification.
                    </div>
                )}

                {/* ---- Level 1: BVN ---- */}
                <LevelCard level={1} title="Bank Verification Number" subtitle="Confirmed with NIBSS using a one-time code."
                    state={bvnStatus === 'verified' ? 'verified' : level1Done ? 'pending' : 'not_started'}
                    locked={!riderDone} lockedText="Unlocks after rider verification.">
                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                        <label className="form-label" htmlFor="nin-input">National Identity Number (NIN)</label>
                        <input id="nin-input" className="form-input" placeholder="123XXXXXXXX" maxLength={11} inputMode="numeric"
                            value={nin} onChange={e => setNin(e.target.value.replace(/\D/g, ''))} />
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Enter it now so we can check it against your BVN record (part of Level 2).</div>
                    </div>
                    <BvnVerification
                        bare
                        dateOfBirth={dateOfBirth}
                        nin={nin}
                        onStatusChange={(status, last4) => { setBvnStatus(status); if (last4) setBvnLast4(last4); loadProgress(); }}
                    />
                </LevelCard>

                {/* ---- Level 2: NIN, ID and selfie ---- */}
                <LevelCard level={2} title="NIN and selfie" subtitle="We check your NIN with NIMC and compare a live selfie with your NIMC photo."
                    state={progress?.level2.state ?? 'not_started'} locked={!riderDone || !level1Done} lockedText="Unlocks after you verify your BVN.">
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
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Our team will compare your selfie with your ID. This takes longer than the automatic check.</div>
                        {nin.length !== 11 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>Enter your 11-digit NIN in Level 1 above.</div>}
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
                </LevelCard>

                {/* ---- Level 3: proof of address ---- */}
                <LevelCard level={3} title="Proof of address" subtitle="Open a link on your phone at home to confirm you live at your address."
                    state={progress?.level3.state ?? 'not_started'} locked={!riderDone || !level1Done || !level2Docs} lockedText="Unlocks after you complete Level 2.">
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
                        <CheckCircle2 size={16} /> Verified to Level {progress.verifiedLevel}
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
