'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Landmark, CheckCircle2, Clock, AlertTriangle } from 'lucide-react';
import { APP_NAME } from '@/lib/constants';
import { formatNaira } from '@/lib/utils';

type Mandate = { id?: string; provider?: string; status: string; readyToDebit: boolean; bankName: string | null; accountLast4: string | null; amountLimit: number; endDate: string; url: string | null };
type Bank = { id: string; name: string; note?: string };
type State = { enabled: boolean; hasLoan: boolean; mandate: Mandate | null; accounts?: Mandate[]; canAddAccount?: boolean; maxAccounts?: number; bankOptions?: Bank[] | null };

/**
 * Direct debit for plan repayments (Paystack, or Mono for older ones). The provider returns the
 * customer here with ?done=1. A rider can add more than one bank account.
 */
export default function DirectDebitPage() {
    const [state, setState] = useState<State | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [returnedSignedOut, setReturnedSignedOut] = useState(false);
    const [linkProblem, setLinkProblem] = useState<string | null>(null);
    const [bank, setBank] = useState('');
    // Opened from the texted link: no sign-in, only the bank question.
    const [link, setLink] = useState<{ u: string; t: string; banks: Bank[] } | null>(null);

    useEffect(() => {
        // From the link we text riders (/api/direct-debit/start) when it can't go on to the bank page.
        const q = new URLSearchParams(window.location.search);
        if (q.has('expired') || q.has('error')) {
            setLinkProblem(q.has('expired')
                ? 'This link isn’t complete or isn’t valid. Open the full link from your SMS again, open the DandoEV app → Payments → "Pay automatically from your bank", or ask us to send a new link.'
                : q.get('error') === 'plan'
                ? 'There is no current plan on your account to set up direct debit for. If you think this is wrong, please contact us.'
                : q.get('error') === 'bank'
                ? 'Automatic payments don’t work with that bank yet. Open the link again and choose another bank, or pay from your wallet or with a card.'
                : q.get('error') === 'limit'
                ? 'This link has been opened too many times today. Please try again tomorrow, or use the DandoEV app → Payments.'
                : 'We couldn’t open the direct-debit page just now. Please try the link again in a few minutes, or use the DandoEV app → Payments.');
            return;
        }
        if (q.has('choose') && q.get('u') && q.get('t')) {
            fetch('/api/direct-debit/banks')
                .then(r => r.json())
                .then(d => setLink({ u: q.get('u')!, t: q.get('t')!, banks: d?.data?.banks ?? [] }))
                .catch(() => setLinkProblem('We couldn’t load the list of banks. Please open the link again in a few minutes.'));
            return;
        }
        const returned = q.has('done');
        if (returned) window.history.replaceState(null, '', '/direct-debit');
        let tries = 0;
        let stop = false;
        const load = async () => {
            const res = await fetch('/api/payments/mandate', { method: returned ? 'PATCH' : 'GET', credentials: 'same-origin' });
            if (res.status === 401) {
                // Back from the bank page in a browser that isn't signed in (e.g. opened from the app).
                if (returned) setReturnedSignedOut(true);
                else window.location.assign('/auth/signin?redirect=/direct-debit');
                return;
            }
            const d = await res.json().catch(() => null);
            if (returned) {
                const g = await fetch('/api/payments/mandate', { credentials: 'same-origin' }).then(r => r.json()).catch(() => null);
                if (!stop) setState(g?.data ?? null);
            } else if (!stop) setState(d?.data ?? null);
            const s = d?.data?.mandate?.status;
            if (returned && !stop && (s === 'initiated' || s === 'approved') && ++tries < 10) setTimeout(load, 6000);
        };
        load().catch(() => setError('Could not load your direct debit.'));
        return () => { stop = true; };
    }, []);

    const start = async (addAccount = false) => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch('/api/payments/mandate', {
                method: 'POST', credentials: 'same-origin',
                headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...(addAccount ? { addAccount: true } : {}), ...(bank ? { bank } : {}) }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) { setError(d.error || 'Could not start the direct debit.'); return; }
            window.location.assign(d.data.url);
        } finally {
            setBusy(false);
        }
    };

    const m = state?.mandate;
    const onAccounts = (state?.accounts ?? []).filter((a) => a.status === 'ready');
    const banks = link?.banks ?? state?.bankOptions ?? [];
    const needsBank = banks.length > 0 && !bank;
    const bankQuestion = banks.length ? (
        <div style={{ marginBottom: '1rem' }}>
            <label htmlFor="debit-bank" className="form-label">Which bank do you want to use?</label>
            <select id="debit-bank" className="form-input" value={bank} onChange={(e) => setBank(e.target.value)}>
                <option value="">Choose your bank</option>
                {banks.map((b) => <option key={b.id} value={b.id}>{b.name}{b.note ? ` (${b.note})` : ''}</option>)}
            </select>
            <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)', lineHeight: 1.6, marginTop: '0.5rem' }}>
                Bank not on the list? It doesn&apos;t work with automatic payments yet. Choose another of your banks, or pay from your wallet or with a card.
            </p>
        </div>
    ) : null;
    const card = { padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' } as const;

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--primary)', padding: '1rem 0' }}>
                <div className="container-sm text-center">
                    <span style={{ fontFamily: 'var(--font-display)', fontWeight: 800, fontSize: '1.5rem', color: 'var(--white)' }}>{APP_NAME}</span>
                </div>
            </nav>
            <div className="container-sm" style={{ padding: '2rem 1rem' }}>
                <div className="card card-elevated" style={card}>
                    <div className="flex items-center gap-3" style={{ marginBottom: '1rem' }}>
                        <Landmark size={22} color="var(--primary)" />
                        <h1 style={{ fontWeight: 800, fontSize: 'var(--text-xl)' }}>Pay by direct debit</h1>
                    </div>

                    {returnedSignedOut && (
                        <div className="alert alert-success">
                            <strong>Thanks — you&apos;re done here.</strong> Go back to the {APP_NAME} app. We&apos;ll notify you as soon as your bank activates the direct debit.
                        </div>
                    )}

                    {linkProblem && <div className="alert alert-warning">{linkProblem}</div>}

                    {!state && !link && !error && !returnedSignedOut && !linkProblem && <p style={{ color: 'var(--gray-500)' }}>Loading…</p>}

                    {link && (
                        <>
                            <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6, marginBottom: '1rem' }}>
                                Link your bank account so your plan payments are collected automatically on their due dates. On the next page you&apos;ll choose your account and send a small confirmation transfer from it.
                            </p>
                            {bankQuestion}
                            <button className="btn btn-primary w-full" disabled={busy || needsBank} onClick={() => {
                                setBusy(true);
                                window.location.assign(`/api/direct-debit/start?${new URLSearchParams({ u: link.u, t: link.t, ...(bank ? { bank } : {}) })}`);
                            }}>
                                {busy ? 'Opening your bank page…' : 'Continue'}
                            </button>
                        </>
                    )}

                    {state && !state.enabled && <p style={{ color: 'var(--gray-600)' }}>Direct debit isn&apos;t available yet. Your payments will be taken from your wallet or card.</p>}

                    {state?.enabled && !state.hasLoan && !m && <p style={{ color: 'var(--gray-600)' }}>You can set up direct debit once you have applied for a plan.</p>}

                    {m?.status === 'ready' && (
                        <div className="alert alert-success" style={{ display: 'flex', gap: '0.75rem' }}>
                            <CheckCircle2 size={18} />
                            <div>
                                <strong>Direct debit is on.</strong>
                                <p style={{ fontSize: 'var(--text-sm)', marginTop: '0.25rem' }}>
                                    {onAccounts.length > 1
                                        ? <>Each payment is taken on its due date, if your wallet doesn&apos;t cover it, from one of: {onAccounts.map((a) => `${a.bankName ?? 'Bank'}${a.accountLast4 ? ` ••••${a.accountLast4}` : ''}`).join(', ')}. If one is short, we try the next.</>
                                        : <>Each payment is taken from {m.bankName ?? 'your bank'}{m.accountLast4 ? ` ••••${m.accountLast4}` : ''} on its due date, if your wallet doesn&apos;t cover it.{m.provider !== 'paystack' ? <> Up to {formatNaira(m.amountLimit)} in total until {new Date(m.endDate).toLocaleDateString('en-NG', { dateStyle: 'medium' })}.</> : null}</>}
                                </p>
                            </div>
                        </div>
                    )}

                    {state?.canAddAccount && (
                        <div style={{ marginBottom: '1rem' }}>
                            <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6, marginBottom: '0.75rem' }}>
                                Paid into another account? Add it too (up to {state.maxAccounts ?? 3}). If one account is short on a due day, we take the payment from the next one.
                            </p>
                            {bankQuestion}
                            <button className="btn btn-secondary w-full" disabled={busy || needsBank} onClick={() => start(true)}>
                                {busy ? 'Opening your bank page…' : 'Add another bank account'}
                            </button>
                        </div>
                    )}

                    {(m?.status === 'approved' || (m?.status === 'initiated' && !m.url)) && (
                        <div className="alert alert-info" style={{ display: 'flex', gap: '0.75rem' }}>
                            <Clock size={18} />
                            <div>
                                <strong>{m.status === 'approved' ? 'Approved by your bank' : 'Waiting for your bank'}</strong>
                                <p style={{ fontSize: 'var(--text-sm)', marginTop: '0.25rem' }}>Banks usually activate a direct debit within a few minutes, sometimes up to 24 hours. We&apos;ll notify you when it&apos;s on.</p>
                            </div>
                        </div>
                    )}

                    {m && ['rejected', 'expired', 'failed', 'cancelled'].includes(m.status) && (
                        <div className="alert alert-danger" style={{ display: 'flex', gap: '0.75rem', marginBottom: '1rem' }}>
                            <AlertTriangle size={18} />
                            <div>{m.status === 'expired' ? 'The last set-up wasn’t authorised in time.' : m.status === 'rejected' ? 'Your bank didn’t approve the last attempt.' : 'The last attempt didn’t complete.'} You can try again.</div>
                        </div>
                    )}

                    {state?.enabled && state.hasLoan && (!m || m.url || ['rejected', 'expired', 'failed', 'cancelled'].includes(m.status)) && (
                        <>
                            <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6, marginBottom: '1rem' }}>
                                Link your bank account so your plan payments are collected automatically on their due dates. You&apos;ll pick your account and send a small confirmation transfer from it (<strong>₦50</strong>, or ₦100 from some banks). It confirms the account is yours; it doesn&apos;t go to {APP_NAME}. Each payment taken from your bank includes a <strong>₦50</strong> service charge. You can add more accounts afterwards.
                            </p>
                            {bankQuestion}
                            <button className="btn btn-primary w-full" disabled={busy || needsBank} onClick={() => start()}>
                                {busy ? 'Opening your bank page…' : m?.url ? 'Continue set-up' : 'Set up direct debit'}
                            </button>
                        </>
                    )}

                    {error && <div className="alert alert-danger" style={{ marginTop: '1rem' }}>{error}</div>}

                    <div style={{ marginTop: '1.5rem', textAlign: 'center' }}>
                        <Link href="/" style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Back to {APP_NAME}</Link>
                    </div>
                </div>
            </div>
        </div>
    );
}
