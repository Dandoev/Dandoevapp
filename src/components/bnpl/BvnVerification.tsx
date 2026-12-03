'use client';

import { useEffect, useState } from 'react';
import { ShieldCheck, Clock, Smartphone, Mail } from 'lucide-react';

export type BvnStatus = 'unverified' | 'verified' | 'review';

type Method = { method: 'phone' | 'phone_1' | 'alternate_phone' | 'email'; hint: string };
type Step = 'loading' | 'enter_bvn' | 'choose_method' | 'enter_code' | 'verified' | 'review';

const METHOD_LABELS: Record<Method['method'], string> = {
    phone: 'Text message to',
    phone_1: 'Text message to',
    alternate_phone: 'Send to a different phone number',
    email: 'Email to',
};

async function postJson(url: string, body: object) {
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
}

/**
 * BVN verification through Mono (NIBSS iGree consent):
 * enter BVN → choose where to get the code → enter the code.
 */
export default function BvnVerification({
    dateOfBirth,
    nin,
    onStatusChange,
    bare = false,
}: {
    dateOfBirth?: string;
    nin?: string;
    onStatusChange: (status: BvnStatus, bvnLast4?: string) => void;
    /** Render without its own card and heading, for use inside another card. */
    bare?: boolean;
}) {
    const [step, setStep] = useState<Step>('loading');
    const [bvn, setBvn] = useState('');
    const [consent, setConsent] = useState(false);
    const [verificationId, setVerificationId] = useState('');
    const [methods, setMethods] = useState<Method[]>([]);
    const [method, setMethod] = useState<Method['method'] | ''>('');
    const [altPhone, setAltPhone] = useState('');
    const [sentTo, setSentTo] = useState('');
    const [otp, setOtp] = useState('');
    const [last4, setLast4] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    // Resume: already verified, or waiting for review.
    useEffect(() => {
        fetch('/api/kyc/bvn', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                const latest = d?.data?.latest;
                if (d?.data?.bvnVerified) {
                    setLast4(latest?.bvnLast4 || '');
                    setStep('verified');
                    onStatusChange('verified', latest?.bvnLast4);
                } else if (latest?.status === 'review') {
                    setLast4(latest.bvnLast4);
                    setStep('review');
                    onStatusChange('review', latest.bvnLast4);
                } else {
                    setStep('enter_bvn');
                }
            })
            .catch(() => setStep('enter_bvn'));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const restart = (message = '') => {
        setVerificationId('');
        setMethods([]);
        setMethod('');
        setOtp('');
        setError(message);
        setStep('enter_bvn');
    };

    const start = async () => {
        setBusy(true);
        setError('');
        const { ok, data } = await postJson('/api/kyc/bvn/start', { bvn });
        setBusy(false);
        if (!ok) return setError(data.error || 'Could not start verification.');
        if (data.data?.status === 'verified') {
            setStep('verified');
            return onStatusChange('verified', bvn.slice(-4));
        }
        setVerificationId(data.data.verificationId);
        setLast4(data.data.bvnLast4);
        setMethods(data.data.methods || []);
        setStep('choose_method');
    };

    const sendCode = async () => {
        if (!method) return;
        setBusy(true);
        setError('');
        const { ok, status, data } = await postJson('/api/kyc/bvn/send-code', {
            verificationId,
            method,
            ...(method === 'alternate_phone' ? { phoneNumber: altPhone } : {}),
        });
        setBusy(false);
        if (status === 410) return restart(data.error);
        if (!ok) return setError(data.error || 'Could not send the code.');
        setSentTo(method === 'alternate_phone' ? altPhone : methods.find(m => m.method === method)?.hint || '');
        setOtp('');
        setStep('enter_code');
    };

    const confirm = async () => {
        setBusy(true);
        setError('');
        const { ok, status, data } = await postJson('/api/kyc/bvn/confirm', {
            verificationId,
            otp,
            ...(dateOfBirth ? { dateOfBirth } : {}),
            ...(nin && /^\d{11}$/.test(nin) ? { nin } : {}),
        });
        setBusy(false);
        if (status === 410 || data.status === 'failed') return restart(data.error);
        if (!ok) return setError(data.error || 'Could not verify the code.');
        const result = data.data?.status === 'verified' ? 'verified' : 'review';
        setStep(result);
        onStatusChange(result, last4);
    };

    const canStart = /^\d{11}$/.test(bvn) && consent && !busy;

    return (
        <div className={bare ? undefined : 'card card-elevated'} style={bare ? undefined : { padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem' }}>
            {!bare && (
                <h3 style={{ fontWeight: 700, marginBottom: '0.25rem', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                    <ShieldCheck size={20} /> Verify your BVN
                </h3>
            )}
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                You&apos;ll get a one-time code on the phone number or email registered to your BVN.
            </p>

            {step === 'loading' && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>Checking your verification status…</div>}

            {step === 'enter_bvn' && (
                <div className="flex flex-col gap-4">
                    <div className="form-group">
                        <label className="form-label" htmlFor="bvn-input">Bank Verification Number (BVN)</label>
                        <input id="bvn-input" className="form-input" placeholder="222XXXXXXXX" maxLength={11} inputMode="numeric" autoComplete="off"
                            value={bvn} onChange={e => setBvn(e.target.value.replace(/\D/g, ''))} />
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Dial *565*0# from your registered line to find your BVN.</div>
                    </div>
                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                        <input id="bvn-consent" type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}
                            style={{ marginTop: '0.2rem', width: '18px', height: '18px', accentColor: 'var(--primary)' }} />
                        <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                            I allow DandoEv to verify my BVN with NIBSS through its partner Mono, and confirm it is my own.
                        </span>
                    </label>
                    <button onClick={start} disabled={!canStart} className="btn btn-primary" style={{ opacity: canStart ? 1 : 0.5 }}>
                        {busy ? 'Checking…' : 'Verify BVN'}
                    </button>
                </div>
            )}

            {step === 'choose_method' && (
                <div className="flex flex-col gap-3">
                    <div style={{ fontSize: 'var(--text-sm)', fontWeight: 600 }}>Where should we send your code?</div>
                    {methods.length === 0 && (
                        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>No contact details were found on this BVN. You can send the code to another phone number.</div>
                    )}
                    {[...methods.filter(m => m.method !== 'alternate_phone'), { method: 'alternate_phone' as const, hint: '' }].map(m => (
                        <label key={m.method} style={{
                            display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '0.85rem 1rem', cursor: 'pointer',
                            borderRadius: 'var(--radius-xl)', border: method === m.method ? '2px solid var(--primary)' : '2px solid var(--gray-200)',
                        }}>
                            <input type="radio" name="bvn-method" checked={method === m.method} onChange={() => setMethod(m.method)} />
                            {m.method === 'email' ? <Mail size={18} /> : <Smartphone size={18} />}
                            <span style={{ fontSize: 'var(--text-sm)' }}>{METHOD_LABELS[m.method]} {m.hint && <strong>{m.hint}</strong>}</span>
                        </label>
                    ))}
                    {method === 'alternate_phone' && (
                        <input id="bvn-alt-phone" className="form-input" placeholder="08012345678" inputMode="tel"
                            value={altPhone} onChange={e => setAltPhone(e.target.value.replace(/[^\d+]/g, ''))} />
                    )}
                    <div className="flex gap-2" style={{ justifyContent: 'space-between' }}>
                        <button onClick={() => restart()} className="btn btn-ghost btn-sm">Change BVN</button>
                        <button onClick={sendCode} disabled={!method || busy || (method === 'alternate_phone' && altPhone.length < 10)}
                            className="btn btn-primary" style={{ opacity: method ? 1 : 0.5 }}>
                            {busy ? 'Sending…' : 'Send code'}
                        </button>
                    </div>
                </div>
            )}

            {step === 'enter_code' && (
                <div className="flex flex-col gap-3">
                    <div style={{ fontSize: 'var(--text-sm)' }}>Enter the code sent to <strong>{sentTo}</strong>.</div>
                    <input id="bvn-otp" className="form-input" placeholder="Enter code" maxLength={8} inputMode="numeric" autoComplete="one-time-code"
                        value={otp} onChange={e => setOtp(e.target.value.replace(/\D/g, ''))} style={{ letterSpacing: '0.3em', fontSize: 'var(--text-lg)' }} />
                    <div className="flex gap-2" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <div className="flex gap-2">
                            <button onClick={sendCode} disabled={busy} className="btn btn-ghost btn-sm">Resend code</button>
                            <button onClick={() => { setError(''); setStep('choose_method'); }} disabled={busy} className="btn btn-ghost btn-sm">Use another option</button>
                        </div>
                        <button onClick={confirm} disabled={otp.length < 4 || busy} className="btn btn-primary" style={{ opacity: otp.length >= 4 ? 1 : 0.5 }}>
                            {busy ? 'Verifying…' : 'Confirm'}
                        </button>
                    </div>
                </div>
            )}

            {step === 'verified' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)' }}>
                    <ShieldCheck size={24} />
                    <div>
                        <div style={{ fontWeight: 700 }}>BVN verified</div>
                        {last4 && <div style={{ fontSize: 'var(--text-xs)' }}>BVN ending in {last4}</div>}
                    </div>
                </div>
            )}

            {step === 'review' && (
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                    <Clock size={24} />
                    <div>
                        <div style={{ fontWeight: 700 }}>BVN received — our team will confirm a few details</div>
                        <div style={{ fontSize: 'var(--text-xs)' }}>You can continue your application while we check.</div>
                    </div>
                </div>
            )}

            {error && <div role="alert" style={{ marginTop: '0.75rem', fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
        </div>
    );
}
