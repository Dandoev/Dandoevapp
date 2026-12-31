'use client';

/* eslint-disable @next/next/no-img-element */
import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { CheckCircle2 } from 'lucide-react';
import SiteHeader from '@/components/layout/SiteHeader';
import GetTheApp from '@/components/layout/GetTheApp';
import { useCatalogueBike } from '@/lib/catalogue';
import { formatNaira } from '@/lib/utils';
import { frequencyOf } from '@/lib/loan-terms';

type OpenLoan = { id: string; status: string; bike?: { name?: string } };

/**
 * After choosing a bike and plan on the website: the application itself (identity checks,
 * selfie, BVN, guarantors) is done in the DandoEv app, so there is one way to apply.
 */
function ContinueInApp() {
    const q = useSearchParams();
    const bikeId = q.get('bike');
    const tenure = Number(q.get('tenure')) || null;
    const every = Number(q.get('every')) || null;
    const amount = Number(q.get('amount')) || null;
    const colour = q.get('color');
    const { data: bike } = useCatalogueBike(bikeId);
    const [open, setOpen] = useState<OpenLoan | null>(null);

    useEffect(() => {
        fetch('/api/loans', { credentials: 'same-origin', cache: 'no-store' })
            .then((r) => (r.ok ? r.json() : null))
            .then((d) => setOpen((d?.data as OpenLoan[] | undefined)?.find((l) => ['pending', 'under_review', 'approved', 'active', 'defaulted'].includes(l.status)) ?? null))
            .catch(() => null);
    }, []);

    const steps = [
        'Open the DandoEv app and sign in with the same phone number or email you use here.',
        bike ? `Go to Shop and choose the ${bike.brand} ${bike.name}${colour ? ` in ${colour}` : ''}.` : 'Go to Shop and choose your bike.',
        tenure || every ? `Pick ${[tenure ? `${tenure} months` : null, every ? frequencyOf(every).label.toLowerCase() + ' payments' : null].filter(Boolean).join(', ')}, then tap Apply.` : 'Pick how long and how often you want to pay, then tap Apply.',
        'Verify your identity (a selfie, your NIN and BVN) and add your guarantors. It takes about 10 minutes.',
        'We review it and tell you in the app. When you’re approved, you pick up your bike: ₦0 down payment.',
    ];

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <SiteHeader />
            <div className="container" style={{ padding: '2rem 0 4rem', maxWidth: 760 }}>
                <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, marginBottom: 6 }}>Finish your application in the app</h1>
                <p style={{ color: 'var(--gray-600)', marginBottom: '1.5rem' }}>Applying needs your phone’s camera for the identity check, so the application is done in the DandoEv app.</p>

                {open && (
                    <div className="card" style={{ padding: '1rem 1.25rem', borderRadius: 'var(--radius-xl)', marginBottom: '1rem', background: '#FFFAEB', border: '1px solid #FEDF89' }}>
                        You already have an application{open.bike?.name ? ` for the ${open.bike.name}` : ''}. <Link href="/dashboard" style={{ fontWeight: 700, color: 'var(--primary)' }}>See it in your account</Link>.
                    </div>
                )}

                {bike && (
                    <div className="card flex items-center gap-4" style={{ padding: '1rem 1.25rem', borderRadius: 'var(--radius-xl)', marginBottom: '1rem' }}>
                        <div style={{ width: 96, height: 72, borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', overflow: 'hidden', flexShrink: 0 }}>
                            {bike.images?.[0] && <img src={bike.images[0]} alt={bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
                        </div>
                        <div>
                            <div style={{ fontWeight: 700 }}>{bike.brand} {bike.name}</div>
                            <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>
                                {[colour, tenure ? `${tenure} months` : null, every ? frequencyOf(every).label : null, amount ? `${formatNaira(amount)} per payment` : null, '₦0 down payment'].filter(Boolean).join(' · ')}
                            </div>
                        </div>
                    </div>
                )}

                <div className="card" style={{ padding: '1.5rem', borderRadius: 'var(--radius-2xl)', marginBottom: '1rem' }}>
                    <ol style={{ margin: 0, paddingLeft: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 12 }}>
                        {steps.map((s, i) => (
                            <li key={i} className="flex gap-3" style={{ alignItems: 'flex-start' }}>
                                <span style={{ width: 26, height: 26, borderRadius: 999, background: 'var(--primary)', color: '#fff', fontWeight: 700, fontSize: 13, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{i + 1}</span>
                                <span style={{ paddingTop: 2 }}>{s}</span>
                            </li>
                        ))}
                    </ol>
                    <div className="flex items-center gap-2" style={{ marginTop: '1rem', color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>
                        <CheckCircle2 size={16} color="#067647" /> After you apply, you can follow it, see your payments and use your wallet here on the website too.
                    </div>
                </div>

                <GetTheApp />
                <div style={{ marginTop: '1rem' }}><Link href="/bikes" className="btn btn-ghost btn-sm">← Back to bikes</Link></div>
            </div>
        </div>
    );
}

export default function ContinuePage() {
    return <Suspense fallback={null}><ContinueInApp /></Suspense>;
}
