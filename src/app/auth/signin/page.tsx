'use client';

/* eslint-disable @next/next/no-img-element */
import { useState, Suspense } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { APP_NAME } from '@/lib/constants';
import { Eye, EyeOff, Mail, Phone, User } from 'lucide-react';

type Method = 'phone' | 'email';

/** Only send people back to a page on this site (never to another website). */
const safeRedirect = (v: string | null) => (v && v.startsWith('/') && !v.startsWith('//') && !v.startsWith('/auth') ? v : null);

function SignInPageContent() {
    const searchParams = useSearchParams();
    const redirectTo = safeRedirect(searchParams.get('redirect'));
    const [method, setMethod] = useState<Method>('phone');
    const [form, setForm] = useState({ phone: '', email: '', password: '' });
    const [showPassword, setShowPassword] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (loading) return;
        setLoading(true);
        setError('');
        try {
            const res = method === 'phone'
                ? await fetch('/api/auth/phone-signin', {
                    method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ phone: form.phone, password: form.password, web: true }),
                })
                : await fetch('/api/auth/signin', {
                    method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ email: form.email.trim(), password: form.password }),
                });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(data.error || (method === 'phone' ? 'That phone number and password don’t match.' : 'That email and password don’t match.'));
                setLoading(false);
                return;
            }
            // A full page load (not an in-app jump), so every page sees the new sign-in at once.
            // Staff go to the admin, customers to their account (or back to the page they came from).
            const home: string = data.home || '/dashboard';
            const target = home === '/admin' && (!redirectTo || redirectTo === '/dashboard') ? '/admin' : redirectTo || home;
            window.location.assign(target);
        } catch {
            setError('Network error. Check your connection and try again.');
            setLoading(false);
        }
    };

    const tab = (m: Method, icon: React.ReactNode, text: string) => (
        <button type="button" onClick={() => { setMethod(m); setError(''); }}
            style={{
                flex: 1, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '0.6rem', borderRadius: 'var(--radius-lg)',
                border: 'none', cursor: 'pointer', fontWeight: 600, fontSize: 'var(--text-sm)',
                background: method === m ? 'var(--white)' : 'transparent', color: method === m ? 'var(--primary)' : 'var(--gray-500)',
                boxShadow: method === m ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
            }}>{icon}{text}</button>
    );

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)', display: 'flex', flexDirection: 'column' }}>
            <div style={{ padding: '1rem' }}>
                <Link href="/" className="flex items-center gap-2" style={{ display: 'inline-flex' }}>
                    <img src="/logo.png" alt={APP_NAME} style={{ height: '32px', width: 'auto' }} />
                </Link>
            </div>

            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                <div className="animate-fade-in-up" style={{ maxWidth: '420px', width: '100%' }}>
                    <div style={{ textAlign: 'center', marginBottom: '2rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '1rem', color: 'var(--primary)' }}><User size={48} /></div>
                        <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, marginBottom: '0.5rem' }}>Welcome back</h1>
                        <p style={{ color: 'var(--gray-600)' }}>Sign in to your {APP_NAME} account. It’s the same account as the app.</p>
                    </div>

                    <div className="card card-elevated" style={{ padding: 'var(--space-8)', borderRadius: 'var(--radius-2xl)' }}>
                        <div style={{ display: 'flex', gap: 4, padding: 4, background: 'var(--gray-100)', borderRadius: 'var(--radius-xl)', marginBottom: '1.25rem' }}>
                            {tab('phone', <Phone size={15} />, 'Phone number')}
                            {tab('email', <Mail size={15} />, 'Email')}
                        </div>

                        {error && (
                            <div role="alert" style={{ padding: '0.75rem', background: '#FEE2E2', color: '#B91C1C', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                                {error}
                            </div>
                        )}

                        <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                            {method === 'phone' ? (
                                <div className="form-group">
                                    <label className="form-label">Phone number</label>
                                    <input className="form-input" type="tel" inputMode="tel" autoComplete="tel" required placeholder="0803 123 4567"
                                        value={form.phone} onChange={e => setForm(f => ({ ...f, phone: e.target.value }))} />
                                </div>
                            ) : (
                                <div className="form-group">
                                    <label className="form-label">Email address</label>
                                    <input className="form-input" type="email" autoComplete="email" required placeholder="you@example.com"
                                        value={form.email} onChange={e => setForm(f => ({ ...f, email: e.target.value }))} />
                                </div>
                            )}
                            <div className="form-group">
                                <label className="form-label">Password</label>
                                <div style={{ position: 'relative' }}>
                                    <input className="form-input" type={showPassword ? 'text' : 'password'} autoComplete="current-password" required placeholder="Enter your password"
                                        value={form.password} onChange={e => setForm(f => ({ ...f, password: e.target.value }))} />
                                    <button type="button" aria-label={showPassword ? 'Hide password' : 'Show password'} onClick={() => setShowPassword(!showPassword)} style={{
                                        position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)',
                                        color: 'var(--gray-500)', background: 'none', border: 'none', cursor: 'pointer'
                                    }}>{showPassword ? <EyeOff size={18} /> : <Eye size={18} />}</button>
                                </div>
                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: 6 }}>
                                    Forgot your password? Reset it in the {APP_NAME} app (Sign in → Forgot password).
                                </div>
                            </div>

                            <button type="submit" className="btn btn-primary btn-full btn-lg" style={{ marginTop: '0.5rem' }} disabled={loading}>
                                {loading ? 'Signing in…' : 'Sign in'}
                            </button>
                            {method === 'phone' && (
                                <p style={{ margin: 0, fontSize: 'var(--text-xs)', color: 'var(--gray-500)', textAlign: 'center' }}>DandoEv staff: sign in with your email.</p>
                            )}
                        </form>
                    </div>

                    <div className="text-center" style={{ marginTop: '1.5rem' }}>
                        <span style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Don&apos;t have an account? </span>
                        <Link href="/auth/signup" style={{ color: 'var(--primary)', fontWeight: 600, fontSize: 'var(--text-sm)' }}>Create account</Link>
                    </div>
                    <div className="text-center" style={{ marginTop: '2rem', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                        <Link href="/terms">Terms</Link>
                    </div>
                </div>
            </div>
        </div>
    );
}

export default function SignInPage() {
    return (
        <Suspense fallback={null}>
            <SignInPageContent />
        </Suspense>
    );
}
