'use client';

import { useEffect, useState } from 'react';
import { MapPin, Clock, CheckCircle2, AlertTriangle } from 'lucide-react';
import { NIGERIAN_STATES } from '@/lib/constants';

type State = 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';

/**
 * Level 3 with YouVerify: the customer gives their home address and a nearby landmark,
 * and a field agent visits to confirm they live there.
 */
export default function AddressVisit({
    state, refresh, prefill, onUnavailable,
}: {
    state: State;
    refresh: () => Promise<void> | void;
    prefill?: { address?: string; city?: string; state?: string };
    onUnavailable?: () => void;
}) {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [form, setForm] = useState({
        flatNumber: '', buildingNumber: '', street: prefill?.address || '', landmark: '',
        city: prefill?.city || '', lga: '', state: prefill?.state || '',
    });
    const [consent, setConsent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch('/api/kyc/address', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                const on = !!d?.data?.enabled;
                setEnabled(on);
                if (!on) onUnavailable?.();
            })
            .catch(() => { setEnabled(false); onUnavailable?.(); });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
    const valid = form.buildingNumber.trim() && form.street.trim() && form.landmark.trim() && form.city.trim() && form.state && consent;

    const submit = async () => {
        setBusy(true);
        setError('');
        try {
            const res = await fetch('/api/kyc/address', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...Object.fromEntries(Object.entries(form).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v)),
                    consent: true,
                }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) setError(d.error || d.details?.[0]?.message || 'Could not book the visit.');
            else await refresh();
        } catch {
            setError('Could not reach DandoEv. Check your connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    if (enabled === null) return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>Checking address verification…</div>;
    if (!enabled) return null;

    if (state === 'verified') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)' }}>
                <CheckCircle2 size={24} />
                <div><div style={{ fontWeight: 700 }}>Home address verified</div><div style={{ fontSize: 'var(--text-xs)' }}>Confirmed by a field agent</div></div>
            </div>
        );
    }

    if (state === 'pending') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                <Clock size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Address visit booked</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>An agent will visit to confirm you live there, usually within a few days. We&apos;ll notify you. You can continue your application.</div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            {(state === 'needs_info' || state === 'rejected') && (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', padding: '0.85rem 1rem', borderRadius: 'var(--radius-xl)', background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
                    <AlertTriangle size={18} />
                    {state === 'needs_info'
                        ? 'Our agent could not confirm your address. Check the details and landmark, then book again — or upload a utility bill below.'
                        : 'We could not verify this address. Please check it and book again, or upload a utility bill below.'}
                </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-building">House / building no. *</label>
                    <input id="addr-building" className="form-input" maxLength={30} value={form.buildingNumber} onChange={set('buildingNumber')} />
                </div>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-flat">Flat no.</label>
                    <input id="addr-flat" className="form-input" maxLength={30} value={form.flatNumber} onChange={set('flatNumber')} />
                </div>
            </div>
            <div className="form-group">
                <label className="form-label" htmlFor="addr-street">Street *</label>
                <input id="addr-street" className="form-input" maxLength={150} placeholder="e.g. Adeola Odeku Street" value={form.street} onChange={set('street')} />
            </div>
            <div className="form-group">
                <label className="form-label" htmlFor="addr-landmark">Nearest landmark *</label>
                <input id="addr-landmark" className="form-input" maxLength={150} placeholder="e.g. Opposite First Bank, near the filling station" value={form.landmark} onChange={set('landmark')} />
                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>Helps the agent find you.</div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-city">City / town *</label>
                    <input id="addr-city" className="form-input" maxLength={80} value={form.city} onChange={set('city')} />
                </div>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-lga">LGA</label>
                    <input id="addr-lga" className="form-input" maxLength={80} value={form.lga} onChange={set('lga')} />
                </div>
            </div>
            <div className="form-group">
                <label className="form-label" htmlFor="addr-state">State *</label>
                <select id="addr-state" className="form-input" value={form.state} onChange={set('state')}>
                    <option value="">Select state</option>
                    {NIGERIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                </select>
            </div>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                <input id="addr-consent" type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)}
                    style={{ marginTop: '0.2rem', width: 18, height: 18, accentColor: 'var(--primary)' }} />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                    I agree that a verification agent from DandoEv&apos;s partner YouVerify may visit this address to confirm I live there.
                </span>
            </label>
            {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
            <button onClick={submit} disabled={!valid || busy} className="btn btn-primary" style={{ opacity: valid ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                <MapPin size={18} /> {busy ? 'Booking…' : 'Book address visit'}
            </button>
        </div>
    );
}
