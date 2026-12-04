'use client';

import { useEffect, useState } from 'react';
import { MapPin, Clock, CheckCircle2, AlertTriangle, ExternalLink, Copy } from 'lucide-react';
import { NIGERIAN_STATES } from '@/lib/constants';

type State = 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';

/**
 * Level 3 with Bytid: the customer gives their home address, then opens a link on their
 * phone while at home. Bytid checks the address exists and compares it with the phone's
 * location. A utility bill upload remains the fallback.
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
    const [link, setLink] = useState<{ url: string; expiresAt: string | null } | null>(null);
    const [copied, setCopied] = useState(false);
    const [form, setForm] = useState({
        flatNumber: '', buildingNumber: '', street: prefill?.address || '', landmark: '',
        city: prefill?.city || '', lga: '', state: prefill?.state || '',
    });
    const [consent, setConsent] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const load = async () => {
        try {
            const r = await fetch('/api/kyc/address', { credentials: 'same-origin' });
            const d = r.ok ? await r.json() : null;
            const on = !!d?.data?.enabled;
            setEnabled(on);
            if (!on) onUnavailable?.();
            const latest = d?.data?.latest;
            setLink(latest?.linkUrl ? { url: latest.linkUrl, expiresAt: latest.linkExpiresAt } : null);
        } catch {
            setEnabled(false);
            onUnavailable?.();
        }
    };

    // The GET also refreshes the result from Bytid, so coming back to this page shows it.
    useEffect(() => { load(); // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { if (state === 'pending') load(); // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [state]);

    const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setForm({ ...form, [k]: e.target.value });
    const valid = form.buildingNumber.trim() && form.street.trim() && form.city.trim() && form.state && consent;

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
            if (!res.ok) setError(d.error || d.details?.[0]?.message || 'Could not start the address check.');
            else {
                if (d.data?.linkUrl) setLink({ url: d.data.linkUrl, expiresAt: d.data.linkExpiresAt });
                await refresh();
            }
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
                <div><div style={{ fontWeight: 700 }}>Home address verified</div><div style={{ fontSize: 'var(--text-xs)' }}>Confirmed with your phone&apos;s location</div></div>
            </div>
        );
    }

    if (state === 'pending' && link) {
        const copy = async () => {
            try { await navigator.clipboard.writeText(link.url); setCopied(true); setTimeout(() => setCopied(false), 2000); } catch {}
        };
        return (
            <div className="flex flex-col gap-3">
                <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                    <MapPin size={24} style={{ flex: 'none' }} />
                    <div>
                        <div style={{ fontWeight: 700 }}>Confirm your address from home</div>
                        <div style={{ fontSize: 'var(--text-xs)' }}>
                            Open the link on your phone <strong>while you are at home</strong> and allow location access. It takes under a minute.
                            {link.expiresAt && <> The link works until {new Date(link.expiresAt).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}.</>}
                        </div>
                    </div>
                </div>
                <a href={link.url} target="_blank" rel="noopener noreferrer" className="btn btn-primary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                    <ExternalLink size={18} /> Open the address check
                </a>
                <button className="btn btn-ghost btn-sm" onClick={copy} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}>
                    <Copy size={14} /> {copied ? 'Link copied' : 'Copy link to open on your phone'}
                </button>
            </div>
        );
    }

    if (state === 'pending') {
        return (
            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', padding: '1rem', borderRadius: 'var(--radius-xl)', background: 'var(--warning-bg)', color: 'var(--warning)' }}>
                <Clock size={24} />
                <div>
                    <div style={{ fontWeight: 700 }}>Checking your address</div>
                    <div style={{ fontSize: 'var(--text-xs)' }}>Our team is reviewing the result. We&apos;ll notify you. You can continue your application.</div>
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
                        ? 'Your address link expired before it was finished. Start again below — or upload a utility bill.'
                        : 'We could not verify this address. Please check it and try again, or upload a utility bill below.'}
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
                <label className="form-label" htmlFor="addr-landmark">Nearest landmark</label>
                <input id="addr-landmark" className="form-input" maxLength={150} placeholder="e.g. Opposite First Bank, near the filling station" value={form.landmark} onChange={set('landmark')} />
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
                    I agree that DandoEv and its partner Bytid may check this address and compare it with my phone&apos;s location when I open the link at home.
                </span>
            </label>
            {error && <div role="alert" style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
            <button onClick={submit} disabled={!valid || busy} className="btn btn-primary" style={{ opacity: valid ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}>
                <MapPin size={18} /> {busy ? 'Starting…' : 'Get my address link'}
            </button>
        </div>
    );
}
