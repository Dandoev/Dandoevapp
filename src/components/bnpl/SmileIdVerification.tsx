'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanFace, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';

const SMILE_SCRIPT = 'https://cdn.usesmileid.com/inline/v12/js/script.min.js';

const ID_TYPES = [
    { id: 'NIN_V2', label: 'NIN (11 digits)', pattern: /^\d{11}$/, placeholder: '123XXXXXXXX' },
    { id: 'V_NIN', label: 'Virtual NIN — vNIN (16 characters)', pattern: /^[a-zA-Z0-9]{16}$/, placeholder: 'AB12CD34EF56GH78' },
    { id: 'NIN_SLIP', label: 'NIN slip number (11 digits)', pattern: /^\d{11}$/, placeholder: '123XXXXXXXX' },
] as const;

type SmileFn = (config: Record<string, unknown>) => void;

let scriptPromise: Promise<SmileFn> | null = null;
function loadSmileScript(): Promise<SmileFn> {
    const existing = (window as unknown as { SmileIdentity?: SmileFn }).SmileIdentity;
    if (existing) return Promise.resolve(existing);
    if (scriptPromise) return scriptPromise;
    scriptPromise = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = SMILE_SCRIPT;
        s.async = true;
        s.onload = () => {
            const fn = (window as unknown as { SmileIdentity?: SmileFn }).SmileIdentity;
            if (fn) resolve(fn);
            else reject(new Error('Smile ID did not load'));
        };
        s.onerror = () => { scriptPromise = null; reject(new Error('Smile ID did not load')); };
        document.body.appendChild(s);
    });
    return scriptPromise;
}

type Phase = 'checking' | 'unavailable' | 'ready' | 'starting' | 'waiting' | 'done';

/**
 * Level 2 with Smile ID: NIN (or vNIN) checked with NIMC, plus a live selfie matched to the NIMC photo.
 * `state` is the Level 2 state from /api/kyc/status; `refresh` reloads it.
 */
