'use client';

import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { KYC_DOCUMENT_TYPES, NIGERIAN_STATES } from '@/lib/constants';
import { CheckCircle2 } from 'lucide-react';
import BvnVerification, { type BvnStatus } from '@/components/bnpl/BvnVerification';
import DocumentUpload, { type DocState } from '@/components/bnpl/DocumentUpload';
import SmileIdVerification from '@/components/bnpl/SmileIdVerification';
import BytidLiveCheck from '@/components/bnpl/BytidLiveCheck';
import AddressVisit from '@/components/bnpl/AddressVisit';

const BNPL_STEPS = ['KYC Verification', 'Financial', 'Guarantor', 'Loan Terms', 'Submit'];

const KYC_STEPS = [
    { key: 'details', title: 'Personal details', subtitle: 'Your date of birth and home address (as written on your utility bill).' },
    { key: 'rider', title: 'Work details', subtitle: 'Your delivery company, start month, and recent dashboard activity screenshot.' },
    { key: 'selfie', title: 'Selfie & NIN', subtitle: 'Verify your 11-digit NIN with a live selfie check.' },
    { key: 'bvn', title: 'BVN verification', subtitle: 'Verify your 11-digit Bank Verification Number with your bank.' },
    { key: 'address', title: 'Proof of address', subtitle: 'Confirm your home address with your phone or upload a recent utility bill / bank statement.' },
] as const;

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
    details: { state: DocState; missing: string[] };
    rider: { state: DocState };
    level1: { state: DocState; bvn: DocState; nin: DocState };
    level2: { state: DocState; nin: DocState; idDocument: DocState; selfie: DocState; method: 'smile_id' | 'bytid' | 'manual' | null };
    level3: { state: DocState; method: 'visit' | 'document' | null };
    kycCompleted?: boolean;
};

type Platform = { id: string; name: string; requiresRiderId: boolean; riderIdLabel: string | null; instructions: string | null };

const submitted = (s: DocState | undefined) => s === 'pending' || s === 'verified';

const ADDRESS_TYPES = [
    { id: 'utility_bill', name: 'Utility bill', hint: 'Electricity (PHCN/DisCo), water or waste bill' },
    { id: 'bank_statement', name: 'Bank statement', hint: 'A statement that shows your home address' },
];

