'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { NIGERIAN_STATES } from '@/lib/constants';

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

type Me = {
    firstName: string | null; lastName: string | null; phone: string | null; isPhoneVerified?: boolean;
    dateOfBirth?: string | null; address?: string | null; city?: string | null; state?: string | null;
};

/**
 * Level 1 · Your details. Details given at sign-up are never asked again: this page asks only for
 * what's missing (date of birth and/or home address), saves it to the account, and goes on.
 * If nothing is missing it goes straight to verification.
 */
export default function PersonalInfoPage() {
    const router = useRouter();
    const [me, setMe] = useState<Me | null>(null);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [dateOfBirth, setDateOfBirth] = useState('');
    const [address, setAddress] = useState('');
    const [city, setCity] = useState('');
    const [state, setState] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const askDob = !!me && !me.dateOfBirth;
    const askAddress = !!me && (!me.address || !me.city || !me.state);

    /** Later steps read these from the session; they come from the account, not typed again. */
    const remember = (u: Me) => {
        const saved = JSON.parse(sessionStorage.getItem('bnpl_data') || '{}');
        sessionStorage.setItem('bnpl_data', JSON.stringify({
            ...saved,
            personalInfo: { dateOfBirth: u.dateOfBirth?.slice(0, 10), address: u.address, city: u.city, state: u.state },
        }));
    };

    useEffect(() => {
        fetch('/api/auth/me', { credentials: 'same-origin' })
            .then(async r => {
                if (!r.ok) throw new Error(r.status === 401 ? 'Please sign in first.' : 'Could not load your details.');
                const u: Me = (await r.json()).user;
                if (u.dateOfBirth && u.address && u.city && u.state) {
                    remember(u);
                    router.replace('/bnpl/kyc'); // nothing missing: nothing to retype
                    return;
                }
                setMe(u);
            })
            .catch(e => setLoadError(e.message));
    }, [router]);

    const save = async () => {
        setError(null);
        if (askDob && !dateOfBirth) return setError('Choose your date of birth.');
        if (askAddress && (address.trim().length < 8 || city.trim().length < 2 || !state)) {
            return setError('Type your full address (house number, street and area), your town and your state.');
        }
        setBusy(true);
        try {
            const r = await fetch('/api/user/profile', {
                method: 'PATCH',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    ...(askDob ? { dateOfBirth } : {}),
                    ...(askAddress ? { address: address.trim(), city: city.trim(), state } : {}),
                }),
            });
            const json = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(json.error || 'Could not save. Please try again.');
            remember({
                ...me!,
                dateOfBirth: askDob ? dateOfBirth : me!.dateOfBirth,
                ...(askAddress ? { address: address.trim(), city: city.trim(), state } : {}),
            });
            router.push('/bnpl/kyc');
        } catch (e: unknown) {
            setError(e instanceof Error ? e.message : 'Could not save. Please try again.');
        } finally {
            setBusy(false);
        }
    };

    const missing = [askDob && 'date of birth', askAddress && 'home address'].filter(Boolean).join(' and ');

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center gap-4">
                    <Link href="/bnpl/rider" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                    <div>
                        <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'var(--text-lg)' }}>Your details</div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>KYC Verification</div>
                    </div>
                </div>
            </nav>

            <div className="container-sm" style={{ padding: '1.5rem 1rem' }}>
                <Stepper current={1} />

                {loadError ? (
                    <div className="card" style={{ padding: '1.25rem' }}>{loadError}</div>
                ) : !me ? (
                    <div style={{ color: 'var(--gray-500)' }}>Loading…</div>
                ) : (
                    <>
                        <div style={{ marginBottom: '1.5rem' }}>
                            <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Add your {missing}</h1>
                            <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)' }}>
                                We don&apos;t have this yet. Everything else you gave when you signed up is already saved.
                            </p>
                        </div>

                        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                            <div className="flex flex-col gap-4">
                                {askDob && (
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="dob">Date of birth</label>
                                        <input id="dob" className="form-input" type="date" max={new Date().toISOString().slice(0, 10)}
                                            value={dateOfBirth} onChange={e => setDateOfBirth(e.target.value)} />
                                    </div>
                                )}
                                {askAddress && (
                                    <>
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="address">Home address</label>
                                            <input id="address" className="form-input" placeholder="e.g. 12 Adeola Street, Yaba" value={address} onChange={e => setAddress(e.target.value)} />
                                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.25rem' }}>As it is written on your electricity bill.</div>
                                        </div>
                                        <div className="grid grid-2" style={{ gap: '1rem' }}>
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="city">Town or city</label>
                                                <input id="city" className="form-input" placeholder="e.g. Ikeja" value={city} onChange={e => setCity(e.target.value)} />
                                            </div>
                                            <div className="form-group">
                                                <label className="form-label" htmlFor="state">State</label>
                                                <select id="state" className="form-input" value={state} onChange={e => setState(e.target.value)}>
                                                    <option value="">Choose</option>
                                                    {NIGERIAN_STATES.map(s => <option key={s} value={s}>{s}</option>)}
                                                </select>
                                            </div>
                                        </div>
                                    </>
                                )}
                                {error && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
                            </div>
                        </div>

                        <div className="flex justify-between" style={{ marginTop: '1.5rem' }}>
                            <Link href="/bikes" className="btn btn-ghost">Cancel</Link>
                            <button onClick={save} disabled={busy} className="btn btn-primary">{busy ? 'Saving…' : 'Continue →'}</button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