export default function SmileIdVerification({
    nin, state, refresh, disabled, onUnavailable,
}: {
    nin: string;
    state: 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';
    refresh: () => Promise<void> | void;
    disabled?: boolean;
    onUnavailable?: () => void;
}) {
    const [phase, setPhase] = useState<Phase>('checking');
    const [idType, setIdType] = useState<(typeof ID_TYPES)[number]['id']>('NIN_V2');
    const [idNumber, setIdNumber] = useState(nin);
    const [consent, setConsent] = useState(false);
    const [error, setError] = useState('');
    const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        fetch('/api/kyc/smile/session', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                if (d?.data?.enabled) setPhase('ready');
                else { setPhase('unavailable'); onUnavailable?.(); }
            })
            .catch(() => { setPhase('unavailable'); onUnavailable?.(); });
        return () => { if (pollRef.current) clearInterval(pollRef.current); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => { if (idType !== 'V_NIN' && !idNumber) setIdNumber(nin); }, [nin, idType, idNumber]);

    // Stop waiting once a result has arrived.
    useEffect(() => {
        if (phase === 'waiting' && state !== 'not_started' && state !== 'pending') {
            if (pollRef.current) clearInterval(pollRef.current);
            setPhase('done');
        }
    }, [state, phase]);

    const waitForResult = () => {
        setPhase('waiting');
        let tries = 0;
        pollRef.current = setInterval(async () => {
            tries++;
            await refresh();
            if (tries >= 36 && pollRef.current) clearInterval(pollRef.current); // about 3 minutes
        }, 5000);
    };

    const start = async () => {
        setError('');
        setPhase('starting');
        try {
            const res = await fetch('/api/kyc/smile/session', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ idType, idNumber: idNumber.trim() }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { setError(d.error || (d.details?.[0]?.message) || 'Could not start verification.'); setPhase('ready'); return; }
            const session = d.data;

            const SmileIdentity = await loadSmileScript();
            const origin = window.location.origin;
            const submitted = async () => {
                await fetch('/api/kyc/smile/session', {
                    method: 'PATCH',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ jobId: session.jobId }),
                }).catch(() => null);
                await refresh();
                waitForResult();
            };

            SmileIdentity({
                token: session.token,
                product: 'biometric_kyc',
                callback_url: session.callbackUrl,
                environment: session.environment,
                partner_details: {
                    partner_id: session.partnerId,
                    name: 'DandoEv',
                    logo_url: `${origin}/logo.png`,
                    policy_url: `${origin}/terms`,
                    theme_color: '#2E3192',
                },
                partner_params: { job_id: session.jobId },
                id_selection: { NG: [session.idType] },
                id_info: { NG: { [session.idType]: { id_number: idNumber.trim() } } },
                // Finishing in the widget is not the verdict — that arrives on our webhook.
                onSuccess: submitted,
                onResult: submitted,
                onClose: () => setPhase(p => (p === 'starting' ? 'ready' : p)),
                onError: (e: unknown) => {
                    setError(typeof e === 'string' ? e : 'Face verification was interrupted. Please try again.');
                    setPhase('ready');
                },
            });
        } catch {
            setError('Could not load face verification. Check your connection and try again.');
            setPhase('ready');
        }
    };

    const type = ID_TYPES.find(t => t.id === idType)!;
    const valid = type.pattern.test(idNumber.trim()) && consent && !disabled;

    if (phase === 'checking') return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>Checking face verification…</div>;
    if (phase === 'unavailable') return null;

    if (state === 'verified') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)' }}>
                <CheckCircle2 size={24} />
                <div><div style={{ fontWeight: 700 }}>NIN and face verified</div><div style={{ fontSize: 'var(--text-xs)' }}>Confirmed with NIMC by Smile ID</div></div>
            </div>
        );
    }

    if (phase === 'waiting' || (state === 'pending' && phase !== 'starting')) {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                <Clock size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Checking your NIN and selfie…</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>This usually takes under a minute. You can continue; we&apos;ll notify you if anything needs attention.</div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            {state === 'rejected' && (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', padding: '0.85rem 1rem', borderRadius: 'var(--radius-xl)', background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
                    <AlertTriangle size={18} /> We couldn&apos;t verify your NIN and selfie. Check the number and try again in good light, or upload your ID below.
                </div>
            )}
            <div className="form-group">
                <label className="form-label" htmlFor="smile-id-type">ID to verify</label>
                <select id="smile-id-type" className="form-input" value={idType}
                    onChange={e => { setIdType(e.target.value as typeof idType); setIdNumber(e.target.value === 'V_NIN' ? '' : nin); }}>
                    {ID_TYPES.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
                </select>
            </div>
            <div className="form-group">
                <label className="form-label" htmlFor="smile-id-number">{idType === 'V_NIN' ? 'vNIN' : 'Number'}</label>
                <input id="smile-id-number" className="form-input" autoComplete="off" placeholder={type.placeholder}
                    maxLength={idType === 'V_NIN' ? 16 : 11} value={idNumber}
                    onChange={e => setIdNumber(idType === 'V_NIN' ? e.target.value.replace(/[^a-zA-Z0-9]/g, '') : e.target.value.replace(/\D/g, ''))} />
                {idType === 'V_NIN' && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Get a vNIN from the NIMC MWS app or by dialling *346# on the phone linked to your NIN.</div>}
            </div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                <input id="smile-consent" type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}
                    style={{ marginTop: '0.2rem', width: 18, height: 18, accentColor: 'var(--primary)' }} />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                    I allow DandoEv and its partner Smile ID to check my NIN with NIMC and compare my selfie with my NIMC photo.
                </span>
            </label>
            {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
            <button onClick={start} disabled={!valid || phase === 'starting'} className="btn btn-primary" style={{ opacity: valid ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                <ScanFace size={18} /> {phase === 'starting' ? 'Opening camera…' : 'Verify my NIN with a selfie'}
            </button>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>You&apos;ll take a short live selfie. Use good light and remove glasses or hats.</div>
        </div>
    );
}