export default function KYCPage() {
    const router = useRouter();
    const [progress, setProgress] = useState<Progress | null>(null);
    const [loading, setLoading] = useState(true);
    const [activeStep, setActiveStep] = useState<number | null>(null);

    const [bvnStatus, setBvnStatus] = useState<BvnStatus>('unverified');
    const [bvnLast4, setBvnLast4] = useState('');
    const [dateOfBirth, setDateOfBirth] = useState('');
    const [address, setAddress] = useState('');
    const [city, setCity] = useState('');
    const [state, setState] = useState('');
    const [savingDetails, setSavingDetails] = useState(false);
    const [detailsError, setDetailsError] = useState('');

    // Rider work details
    const [platforms, setPlatforms] = useState<Platform[]>([]);
    const [platformId, setPlatformId] = useState('');
    const [riderId, setRiderId] = useState('');
    const [startedAt, setStartedAt] = useState('');
    const [activityShot, setActivityShot] = useState<File | null>(null);
    const [riderConfirmed, setRiderConfirmed] = useState(false);
    const [savingRider, setSavingRider] = useState(false);
    const [riderError, setRiderError] = useState('');

    const [nin, setNin] = useState('');
    const [idType, setIdType] = useState<string>('national_id');
    const [addressType, setAddressType] = useState<string>('utility_bill');
    const [smileAvailable, setSmileAvailable] = useState(true);
    const [bytidAvailable, setBytidAvailable] = useState(true);
    const [showManual, setShowManual] = useState(false);
    const [visitAvailable, setVisitAvailable] = useState(true);
    const [showBillUpload, setShowBillUpload] = useState(false);

    const firstIncompleteStep = (p: Progress | null, localBvnDone = false): number => {
        if (!p) return 0;
        if (p.details.state !== 'verified') return 0;
        if (!submitted(p.rider.state)) return 1;
        if (!submitted(p.level2.state)) return 2;
        if (!localBvnDone && p.level1.bvn !== 'verified') return 3;
        if (!submitted(p.level3.state)) return 4;
        return 5; // all complete
    };

    const loadProgress = useCallback(async (advanceToNext = false) => {
        try {
            const [kycRes, meRes, platRes] = await Promise.all([
                fetch('/api/kyc/status', { credentials: 'same-origin' }),
                fetch('/api/auth/me', { credentials: 'same-origin' }),
                fetch('/api/rider-platforms', { credentials: 'same-origin' }),
            ]);
            let nextProgress: Progress | null = null;
            if (kycRes.ok) {
                nextProgress = (await kycRes.json()).data;
                setProgress(nextProgress);
            }
            if (meRes.ok) {
                const u = (await meRes.json()).user;
                if (u?.dateOfBirth) setDateOfBirth(u.dateOfBirth.slice(0, 10));
                if (u?.address) setAddress(u.address);
                if (u?.city) setCity(u.city);
                if (u?.state) setState(u.state);
            }
            if (platRes.ok) setPlatforms((await platRes.json()).data || []);
            if (advanceToNext || activeStep === null) {
                setActiveStep(firstIncompleteStep(nextProgress));
            }
        } catch {
            if (activeStep === null) setActiveStep(0);
        } finally {
            setLoading(false);
        }
    }, [activeStep]);

    useEffect(() => {
        loadProgress(true);
        try {
            const parsed = JSON.parse(sessionStorage.getItem('bnpl_data') || '{}');
            if (parsed.kyc?.nin) setNin(parsed.kyc.nin);
            if (parsed.kyc?.idType) setIdType(parsed.kyc.idType);
            if (parsed.kyc?.addressType) setAddressType(parsed.kyc.addressType);
        } catch {}
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const detailsDone = progress?.details.state === 'verified';
    const riderDone = submitted(progress?.rider.state);
    const faceDone = submitted(progress?.level2.state);
    const bvnDone = bvnStatus === 'verified' || progress?.level1.bvn === 'verified';
    const addressDone = submitted(progress?.level3.state);
    const stepDone = [detailsDone, riderDone, faceDone, bvnDone, addressDone];
    const completedCount = stepDone.filter(Boolean).length;
    const allDone = Boolean(progress?.kycCompleted || stepDone.every(Boolean));
    const currentIdx = activeStep ?? 0;

    // Auto-advance whenever the currently displayed step becomes completed
    useEffect(() => {
        if (activeStep === null) return;
        if (activeStep < 5 && stepDone[activeStep]) {
            const next = firstIncompleteStep(progress, bvnDone);
            setActiveStep(next);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [detailsDone, riderDone, faceDone, bvnDone, addressDone]);

    const saveDetails = async () => {
        setDetailsError('');
        if (!dateOfBirth) return setDetailsError('Enter your date of birth.');
        if (address.trim().length < 8 || city.trim().length < 2 || !state) {
            return setDetailsError('Enter your full home address, city, and state.');
        }
        setSavingDetails(true);
        try {
            const r = await fetch('/api/user/profile', {
                method: 'PATCH',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ dateOfBirth, address: address.trim(), city: city.trim(), state }),
            });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) { setDetailsError(j.error || 'Could not save your details.'); return; }
            await loadProgress(true);
        } catch {
            setDetailsError('Network error. Please try again.');
        } finally {
            setSavingDetails(false);
        }
    };

    const submitRider = async () => {
        const plat = platforms.find(p => p.id === platformId);
        if (!plat || !activityShot || !startedAt || !riderConfirmed) return;
        setSavingRider(true);
        setRiderError('');
        const body = new FormData();
        body.set('platformId', plat.id);
        if (riderId.trim()) body.set('riderId', riderId.trim());
        body.set('startedAt', startedAt);
        body.set('activityScreenshot', activityShot);
        try {
            const r = await fetch('/api/rider-verification', { method: 'POST', body, credentials: 'same-origin' });
            const j = await r.json().catch(() => ({}));
            if (!r.ok) { setRiderError(j.error || 'Could not submit work details.'); return; }
            setActivityShot(null);
            await loadProgress(true);
        } catch {
            setRiderError('Network error. Please try again.');
        } finally {
            setSavingRider(false);
        }
    };

    const goToLoanApplication = () => {
        const saved = JSON.parse(sessionStorage.getItem('bnpl_data') || '{}');
        sessionStorage.setItem('bnpl_data', JSON.stringify({
            ...saved,
            personalInfo: { dateOfBirth, address, city, state },
            kyc: { bvnStatus, bvnLast4, nin, idType, addressType },
        }));
        router.push('/bnpl/financial');
    };

    const faceCheckAvailable = smileAvailable || bytidAvailable;
    const selectedPlatform = platforms.find(p => p.id === platformId);
    const currentStepMeta = currentIdx < KYC_STEPS.length ? KYC_STEPS[currentIdx] : null;

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center gap-4">
                    <Link href="/bikes" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                    <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'var(--text-lg)' }}>KYC Verification</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                            {currentIdx < 5 ? `Screen ${currentIdx + 1} of 5 · ${currentStepMeta?.title}` : 'KYC Complete'}
                        </div>
                    </div>
                </div>
            </nav>

            <div className="container-sm" style={{ padding: '1.5rem 1rem' }}>
                <Stepper current={0} />

                {/* Clean step-by-step progress strip */}
                <div className="card" style={{ padding: '1rem 1.25rem', marginBottom: '1.25rem', background: 'var(--white)' }}>
                    <div className="flex justify-between items-center" style={{ marginBottom: '0.75rem' }}>
                        <span style={{ fontSize: 'var(--text-sm)', fontWeight: 700 }}>
                            {allDone ? 'All 5 KYC steps complete' : `Step ${Math.min(currentIdx + 1, 5)} of 5`}
                        </span>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{completedCount}/5 done</span>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.5rem' }}>
                        {KYC_STEPS.map((st, idx) => {
                            const done = stepDone[idx];
                            const active = currentIdx === idx;
                            return (
                                <button
                                    key={st.key}
                                    type="button"
                                    onClick={() => setActiveStep(idx)}
                                    style={{
                                        textAlign: 'left',
                                        padding: '0.5rem 0.6rem',
                                        borderRadius: 'var(--radius-lg)',
                                        border: active ? '2px solid var(--primary)' : '1px solid var(--gray-200)',
                                        background: done ? 'var(--success-bg)' : active ? 'var(--primary-50, #EEEEFA)' : 'var(--gray-50)',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <div style={{ fontSize: '11px', fontWeight: 700, color: done ? 'var(--success)' : active ? 'var(--primary)' : 'var(--gray-500)' }}>
                                        {done ? '✓ Done' : `Step ${idx + 1}`}
                                    </div>
                                    <div style={{ fontSize: '11px', fontWeight: 600, color: 'var(--gray-800)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                        {st.title}
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                </div>

                {loading ? (
                    <div className="card card-elevated" style={{ padding: '2rem', borderRadius: 'var(--radius-2xl)', textAlign: 'center', color: 'var(--gray-500)' }}>
                        Checking your KYC progress…
                    </div>
                ) : currentIdx === 5 || (allDone && currentIdx >= 5) ? (
                    <div className="card card-elevated" style={{ padding: 'var(--space-8)', borderRadius: 'var(--radius-2xl)', textAlign: 'center' }}>
                        <div style={{
                            width: '72px', height: '72px', borderRadius: '50%', margin: '0 auto 1.25rem',
                            background: 'var(--success-bg)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                            <CheckCircle2 size={36} color="var(--success)" />
                        </div>
                        <h2 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, marginBottom: '0.5rem' }}>KYC Complete!</h2>
                        <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)', marginBottom: '1.5rem' }}>
                            All your KYC details have been verified/submitted. You can now select your bank details, guarantors, and loan plan.
                        </p>
                        <button type="button" onClick={goToLoanApplication} className="btn btn-primary btn-full">
                            Continue to Loan Plan & Application →
                        </button>
                    </div>
                ) : (
                    <div className="card card-elevated animate-fade-in" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                        <div className="flex justify-between items-start" style={{ gap: '1rem', marginBottom: '1.25rem' }}>
                            <div>
                                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--primary)', letterSpacing: '0.06em', textTransform: 'uppercase' }}>
                                    Step {currentIdx + 1} of 5
                                </div>
                                <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginTop: '0.15rem' }}>{currentStepMeta?.title}</h2>
                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginTop: '0.25rem' }}>{currentStepMeta?.subtitle}</p>
                            </div>
                            {stepDone[currentIdx] && <span className="badge badge-success">Completed</span>}
                        </div>

                        {/* Screen 1: Personal details */}
                        {currentIdx === 0 && (
                            detailsDone ? (
                                <div className="flex flex-col gap-3">
                                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)', fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                                        ✓ Saved: {address}, {city}, {state}
                                    </div>
                                    <button type="button" className="btn btn-primary" onClick={() => setActiveStep(1)}>Next: Work details →</button>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-3">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="kyc-dob">Date of birth</label>
                                        <input id="kyc-dob" className="form-input" type="date" max={new Date().toISOString().slice(0, 10)} value={dateOfBirth} onChange={e => setDateOfBirth(e.target.value)} />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="kyc-addr">Home address</label>
                                        <input id="kyc-addr" className="form-input" placeholder="e.g. 12 Adeola Street, Yaba" value={address} onChange={e => setAddress(e.target.value)} />
                                    </div>
                                    <div className="grid grid-2" style={{ gap: '0.75rem' }}>
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="kyc-city">City</label>
                                            <input id="kyc-city" className="form-input" placeholder="e.g. Ikeja" value={city} onChange={e => setCity(e.target.value)} />
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="kyc-state">State</label>
                                            <select id="kyc-state" className="form-input" value={state} onChange={e => setState(e.target.value)}>
                                                <option value="">Choose</option>
                                                {NIGERIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                                            </select>
                                        </div>
                                    </div>
                                    {detailsError && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{detailsError}</div>}
                                    <button type="button" className="btn btn-primary" disabled={savingDetails} onClick={saveDetails}>
                                        {savingDetails ? 'Saving…' : 'Save & Continue →'}
                                    </button>
                                </div>
                            )
                        )}

                        {/* Screen 2: Work details */}
                        {currentIdx === 1 && (
                            riderDone ? (
                                <div className="flex flex-col gap-3">
                                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)', fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                                        ✓ Work details submitted
                                    </div>
                                    <button type="button" className="btn btn-primary" onClick={() => setActiveStep(2)}>Next: Selfie & NIN →</button>
                                </div>
                            ) : (
                                <div className="flex flex-col gap-3">
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="kyc-platform">Delivery platform</label>
                                        <select id="kyc-platform" className="form-input" value={platformId} onChange={e => setPlatformId(e.target.value)}>
                                            <option value="">Select company</option>
                                            {platforms.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                                        </select>
                                    </div>
                                    {selectedPlatform && (
                                        <>
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="kyc-rider-id">{selectedPlatform.riderIdLabel || 'Rider ID'} {selectedPlatform.requiresRiderId ? '*' : '(optional)'}</label>
                                                <input id="kyc-rider-id" className="form-input" value={riderId} onChange={e => setRiderId(e.target.value)} />
                                            </div>
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="kyc-started">Month started</label>
                                                <input id="kyc-started" className="form-input" type="month" max={new Date().toISOString().slice(0, 7)} value={startedAt} onChange={e => setStartedAt(e.target.value)} />
                                            </div>
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="kyc-activity">Dashboard activity screenshot</label>
                                                <input id="kyc-activity" className="form-input" type="file" accept="image/png,image/jpeg,image/webp" onChange={e => setActivityShot(e.target.files?.[0] ?? null)} />
                                            </div>
                                            <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: 'var(--text-sm)' }}>
                                                <input type="checkbox" checked={riderConfirmed} onChange={e => setRiderConfirmed(e.target.checked)} />
                                                <span>This screenshot is from my own {selectedPlatform.name} account.</span>
                                            </label>
                                            {riderError && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{riderError}</div>}
                                            <button type="button" className="btn btn-primary"
                                                disabled={savingRider || !activityShot || !startedAt || !riderConfirmed || (selectedPlatform.requiresRiderId && !riderId.trim())}
                                                onClick={submitRider}>
                                                {savingRider ? 'Uploading…' : 'Submit & Continue →'}
                                            </button>
                                        </>
                                    )}
                                </div>
                            )
                        )}

                        {/* Screen 3: Selfie & NIN */}
                        {currentIdx === 2 && (
                            faceDone ? (
                                <div className="flex flex-col gap-3">
                                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)', fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                                        ✓ Selfie and NIN submitted
                                    </div>
                                    <button type="button" className="btn btn-primary" onClick={() => setActiveStep(3)}>Next: BVN verification →</button>
                                </div>
                            ) : (
                                <div>
                                    <div className="form-group" style={{ marginBottom: '1rem' }}>
                                        <label className="form-label" htmlFor="nin-input">National Identity Number (NIN)</label>
                                        <input id="nin-input" className="form-input" placeholder="11 numbers" maxLength={11} inputMode="numeric"
                                            value={nin} onChange={e => setNin(e.target.value.replace(/\D/g, ''))} />
                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Dial *346# to get it.</div>
                                    </div>
                                    {faceCheckAvailable && !showManual && (
                                        <>
                                            {smileAvailable ? (
                                                <SmileIdVerification
                                                    nin={nin}
                                                    state={progress?.level2.method === 'manual' ? 'not_started' : (progress?.level2.state ?? 'not_started')}
                                                    refresh={() => loadProgress(true)}
                                                    onUnavailable={() => setSmileAvailable(false)}
                                                />
                                            ) : (
                                                <BytidLiveCheck
                                                    nin={nin}
                                                    state={progress?.level2.method === 'manual' ? 'not_started' : (progress?.level2.state ?? 'not_started')}
                                                    refresh={() => loadProgress(true)}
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
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="id-type">ID document</label>
                                                <select id="id-type" className="form-input" value={idType} onChange={e => setIdType(e.target.value)}
                                                    disabled={submitted(progress?.level2.idDocument)}>
                                                    {KYC_DOCUMENT_TYPES.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
                                                </select>
                                            </div>
                                            <DocumentUpload id="id-doc" type={idType} label="Upload your ID" hint="Photo or PDF of the front, all corners visible"
                                                accept="image/png,image/jpeg,image/webp,application/pdf" state={progress?.level2.idDocument ?? 'not_started'} onUploaded={() => loadProgress(true)} />
                                            <DocumentUpload id="selfie" type="selfie" label="Take a selfie" hint="Face the camera in good light, no hat or glasses"
                                                accept="image/png,image/jpeg,image/webp" capture="user" state={progress?.level2.selfie ?? 'not_started'} onUploaded={() => loadProgress(true)} />
                                        </div>
                                    )}
                                </div>
                            )
                        )}

                        {/* Screen 4: BVN */}
                        {currentIdx === 3 && (
                            bvnDone ? (
                                <div className="flex flex-col gap-3">
                                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)', fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                                        ✓ BVN verified
                                    </div>
                                    <button type="button" className="btn btn-primary" onClick={() => setActiveStep(4)}>Next: Proof of address →</button>
                                </div>
                            ) : (
                                <BvnVerification
                                    bare
                                    dateOfBirth={dateOfBirth}
                                    nin={nin}
                                    onStatusChange={(s, last4) => {
                                        setBvnStatus(s);
                                        if (last4) setBvnLast4(last4);
                                        loadProgress(s === 'verified');
                                    }}
                                />
                            )
                        )}

                        {/* Screen 5: Proof of address */}
                        {currentIdx === 4 && (
                            addressDone ? (
                                <div className="flex flex-col gap-3">
                                    <div style={{ padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)', fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                                        ✓ Proof of address submitted
                                    </div>
                                    {allDone ? (
                                        <button type="button" className="btn btn-primary" onClick={goToLoanApplication}>Continue to Loan Plan & Application →</button>
                                    ) : (
                                        <button type="button" className="btn btn-primary" onClick={() => setActiveStep(firstIncompleteStep(progress, bvnDone))}>
                                            Continue to next incomplete step →
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <div>
                                    {visitAvailable && !showBillUpload && (
                                        <>
                                            <AddressVisit
                                                state={progress?.level3.method === 'document' ? 'not_started' : (progress?.level3.state ?? 'not_started')}
                                                refresh={() => loadProgress(true)}
                                                prefill={{ address, city, state }}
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
                                                accept="image/png,image/jpeg,image/webp,application/pdf" state={progress?.level3.method === 'visit' ? 'not_started' : (progress?.level3.state ?? 'not_started')} onUploaded={() => loadProgress(true)} />
                                        </div>
                                    )}
                                </div>
                            )
                        )}

                        {/* Step navigation footer */}
                        <div className="flex justify-between items-center" style={{ marginTop: '1.5rem', paddingTop: '1rem', borderTop: '1px solid var(--gray-200)' }}>
                            {currentIdx > 0 ? (
                                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setActiveStep(currentIdx - 1)}>
                                    ← Previous step
                                </button>
                            ) : (
                                <Link href="/bikes" className="btn btn-ghost btn-sm">← Back to bikes</Link>
                            )}
                            {allDone ? (
                                <button type="button" className="btn btn-primary btn-sm" onClick={goToLoanApplication}>
                                    Continue to Loan Application →
                                </button>
                            ) : currentIdx < 4 && stepDone[currentIdx] ? (
                                <button type="button" className="btn btn-primary btn-sm" onClick={() => setActiveStep(currentIdx + 1)}>
                                    Next step →
                                </button>
                            ) : null}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
