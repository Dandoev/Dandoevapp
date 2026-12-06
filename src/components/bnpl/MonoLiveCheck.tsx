'use client';

import { useEffect, useRef, useState } from 'react';
import { ScanFace, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';

type Level2State = 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';
type Phase = 'checking' | 'unavailable' | 'ready' | 'starting' | 'finishing';

/**
 * Selfie & NIN verification powered by Mono Prove:
 *   1. The customer enters their 11-digit NIN and opens Mono Prove's live selfie flow.
 *   2. Mono verifies their NIN and live selfie liveness, then returns to /bnpl/kyc?selfie=done.
 *   3. Our server reads the verified outcome from Mono and marks Selfie & NIN complete.
 */
export default function MonoLiveCheck({
    nin: initialNin,
    state,
    refresh,
    onUnavailable,
}: {
    nin: string;
    state: Level2State;
    refresh: () => Promise<void> | void;
    onUnavailable?: () => void;
}) {
    const [phase, setPhase] = useState<Phase>('checking');
    const [nin, setNin] = useState(initialNin);
    const [consent, setConsent] = useState(false);
    const [error, setError] = useState('');
    const [result, setResult] = useState<{ status: string; message: string } | null>(null);
    const pollRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const finish = async (tries = 0) => {
        setPhase('finishing');
        try {
            const res = await fetch('/api/kyc/mono/liveness', { method: 'PATCH', credentials: 'same-origin' });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(d.error || 'Could not finish the Mono check.');
                setPhase('ready');
                return;
            }
            if (d.data?.state === 'pending') {
                if (tries < 15) {
                    pollRef.current = setTimeout(() => finish(tries + 1), 4000);
                    return;
                }
                setError('We have not received your Mono selfie result yet. Refresh this page in a minute if you already finished.');
                setPhase('ready');
                return;
            }
            setResult(d.data);
            setPhase('ready');
            await refresh();
        } catch {
            setError('Check your connection, then refresh this page.');
            setPhase('ready');
        }
    };

    useEffect(() => {
        let cancelled = false;
        fetch('/api/kyc/mono/liveness', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                if (cancelled) return;
                if (!d?.data?.enabled) {
                    setPhase('unavailable');
                    onUnavailable?.();
                    return;
                }
                const params = new URLSearchParams(window.location.search);
                if (params.get('selfie') === 'done') {
                    params.delete('selfie');
                    params.delete('reference');
                    params.delete('status');
                    const q = params.toString();
                    window.history.replaceState(null, '', window.location.pathname + (q ? `?${q}` : ''));
                    finish();
                } else {
                    setPhase('ready');
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setPhase('unavailable');
                    onUnavailable?.();
                }
            });
        return () => {
            cancelled = true;
            if (pollRef.current) clearTimeout(pollRef.current);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!nin && initialNin) setNin(initialNin);
    }, [initialNin, nin]);

    const start = async () => {
        setError('');
        setResult(null);
        setPhase('starting');
        try {
            const res = await fetch('/api/kyc/mono/liveness', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ nin: nin.trim(), consent: true, returnTo: 'web' }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok || !d.data?.url) {
                setError(d.error || d.details?.[0]?.message || 'Could not start the Mono live selfie check.');
                setPhase('ready');
                return;
            }
            window.location.assign(d.data.url);
        } catch {
            setError('Check your connection and try again.');
            setPhase('ready');
        }
    };

    const valid = /^\d{11}$/.test(nin.trim()) && consent;

    if (phase === 'checking') return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>Preparing Mono face verification…</div>;
    if (phase === 'unavailable') return null;

    if (phase === 'finishing') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                <Clock size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Checking your NIN and Mono live selfie…</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>This takes a few seconds.</div>
                </div>
            </div>
        );
    }

    if (state === 'verified') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)' }}>
                <CheckCircle2 size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>NIN and live selfie verified via Mono</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>Your face check and NIN are confirmed</div>
                </div>
            </div>
        );
    }

    if (state === 'pending') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                <Clock size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Our team is reviewing your Mono face check</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>This usually takes less than a day. You can continue your application.</div>
                </div>
            </div>
        );
    }

    const failed = result && result.status !== 'clear' && result.status !== 'attention';

    return (
        <div className="flex flex-col gap-3">
            {(failed || state === 'rejected') && (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', padding: '0.85rem 1rem', borderRadius: 'var(--radius-xl)', background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
                    <AlertTriangle size={18} style={{ flex: 'none' }} />
                    {result?.message || 'We could not verify your NIN and live selfie via Mono. Check the number and try again in good light.'}
                </div>
            )}

            <div className="form-group">
                <label className="form-label" htmlFor="mono-nin">NIN (11 digits)</label>
                <input
                    id="mono-nin"
                    className="form-input"
                    autoComplete="off"
                    inputMode="numeric"
                    placeholder="123XXXXXXXX"
                    maxLength={11}
                    value={nin}
                    onChange={e => setNin(e.target.value.replace(/\D/g, ''))}
                    disabled={phase === 'starting'}
                />
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                <input
                    id="mono-consent"
                    type="checkbox"
                    checked={consent}
                    onChange={e => setConsent(e.target.checked)}
                    style={{ marginTop: '0.2rem', width: 18, height: 18, accentColor: 'var(--primary)' }}
                />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                    I allow DandoEv and Mono to verify my NIN and compare a live selfie with my official record.
                </span>
            </label>

            {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}

            <button
                type="button"
                onClick={start}
                disabled={!valid || phase === 'starting'}
                className="btn btn-primary"
                style={{ opacity: valid ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
            >
                <ScanFace size={18} /> {phase === 'starting' ? 'Opening Mono…' : 'Start Mono live selfie check'}
            </button>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                You&apos;ll complete a quick live selfie check via Mono Prove in good light.
            </div>
        </div>
    );
}
