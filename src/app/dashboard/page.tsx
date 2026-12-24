'use client';

/* eslint-disable @next/next/no-img-element */
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Bike, CalendarDays, Copy, FileText, Landmark, Receipt, ShoppingBag, Wallet } from 'lucide-react';
import SiteHeader, { useMe } from '@/components/layout/SiteHeader';
import PaymentCalendar from '@/components/admin/PaymentCalendar';
import GetTheApp from '@/components/layout/GetTheApp';
import { formatNaira, formatDate } from '@/lib/utils';

type Repayment = { id: string; installmentNumber: number; amount: string | number; amountPaid: string | number; dueDate: string; status: string };
type Loan = {
    id: string; status: string; tenure: number; createdAt: string; disbursedAt: string | null;
    monthlyRepayment: string | number | null; repaymentIntervalDays: number | null; totalRepayable: string | number | null; numberOfInstallments: number | null;
    bike: { name: string; brand: string; images: string[] };
    repayments?: Repayment[];
};
type Order = { id: string; status: string; totalAmount: string | number; createdAt: string; bike?: { name: string; images: string[] } };
type Tx = { id: string; title: string; subtitle: string | null; amount: number; status: string; date: string };
type WalletInfo = { mainBalance: string | number; lockedSaving: string | number } | null;
type Withdraw = { available: number; bonus: number; min: number; savedBank: { bankName: string; accountLast4: string; accountName: string | null } | null; blocked: string | null };
type Funding = { bankName: string; accountNumber: string; accountName: string };

const n = (v: unknown) => Number(v ?? 0) || 0;
const card: React.CSSProperties = { padding: '1.5rem', borderRadius: 'var(--radius-2xl)' };
const muted: React.CSSProperties = { color: 'var(--gray-500)', fontSize: 'var(--text-sm)' };
const EVERY: Record<number, string> = { 1: 'Daily', 7: 'Weekly', 14: 'Every 2 weeks', 30: 'Monthly' };

