'use client';

/* eslint-disable @next/next/no-img-element */
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { LayoutDashboard, LogOut } from 'lucide-react';
import { APP_NAME } from '@/lib/constants';

export type Me = { id: string; firstName: string | null; lastName: string | null; email: string | null; phone: string | null; role: string };

const STAFF = ['super_admin', 'finance_admin', 'compliance_officer', 'operations_admin'];
export const isStaff = (me: Me | null | undefined) => !!me && STAFF.includes(me.role);

/** Who is signed in on the website (null: nobody; undefined: still checking). */
export function useMe(): Me | null | undefined {
    const [me, setMe] = useState<Me | null | undefined>(undefined);
    useEffect(() => {
        let live = true;
        fetch('/api/auth/me', { credentials: 'same-origin', cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => { if (live) setMe(d?.user ?? null); })
            .catch(() => { if (live) setMe(null); });
        return () => { live = false; };
    }, []);
    return me;
}

/** Sign out, then reload so no page keeps showing the signed-in view. */
export async function signOut() {
    await fetch('/api/auth/signout', { method: 'POST', credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    window.location.assign('/');
}

/**
 * The website header. Customers see the shop and their account; staff also see Admin.
 * When staff are looking at the customer side, a bar says so with a way back.
 */
export default function SiteHeader({ fixed = false, translucent = false, extra }: { fixed?: boolean; translucent?: boolean; extra?: React.ReactNode }) {
    const me = useMe();
    const [busy, setBusy] = useState(false);
    const name = me ? [me.firstName, me.lastName].filter(Boolean).join(' ') || 'My account' : '';
    const initials = me ? `${me.firstName?.[0] ?? ''}${me.lastName?.[0] ?? ''}`.toUpperCase() || 'Me' : '';

    return (
        <div style={fixed ? { position: 'fixed', top: 0, left: 0, right: 0, zIndex: 100 } : { position: 'sticky', top: 0, zIndex: 100 }}>
            {isStaff(me) && (
                <div style={{ background: '#1A1D3A', color: '#fff', fontSize: 'var(--text-xs)', padding: '0.35rem 0' }}>
                    <div className="container flex items-center justify-between" style={{ gap: 12 }}>
                        <span>Customer view: this is the website as customers see it, with your own account.</span>
                        <Link href="/admin" style={{ color: '#fff', fontWeight: 700, textDecoration: 'underline' }}>Back to admin</Link>
                    </div>
                </div>
            )}
            <nav style={{
                background: translucent ? 'rgba(255, 245, 235, 0.85)' : 'var(--white)', backdropFilter: translucent ? 'blur(20px)' : undefined,
                borderBottom: '1px solid rgba(0,0,0,0.06)', padding: '0.75rem 0',
            }}>
                <div className="container flex items-center justify-between" style={{ gap: 12 }}>
                    <Link href="/" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                        <img src="/logo.png" alt={APP_NAME} style={{ height: '40px', width: 'auto' }} />
                    </Link>
                    <div className="flex items-center gap-3">
                        <Link href="/bikes" className="hide-mobile" style={{ fontWeight: 500, color: 'var(--gray-700)' }}>Bikes</Link>
                        {extra}
                        {me === undefined ? (
                            <span style={{ width: 120 }} />
                        ) : me ? (
                            <>
                                {isStaff(me) && (
                                    <Link href="/admin" className="btn btn-outline btn-sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                        <LayoutDashboard size={15} /> Admin
                                    </Link>
                                )}
                                <Link href="/dashboard" className="flex items-center gap-2" title={name} style={{ color: 'var(--gray-800)', fontWeight: 600 }}>
                                    <span style={{ width: 34, height: 34, borderRadius: '50%', background: 'var(--primary-gradient)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 'var(--text-xs)' }}>{initials}</span>
                                    <span className="hide-mobile">My account</span>
                                </Link>
                                <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => { setBusy(true); signOut(); }}
                                    style={{ color: 'var(--danger, #c0392b)', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                                    <LogOut size={15} /> <span className="hide-mobile">{busy ? 'Signing out…' : 'Log out'}</span>
                                </button>
                            </>
                        ) : (
                            <>
                                <Link href="/auth/signin" className="btn btn-ghost btn-sm">Sign in</Link>
                                <Link href="/auth/signup" className="btn btn-primary btn-sm">Get started</Link>
                            </>
                        )}
                    </div>
                </div>
            </nav>
        </div>
    );
}
