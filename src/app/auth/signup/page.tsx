'use client';

/* eslint-disable @next/next/no-img-element */
import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { APP_NAME } from '@/lib/constants';
import { Bike, Eye, EyeOff, Smartphone } from 'lucide-react';

const safeRedirect = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/auth') ? v : null);
const errorBox: React.CSSProperties = { padding: '0.75rem', background: '#FEE2E2', color: '#B91C1C', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', marginBottom: '1rem' };

/**
 * Create an account on the website, the same way as in the app: name, phone and password,
 * then the 6-digit code we text to the phone. The account works in the app too.
 */
function SignUpPageContent() {
    const searchParams = useSearchParams();
    const redirectTo = safeRedirect(searchParams.get('redirect')) || '/dashboard';

    const [step, setStep] = useState<1 | 2>(1);
    const [form, setForm] = useState({ firstName: '', lastName: '', middleName: '', phone: '', password: '', confirmPassword: '', code: '' });
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [sentNote, setSentNote] = useState('');

    const updateForm = (field: keyof typeof form, value: string) => setForm(prev => ({ ...prev, [field]: value }));

    const post = async (url: string, body: unknown) => {
        const res = await fetch(url, { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, data };
    };

    const sendCode = async (e?: React.FormEvent) => {
        e?.preventDefault();
        if (loading) return;
        setError('');
        if (form.firstName.trim().length < 2 || form.lastName.trim().length < 2) return setError('Enter your surname and first name.');
        if (form.password.length < 8) return setError('Use at least 8 characters for your password.');
        if (form.password !== form.confirmPassword) return setError('The two passwords don’t match.');
        setLoading(true);
        try {
            const { ok, data } = await post('/api/auth/signup/send-code', { channel: 'phone', phone: form.phone });
            if (!ok) return setError(data.error || 'We couldn’t send the code. Check the number and try again.');
            setSentNote(data.message || '');
            setStep(2);
        } catch {
            setError('Network error. Check your connection and try again.');
        } finally {
            setLoading(false);
        }
    };

    const verify = async (e?: React.FormEvent) => {
        e?.preventDefault();
        if (loading) return;
        setError('');
        setLoading(true);
        try {
            const { ok, data } = await post('/api/auth/signup/verify', {
                channel: 'phone', phone: form.phone, code: form.code,
                firstName: form.firstName.trim(), lastName: form.lastName.trim(), middleName: form.middleName.trim(), password: form.password, web: true,
            });
            if (!ok) {
                setError(data.error || 'That code didn’t work. Try again.');
                setLoading(false);
                return;
            }
            // Signed in: a full page load so every page sees it.
            window.location.assign(data.home ? redirectTo : `/auth/signin?redirect=${encodeURIComponent(redirectTo)}`);
        } catch {
            setError('Network error. Check your connection and try again.');
            setLoading(false);
        }
    };

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '1rem' }}>
                <Link href="/" className="flex items-center gap-2" style={{ display: 'inline-flex' }}>
                    <img src="/logo.png" alt={APP_NAME} style={{ height: '32px', width: 'auto' }} />
                </Link>
            </div>

            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                <div className="animate-fade-in-up" style={{ maxWidth: '420px', width: '100%' }}>
                    {step === 1 ? (
                        <>
                            <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem', color: 'var(--primary)' }}><Bike size={48} /></div>
                                <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Create account</h1>
                                <p style={{ color: 'var(--gray-600)' }}>One account for the {APP_NAME} website and app.</p>
                            </div>

                            <div className="card card-elevated" style={{ padding: 'var(--space-8)', borderRadius: 'var(--radius-2xl)' }}>
                                {error && <div role="alert" style={errorBox}>{error}</div>}
                                <form onSubmit={sendCode} className="flex flex-col gap-4">
                                    <div className="grid grid-2" style={{ gap: '1rem' }}>
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="surname">Surname</label>
                                            <input id="surname" className="form-input" required maxLength={60} autoComplete="family-name"
                                                value={form.lastName} onChange={e => updateForm('lastName', e.target.value)} />
                                        </div>
                                        <div className="form-group">
                                            <label className="form-label" htmlFor="first-name">First name</label>
                                            <input id="first-name" className="form-input" required maxLength={60} autoComplete="given-name"
                                                value={form.firstName} onChange={e => updateForm('firstName', e.target.value)} />
                                        </div>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label" htmlFor="middle-name">Middle name (optional)</label>
                                        <input id="middle-name" className="form-input" maxLength={60} autoComplete="additional-name" aria-describedby="middle-name-help"
                                            value={form.middleName} onChange={e => updateForm('middleName', e.target.value)} />
                                        <span id="middle-name-help" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>If your NIN has a middle name, please add it.</span>
                                    </div>
                                    <div role="note" style={{ display: 'flex', gap: 8, alignItems: 'flex-start', fontSize: 'var(--text-sm)', color: 'var(--gray-600)', background: 'var(--gray-50)', borderRadius: 'var(--radius-md)', padding: '0.625rem 0.75rem', marginTop: '-0.25rem' }}>
                                        <span aria-hidden style={{ fontWeight: 700, color: 'var(--primary)' }}>ⓘ</span>
                                        <span>Type your names exactly as they are on your NIN slip, with the surname in the surname box. If they don&apos;t match, your identity check will fail and you&apos;ll be asked to fix it.</span>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Phone number</label>
                                        <input className="form-input" type="tel" inputMode="tel" autoComplete="tel" required placeholder="0803 123 4567"
                                            value={form.phone} onChange={e => updateForm('phone', e.target.value)} />
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Password</label>
                                        <div style={{ position: 'relative' }}>
                                            <input className="form-input" type={showPassword ? 'text' : 'password'} autoComplete="new-password" required placeholder="At least 8 characters"
                                                value={form.password} onChange={e => updateForm('password', e.target.value)} />
                                            <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)} style={{
                                                position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)',
                                                color: 'var(--gray-500)', background: 'none', border: 'none', cursor: 'pointer',
                                            }}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                                        </div>
                                    </div>
                                    <div className="form-group">
                                        <label className="form-label">Confirm password</label>
                                        <input className="form-input" type="password" autoComplete="new-password" required placeholder="Type it again"
                                            value={form.confirmPassword} onChange={e => updateForm('confirmPassword', e.target.value)} />
                                    </div>
                                    <button type="submit" className="btn btn-primary btn-full btn-lg" disabled={loading} style={{ marginTop: '0.5rem' }}>
                                        {loading ? 'Sending code…' : 'Text me a code'}
                                    </button>
                                </form>
                            </div>

                            <div className="text-center" style={{ marginTop: '1.5rem' }}>
                                <span style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Already have an account? </span>
                                <Link href="/auth/signin" style={{ color: 'var(--primary)', fontWeight: 600, fontSize: 'var(--text-sm)' }}>Sign in</Link>
                            </div>
                        </>
                    ) : (
                        <>
                            <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem', color: 'var(--primary)' }}><Smartphone size={48} /></div>
                                <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Check your phone</h1>
                                <p style={{ color: 'var(--gray-600)' }}>{sentNote || `We texted a 6-digit code to ${form.phone}.`}</p>
                            </div>

                            <div className="card card-elevated" style={{ padding: 'var(--space-8)', borderRadius: 'var(--radius-2xl)' }}>
                                {error && <div role="alert" style={errorBox}>{error}</div>}
                                <form onSubmit={verify} className="flex flex-col gap-4">
                                    <div className="form-group">
                                        <label className="form-label">6-digit code</label>
                                        <input className="form-input" inputMode="numeric" autoComplete="one-time-code" placeholder="000000" maxLength={6}
                                            style={{ textAlign: 'center', fontSize: 'var(--text-2xl)', letterSpacing: '0.5em', fontWeight: 700 }}
                                            value={form.code} onChange={e => updateForm('code', e.target.value.replace(/\D/g, ''))} />
                                    </div>
                                    <button type="submit" className="btn btn-primary btn-full btn-lg" disabled={loading || form.code.length !== 6}>
                                        {loading ? 'Creating your account…' : 'Create account'}
                                    </button>
                                    <div className="flex justify-between">
                                        <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setStep(1); setError(''); }} disabled={loading}>← Change details</button>
                                        <button type="button" className="btn btn-ghost btn-sm" style={{ color: 'var(--primary)' }} disabled={loading} onClick={() => sendCode()}>Send the code again</button>
                                    </div>
                                </form>
                            </div>
                        </>
                    )}

                    <div className="text-center" style={{ marginTop: '2rem', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                        <Link href="/terms">Terms</Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default function SignUpPage() {
    return (
        <Suspense fallback={null}>
            <SignUpPageContent />
        </Suspense>
    );
}