async function getJson<T>(url: string): Promise<T | null> {
    const r = await fetch(url, { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
    if (!r || !r.ok) return null;
    return r.json().catch(() => null);
}

/** Everything on the account page, from the same endpoints the app uses (all limited to the signed-in customer). */
async function fetchAccount() {
    const [l, o, d, t, w] = await Promise.all([
        getJson<{ data: Loan[] }>('/api/loans'),
        getJson<{ data: Order[] }>('/api/orders'),
        getJson<{ profile: { wallet: WalletInfo } }>('/api/user/dashboard'),
        getJson<{ data: { items: Tx[] } }>('/api/user/transactions'),
        getJson<{ data: Withdraw }>('/api/wallet/withdraw'),
    ]);
    return { loans: l?.data ?? [], orders: o?.data ?? [], wallet: d?.profile?.wallet ?? null, tx: t?.data?.items ?? [], withdraw: w?.data ?? null };
}

const STATUS: Record<string, { label: string; tone: string; text: string }> = {
    pending: { label: 'Submitted', tone: 'badge-warning', text: 'Your application is in. Finish any remaining steps in the DandoEv app.' },
    under_review: { label: 'Under review', tone: 'badge-warning', text: 'We’re checking your application. We’ll let you know in the app as soon as there’s a decision.' },
    approved: { label: 'Approved', tone: 'badge-success', text: 'Your bike is reserved. At pickup, open the DandoEv app and tap “I’ve picked up my bike” to scan the code staff show you. Payments start that day.' },
    active: { label: 'Active', tone: 'badge-info', text: '' },
    defaulted: { label: 'Overdue', tone: 'badge-danger', text: 'Some payments are overdue. Pay now to keep your bike and avoid more fees.' },
    completed: { label: 'Paid off', tone: 'badge-success', text: 'You’ve paid off your plan. The bike is yours.' },
    rejected: { label: 'Not approved', tone: 'badge-danger', text: 'This application wasn’t approved. See the reason and your options in the app.' },
    cancelled: { label: 'Cancelled', tone: 'badge-primary', text: '' },
};

/** The customer's own account on the website: their plan, payments, wallet and orders, all live. */
export default function DashboardPage() {
    const me = useMe();
    const [loans, setLoans] = useState<Loan[] | null>(null);
    const [orders, setOrders] = useState<Order[]>([]);
    const [wallet, setWallet] = useState<WalletInfo>(null);
    const [tx, setTx] = useState<Tx[]>([]);
    const [withdraw, setWithdraw] = useState<Withdraw | null>(null);
    const [funding, setFunding] = useState<Funding | null | 'unavailable'>(null);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const apply = useCallback((a: Awaited<ReturnType<typeof fetchAccount>>) => {
        setLoans(a.loans); setOrders(a.orders); setWallet(a.wallet); setTx(a.tx); setWithdraw(a.withdraw);
    }, []);
    const load = useCallback(() => { fetchAccount().then(apply); }, [apply]);

    useEffect(() => {
        if (!me) return;
        let live = true;
        fetchAccount().then((a) => { if (live) apply(a); });
        return () => { live = false; };
    }, [me, apply]);
    useEffect(() => { if (me === null) window.location.replace('/auth/signin?redirect=/dashboard'); }, [me]);

    if (!me || loans === null) {
        return (
            <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
                <SiteHeader />
                <div className="container" style={{ padding: '3rem 0', ...muted }}>Loading your account…</div>
            </div>
        );
    }

    const plan = loans.find((l) => ['active', 'defaulted', 'approved', 'under_review', 'pending'].includes(l.status)) ?? loans[0] ?? null;
    const reps = plan?.repayments ?? [];
    const paid = reps.reduce((s, r) => s + n(r.amountPaid), 0);
    const total = n(plan?.totalRepayable);
    const next = reps.find((r) => r.status !== 'paid' && r.status !== 'waived');
    const paidCount = reps.filter((r) => r.status === 'paid').length;
    const st = plan ? STATUS[plan.status] ?? { label: plan.status, tone: 'badge-primary', text: '' } : null;
    const started = plan && ['active', 'defaulted', 'completed'].includes(plan.status);

    const openInvoice = async (loanId: string) => {
        const w = window.open('', '_blank');
        const d = await getJson<{ data: { viewUrl: string } }>(`/api/loans/${loanId}/invoice`);
        if (d?.data?.viewUrl) { if (w) w.location.href = d.data.viewUrl; else window.location.href = d.data.viewUrl; }
        else { w?.close(); setMessage({ ok: false, text: 'Your invoice isn’t ready yet. It’s issued when your application is approved.' }); }
    };

    const showFunding = async () => {
        const r = await fetch('/api/wallet/funding-account', { credentials: 'same-origin', cache: 'no-store' }).catch(() => null);
        const d = r ? await r.json().catch(() => null) : null;
        setFunding(r?.ok && d?.data?.accountNumber ? d.data : 'unavailable');
    };

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <SiteHeader />
            <div className="container" style={{ padding: '2rem 0 4rem' }}>
                <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, marginBottom: 4 }}>Hello, {me.firstName || 'there'}</h1>
                <p style={{ ...muted, marginBottom: '1.5rem' }}>Your DandoEv account. Everything here matches the app.</p>
                {message && <div role="status" style={{ marginBottom: '1rem', padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)', background: message.ok ? '#ECFDF3' : '#FEE2E2', color: message.ok ? '#067647' : '#B91C1C', fontSize: 'var(--text-sm)' }}>{message.text}</div>}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem', alignItems: 'start' }}>
                    {/* ---- Plan ---- */}
                    <div className="card" style={card}>
                        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}><Bike size={20} /> My plan</h2>
                        {!plan ? (
                            <>
                                <p style={muted}>You don’t have a plan yet. Choose a bike, pick how long and how often you want to pay, then finish your application in the app.</p>
                                <Link href="/bikes" className="btn btn-primary" style={{ marginTop: '1rem' }}>Choose a bike</Link>
                            </>
                        ) : (
                            <>
                                <div className="flex items-center gap-3" style={{ marginBottom: '1rem' }}>
                                    <div style={{ width: 72, height: 56, borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', overflow: 'hidden', flexShrink: 0 }}>
                                        {plan.bike.images?.[0] && <img src={plan.bike.images[0]} alt={plan.bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain' }} />}
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontWeight: 700 }}>{plan.bike.brand} {plan.bike.name}</div>
                                        <div style={muted}>{plan.tenure}-month plan · {EVERY[plan.repaymentIntervalDays ?? 7] ?? 'Weekly'} {formatNaira(n(plan.monthlyRepayment))}</div>
                                    </div>
                                    {st && <span className={`badge ${st.tone}`}>{st.label}</span>}
                                </div>
                                {st?.text && <p style={{ ...muted, marginBottom: '1rem' }}>{st.text}</p>}
                                {started && total > 0 && (
                                    <>
                                        <div className="flex justify-between" style={{ fontSize: 'var(--text-sm)', marginBottom: 6 }}>
                                            <span>Paid {formatNaira(paid)}</span><span style={muted}>of {formatNaira(total)}</span>
                                        </div>
                                        <div style={{ height: 10, borderRadius: 999, background: 'var(--gray-100)', overflow: 'hidden' }}>
                                            <div style={{ width: `${Math.min(100, (paid / total) * 100)}%`, height: '100%', background: 'var(--primary-gradient, var(--primary))' }} />
                                        </div>
                                        <div style={{ ...muted, marginTop: 6 }}>{paidCount} of {plan.numberOfInstallments ?? reps.length} payments made</div>
                                        {next && (
                                            <div style={{ marginTop: '1rem', padding: '0.85rem 1rem', borderRadius: 'var(--radius-lg)', background: next.status === 'overdue' ? '#FEE2E2' : 'var(--gray-50)' }}>
                                                <div style={muted}>{next.status === 'overdue' ? 'Overdue payment' : 'Next payment'}</div>
                                                <div style={{ fontWeight: 800, fontSize: 'var(--text-xl)' }}>{formatNaira(n(next.amount) - n(next.amountPaid))}</div>
                                                <div style={muted}>Due {formatDate(next.dueDate)}. Taken from your wallet first, then your linked card or account.</div>
                                            </div>
                                        )}
                                    </>
                                )}
                                {['approved', 'active', 'defaulted', 'completed'].includes(plan.status) && (
                                    <button className="btn btn-outline btn-sm" style={{ marginTop: '1rem', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={() => openInvoice(plan.id)}>
                                        <FileText size={15} /> View my invoice
                                    </button>
                                )}
                            </>
                        )}
                    </div>

                    {/* ---- Wallet ---- */}
                    <div className="card" style={card}>
                        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}><Wallet size={20} /> Wallet</h2>
                        <div style={muted}>Balance</div>
                        <div style={{ fontWeight: 800, fontSize: 'var(--text-3xl)', color: n(wallet?.mainBalance) < 0 ? 'var(--danger)' : undefined }}>{formatNaira(n(wallet?.mainBalance))}</div>
                        {n(wallet?.mainBalance) < 0 && <div style={muted}>This is what you owe. Top up to clear it.</div>}
                        {n(wallet?.lockedSaving) > 0 && <div style={muted}>Plus {formatNaira(n(wallet?.lockedSaving))} in savings, released when your plan is finished.</div>}
                        {withdraw && withdraw.bonus > 0 && <div style={muted}>{formatNaira(withdraw.bonus)} of it is a DandoEv bonus: it pays instalments and can’t be withdrawn.</div>}

                        <div style={{ marginTop: '1.25rem', display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <button className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: 6 }} onClick={showFunding}>
                                <Landmark size={15} /> Top up by bank transfer
                            </button>
                            {funding && funding !== 'unavailable' && (
                                <div style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-lg)', background: 'var(--gray-50)', fontSize: 'var(--text-sm)' }}>
                                    <div style={muted}>Send any amount to your own DandoEv account. It shows in your wallet within minutes.</div>
                                    <div style={{ marginTop: 8, fontWeight: 800, fontSize: 'var(--text-xl)', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: 8 }}>
                                        {funding.accountNumber}
                                        <button type="button" aria-label="Copy account number" className="btn btn-ghost btn-sm" onClick={() => { navigator.clipboard?.writeText(funding.accountNumber); setMessage({ ok: true, text: 'Account number copied.' }); }}><Copy size={14} /></button>
                                    </div>
                                    <div>{funding.bankName} · {funding.accountName}</div>
                                </div>
                            )}
                            {funding === 'unavailable' && <div style={muted}>Bank transfer top-up isn’t available for your account yet. Top up with a card in the DandoEv app.</div>}
                            <WithdrawBox info={withdraw} onDone={(text) => { setMessage({ ok: true, text }); load(); }} onError={(text) => setMessage({ ok: false, text })} />
                        </div>
                    </div>
                </div>

                {started && (
                    <div className="card" style={{ ...card, marginTop: '1.25rem' }}>
                        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '0.5rem', display: 'flex', alignItems: 'center', gap: 8 }}><CalendarDays size={20} /> Payment calendar</h2>
                        <PaymentCalendar userId="me" />
                    </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.25rem', marginTop: '1.25rem', alignItems: 'start' }}>
                    {/* ---- Transactions ---- */}
                    <div className="card" style={card}>
                        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}><Receipt size={20} /> Recent activity</h2>
                        {tx.length === 0 ? <p style={muted}>No money in or out yet.</p> : (
                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                {tx.slice(0, 10).map((t) => (
                                    <div key={t.id} className="flex items-center gap-3" style={{ padding: '0.6rem 0', borderBottom: '1px solid var(--gray-100)' }}>
                                        <span style={{ width: 32, height: 32, borderRadius: 999, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: t.amount >= 0 ? '#ECFDF3' : 'var(--gray-100)', color: t.amount >= 0 ? '#067647' : 'var(--gray-600)' }}>
                                            {t.amount >= 0 ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                                        </span>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{t.title}</div>
                                            <div style={{ ...muted, fontSize: 'var(--text-xs)' }}>{[t.subtitle, formatDate(t.date), t.status !== 'success' ? t.status : null].filter(Boolean).join(' · ')}</div>
                                        </div>
                                        <div style={{ fontWeight: 700, color: t.amount >= 0 ? '#067647' : 'var(--gray-800)' }}>{t.amount >= 0 ? '+' : '−'}{formatNaira(Math.abs(t.amount))}</div>
                                    </div>
                                ))}
                            </div>
                        )}
                        <Link href="/receipts" className="btn btn-ghost btn-sm" style={{ marginTop: '0.75rem' }}>Receipts</Link>
                    </div>

                    {/* ---- Orders ---- */}
                    <div className="card" style={card}>
                        <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '1rem', display: 'flex', alignItems: 'center', gap: 8 }}><ShoppingBag size={20} /> Orders (paid in full)</h2>
                        {orders.length === 0 ? <p style={muted}>No orders. Bikes you buy outright show here.</p> : orders.slice(0, 6).map((o) => (
                            <div key={o.id} className="flex items-center justify-between" style={{ padding: '0.6rem 0', borderBottom: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
                                <div><div style={{ fontWeight: 600 }}>{o.bike?.name ?? 'Order'}</div><div style={{ ...muted, fontSize: 'var(--text-xs)' }}>{formatDate(o.createdAt)} · #{o.id.slice(0, 8).toUpperCase()}</div></div>
                                <div style={{ textAlign: 'right' }}><div style={{ fontWeight: 700 }}>{formatNaira(n(o.totalAmount))}</div><div style={{ ...muted, fontSize: 'var(--text-xs)', textTransform: 'capitalize' }}>{o.status}</div></div>
                            </div>
                        ))}
                    </div>
                </div>

                <div style={{ marginTop: '1.25rem' }}><GetTheApp /></div>
            </div>
        </div>
    );
}

function WithdrawBox({ info, onDone, onError }: { info: Withdraw | null; onDone: (t: string) => void; onError: (t: string) => void }) {
    const [open, setOpen] = useState(false);
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    if (!info) return null;
    if (info.blocked) return <div style={muted}>{info.blocked}</div>;
    if (!open) {
        return (
            <button className="btn btn-outline btn-sm" style={{ alignSelf: 'flex-start' }} disabled={info.available < info.min} onClick={() => setOpen(true)}
                title={info.available < info.min ? `You can withdraw from ${formatNaira(info.min)}.` : undefined}>
                Withdraw to my bank
            </button>
        );
    }
    if (!info.savedBank) return <div style={muted}>Add the bank account to send money to in the DandoEv app (Wallet → Withdraw). After that you can withdraw here too.</div>;
    const value = Number(amount.replace(/[^0-9.]/g, ''));
    const submit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy) return;
        if (!(value >= info.min) || value > info.available) return onError(`Enter between ${formatNaira(info.min)} and ${formatNaira(info.available)}.`);
        if (!confirm(`Send ${formatNaira(value)} to ${info.savedBank!.bankName} ••••${info.savedBank!.accountLast4}?`)) return;
        setBusy(true);
        const r = await fetch('/api/wallet/withdraw', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ amount: value }) }).catch(() => null);
        const d = r ? await r.json().catch(() => ({})) : {};
        setBusy(false);
        if (r?.ok) { setOpen(false); setAmount(''); onDone(d.message || 'Withdrawal sent.'); } else onError(d.error || 'The withdrawal didn’t go through. Try again.');
    };
    return (
        <form onSubmit={submit} style={{ padding: '0.85rem 1rem', borderRadius: 'var(--radius-lg)', background: 'var(--gray-50)', display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={muted}>Available to withdraw: <strong>{formatNaira(info.available)}</strong>, to {info.savedBank.bankName} ••••{info.savedBank.accountLast4}{info.savedBank.accountName ? ` (${info.savedBank.accountName})` : ''}</div>
            <div className="flex gap-2">
                <input className="form-input" inputMode="numeric" placeholder="Amount" value={amount} onChange={(e) => setAmount(e.target.value)} style={{ flex: 1 }} />
                <button type="submit" className="btn btn-primary btn-sm" disabled={busy}>{busy ? 'Sending…' : 'Withdraw'}</button>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
            </div>
        </form>
    );
}
