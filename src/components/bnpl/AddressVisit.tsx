'use client';

import { useEffect, useState } from 'react';
import { MapPin, CheckCircle2, AlertTriangle } from 'lucide-react';
import { NIGERIAN_STATES } from '@/lib/constants';

type State = 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';

const DEFAULT_DISCOS = ['IKEJA', 'EKO', 'ABUJA', 'IBADAN', 'ENUGU', 'PH', 'JOS', 'KADUNA', 'KANO', 'YOLA', 'BENIN', 'ABA'];

/**
 * Proof of address powered by Mono House Address Verification:
 * The customer confirms their home address and enters their electricity meter number + DisCo.
 * Mono verifies the address and utility owner instantly. Utility bill upload remains a fallback.
 */
export default function AddressVisit({
    state,
    refresh,
    prefill,
    onUnavailable,
}: {
    state: State;
    refresh: () => Promise<void> | void;
    prefill?: { address?: string; city?: string; state?: string };
    onUnavailable?: () => void;
}) {
    const [enabled, setEnabled] = useState<boolean | null>(null);
    const [discos, setDiscos] = useState<string[]>(DEFAULT_DISCOS);
    const [form, setForm] = useState({
        flatNumber: '',
        buildingNumber: '',
        street: prefill?.address || '',
        landmark: '',
        city: prefill?.city || '',
        lga: '',
        state: prefill?.state || '',
        discoCode: 'IKEJA',
        meterNumber: '',
    });
    const [consent, setConsent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        let cancelled = false;
        fetch('/api/kyc/address', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                if (cancelled) return;
                const on = !!d?.data?.enabled;
                setEnabled(on);
                if (Array.isArray(d?.data?.discoCodes) && d.data.discoCodes.length) {
                    setDiscos(d.data.discoCodes);
                }
                if (!on) onUnavailable?.();
            })
            .catch(() => {
                if (!cancelled) {
                    setEnabled(false);
                    onUnavailable?.();
                }
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
        setForm({ ...form, [k]: e.target.value });

    const valid =
        form.buildingNumber.trim() &&
        form.street.trim() &&
        form.city.trim() &&
        form.state &&
        form.discoCode &&
        form.meterNumber.trim().length >= 6 &&
        consent;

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
            if (!res.ok) {
                setError(d.error || d.details?.[0]?.message || 'Could not verify address with Mono.');
            } else {
                await refresh();
            }
        } catch {
            setError('Could not reach DandoEv. Check your connection and try again.');
        } finally {
            setBusy(false);
        }
    };

    if (enabled === null) return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-400)' }}>Checking Mono address verification…</div>;
    if (!enabled) return null;

    if (state === 'verified') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--success-bg)', color: 'var(--success)' }}>
                <CheckCircle2 size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Home address verified via Mono</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>Utility meter and address confirmed</div>
                </div>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            {(state === 'needs_info' || state === 'rejected') && (
                <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'flex-start', padding: '0.85rem 1rem', borderRadius: 'var(--radius-xl)', background: 'var(--danger-bg)', color: 'var(--danger)', fontSize: 'var(--text-sm)' }}>
                    <AlertTriangle size={18} />
                    We could not confirm this address automatically. Please verify your meter number and address below, or upload a utility bill.
                </div>
            )}

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-disco">Electricity DisCo *</label>
                    <select id="addr-disco" className="form-input" value={form.discoCode} onChange={set('discoCode')}>
                        {discos.map(d => (
                            <option key={d} value={d}>{d}</option>
                        ))}
                    </select>
                </div>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-meter">Meter number *</label>
                    <input
                        id="addr-meter"
                        className="form-input"
                        maxLength={30}
                        placeholder="e.g. 45012345678"
                        value={form.meterNumber}
                        onChange={set('meterNumber')}
                    />
                </div>
            </div>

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

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.75rem' }}>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-city">City / town *</label>
                    <input id="addr-city" className="form-input" maxLength={80} value={form.city} onChange={set('city')} />
                </div>
                <div className="form-group">
                    <label className="form-label" htmlFor="addr-state">State *</label>
                    <select id="addr-state" className="form-input" value={form.state} onChange={set('state')}>
                        <option value="">Select state</option>
                        {NIGERIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                    </select>
                </div>
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem', cursor: 'pointer' }}>
                <input
                    id="addr-consent"
                    type="checkbox"
                    checked={consent}
                    onChange={e => setConsent(e.target.checked)}
                    style={{ marginTop: '0.2rem', width: 18, height: 18, accentColor: 'var(--primary)' }}
                />
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>
                    I agree that DandoEv and Mono may verify my home address using my electricity meter details.
                </span>
            </label>

            {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}

            <button
                type="button"
                onClick={submit}
                disabled={!valid || busy}
                className="btn btn-primary"
                style={{ opacity: valid ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
            >
                <MapPin size={18} /> {busy ? 'Verifying with Mono…' : 'Verify address with Mono'}
            </button>
        </div>
    );
}
