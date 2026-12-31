'use client';

import { useCallback, useEffect, useState } from 'react';
import { Download, Plus, Trash2 } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import { EXPENSE_CATEGORIES } from '@/lib/expense-categories';
import { CustomerCreditsPanel } from './CustomerCredits';
import PaystackBalanceCard from './PaystackBalanceCard';

type Payer = { name: string | null; bank: string | null; account: string | null; narration: string | null; method: string };
type Data = {
    totals: {
        received: number; paystackFees: number; feesUnknown: number; paidOut: number; pendingOut: number; expenses: number; net: number;
        walletMain: number; walletLocked: number; savingsPlans?: number; paidFromWallets: number; givenToCustomers?: number; bikeMoney: number;
    };
    byPurpose: { purpose: string; label: string; count: number; amount: number }[];
    payments: { id: string; date: string; customerId: string; customer: string; phone: string | null; purposeLabel: string; amount: number; fee: number | null; payer: Payer; reference: string }[];
    payouts: { id: string; date: string; customerId: string; customer: string; amount: number; status: string; what: string; to: string; reference: string }[];
    expenses: { reference: string; date: string; category: string; amount: number; description: string; paidTo: string | null; recordedBy: string | null }[];
    expenseByCategory: { category: string; amount: number }[];
    wallets: { userId: string; customer: string; phone: string | null; main: number; locked: number }[];
};

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const today = () => new Date(Date.now() + 3600_000).toISOString().slice(0, 10);

/** Admin → Money in & out: what makes up "Total revenue", who paid, fees, payouts, expenses and wallets. */
export default function MoneyPanel({ onOpenWallet }: { onOpenWallet: (userId: string, name: string) => void }) {
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [data, setData] = useState<Data | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [form, setForm] = useState({ date: today(), category: '', amount: '', description: '', paidTo: '' });
    const [formError, setFormError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    const query = useCallback((extra = '') => {
        const p = new URLSearchParams();
        if (from) p.set('from', from);
        if (to) p.set('to', to);
        const s = p.toString();
        return `/api/admin/money${s || extra ? '?' : ''}${s}${s && extra ? '&' : ''}${extra}`;
    }, [from, to]);

    const load = useCallback(() => {
        setError(null);
        fetch(query(), { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load.'); setData(d.data); })
            .catch((e) => setError(e.message));
    }, [query]);
    useEffect(() => { setData(null); load(); }, [load]);

    const saveExpense = async () => {
        setFormError(null);
        setSaving(true);
        try {
            const r = await fetch('/api/admin/money/expenses', {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...form, amount: Number(form.amount.replace(/[^\d.]/g, '')), paidTo: form.paidTo || null }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not save the expense.');
            setForm({ date: today(), category: '', amount: '', description: '', paidTo: '' });
            setAdding(false);
            load();
        } catch (e) {
            setFormError((e as Error).message);
        } finally {
            setSaving(false);
        }
    };

    const removeExpense = async (reference: string, label: string) => {
        if (!confirm(`Delete this expense?\n\n${label}\n\nA record that it was deleted is kept.`)) return;
        const r = await fetch(`/api/admin/money/expenses/${reference}`, { method: 'DELETE', credentials: 'same-origin' });
        if (!r.ok) { alert((await r.json().catch(() => ({}))).error || 'Could not delete it.'); return; }
        load();
    };

    const t = data?.totals;
    const line = (label: string, value: number, opts: { minus?: boolean; bold?: boolean; hint?: string } = {}) => (
        <div className="flex justify-between" style={{ padding: '0.5rem 0', borderBottom: '1px solid var(--gray-100)', fontWeight: opts.bold ? 800 : 400, gap: '1rem' }}>
            <span>{label}{opts.hint && <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 400 }}>{opts.hint}</span>}</span>
            <span style={{ color: opts.minus && value ? 'var(--danger)' : undefined, whiteSpace: 'nowrap' }}>{opts.minus && value ? '− ' : ''}{formatNaira(value)}</span>
        </div>
    );
    const card = { background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)', border: '1px solid var(--gray-100)', marginBottom: '1.5rem' } as const;

    return (
        <div className="animate-fade-in">
            <PaystackBalanceCard />
            <div className="flex items-end" style={{ gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1.25rem' }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">From</span><input className="form-input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">To</span><input className="form-input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
                {(from || to) && <button className="btn btn-ghost btn-sm" onClick={() => { setFrom(''); setTo(''); }}>All time</button>}
                <div style={{ flex: 1 }} />
                <button className="btn btn-outline" onClick={() => setAdding((v) => !v)}><Plus size={16} /> Record an expense</button>
                <a className="btn btn-primary" href={query('format=csv')}><Download size={16} /> Download CSV</a>
            </div>

            {adding && (
                <div style={card}>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Record an expense</h3>
                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>Money the business spent. It comes off the net below and shows in the download.</p>
                    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.75rem' }}>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">Date</span><input className="form-input" type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">Category</span>
                            <select className="form-input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                                <option value="">Choose…</option>
                                {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
                            </select>
                        </label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">Amount (₦)</span><input className="form-input" inputMode="decimal" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} placeholder="e.g. 25000" /></label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}><span className="form-label">Paid to (optional)</span><input className="form-input" value={form.paidTo} onChange={(e) => setForm({ ...form, paidTo: e.target.value })} placeholder="Supplier, staff name…" /></label>
                    </div>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: '0.75rem' }}><span className="form-label">What was it for?</span><input className="form-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="e.g. Delivery of 3 bikes to Ikeja hub" /></label>
                    {formError && <div style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)', marginTop: '0.5rem' }}>{formError}</div>}
                    <div className="flex" style={{ gap: 8, marginTop: '1rem' }}>
                        <button className="btn btn-primary" onClick={saveExpense} disabled={saving}>{saving ? 'Saving…' : 'Save expense'}</button>
                        <button className="btn btn-ghost" onClick={() => setAdding(false)}>Cancel</button>
                    </div>
                </div>
            )}

            <CustomerCreditsPanel />

            {error && <div className="badge badge-danger" style={{ padding: '0.75rem 1rem', marginBottom: '1rem' }}>{error}</div>}
            {!data && !error && <div style={{ color: 'var(--gray-500)' }}>Loading… (asking Paystack who paid older payments can take a few seconds)</div>}

            {data && t && (
                <>
                    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1.5rem' }}>
                        <div style={card}>
                            <h3 style={{ fontWeight: 700, marginBottom: '0.75rem' }}>How the total adds up</h3>
                            {line('Money received (the dashboard’s Total revenue)', t.received, { bold: true })}
                            {data.byPurpose.map((b) => (
                                <div key={b.purpose} className="flex justify-between" style={{ padding: '0.35rem 0 0.35rem 1rem', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>
                                    <span>{b.label} ({b.count})</span><span>{formatNaira(b.amount)}</span>
                                </div>
                            ))}
                            {line('Paystack fees', t.paystackFees, { minus: true, hint: t.feesUnknown ? `${t.feesUnknown} payment(s) without a fee from Paystack` : undefined })}
                            {line('Paid out to customers', t.paidOut, { minus: true, hint: t.pendingOut ? `${formatNaira(t.pendingOut)} more on its way` : 'Withdrawals and refunds' })}
                            {line('Expenses recorded', t.expenses, { minus: true })}
                            {line('Net', t.net, { bold: true })}
                        </div>
                        <div style={card}>
                            <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Customer money held</h3>
                            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '0.75rem' }}>
                                Wallet top-ups belong to the customer until they pay an instalment with them, or withdraw them.
                            </p>
                            {line('In customer wallets now', t.walletMain)}
                            {line('Locked savings now', t.walletLocked, { hint: 'The customer\'s; released when their plan is finished' })}
                            {line('Own savings plans now', t.savingsPlans ?? 0, { hint: 'The customer\'s; released on the date they chose' })}
                            {line('Given by DandoEv (bonuses, refunds…)', t.givenToCustomers ?? 0, { hint: 'In this period; now part of the wallets above' })}
                            {line('Paid from wallets towards instalments', t.paidFromWallets, { hint: 'In this period' })}
                            {line('Paid for bikes directly (instalments and purchases)', t.bikeMoney, { hint: 'In this period' })}
                        </div>
                    </div>

                    <div style={card}>
                        <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Payments received ({data.payments.length})</h3>
                        <div className="table-container">
                            <table className="table">
                                <thead><tr><th>Date</th><th>Customer</th><th>What for</th><th>Paid by</th><th style={{ textAlign: 'right' }}>Amount</th><th style={{ textAlign: 'right' }}>Fee</th></tr></thead>
                                <tbody>
                                    {data.payments.length === 0 && <tr><td colSpan={6} className="text-center text-gray-400" style={{ padding: '1.5rem' }}>No payments in this period.</td></tr>}
                                    {data.payments.map((p) => (
                                        <tr key={p.id}>
                                            <td style={{ whiteSpace: 'nowrap', fontSize: 'var(--text-sm)' }}>{when(p.date)}</td>
                                            <td>
                                                <button className="btn-link" style={{ fontWeight: 600, background: 'none', border: 0, padding: 0, cursor: 'pointer', color: 'var(--primary)', textAlign: 'left' }} onClick={() => onOpenWallet(p.customerId, p.customer)}>{p.customer}</button>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{p.phone}</div>
                                            </td>
                                            <td style={{ fontSize: 'var(--text-sm)' }}>{p.purposeLabel}</td>
                                            <td style={{ fontSize: 'var(--text-sm)' }}>
                                                <div style={{ fontWeight: 600 }}>{p.payer.name ?? '—'}</div>
                                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                                                    {[p.payer.method, p.payer.bank, p.payer.account].filter(Boolean).join(' · ')}{p.payer.narration ? ` · “${p.payer.narration}”` : ''}
                                                </div>
                                                <div style={{ color: 'var(--gray-400)', fontSize: 'var(--text-xs)', fontFamily: 'monospace' }}>{p.reference}</div>
                                            </td>
                                            <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatNaira(p.amount)}</td>
                                            <td style={{ textAlign: 'right', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>{p.fee !== null ? formatNaira(p.fee) : '—'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>

                    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '1.5rem' }}>
                        <div style={card}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Expenses ({data.expenses.length})</h3>
                            {data.expenseByCategory.length > 0 && (
                                <div style={{ marginBottom: '1rem' }}>
                                    {data.expenseByCategory.map((c) => (
                                        <div key={c.category} className="flex justify-between" style={{ fontSize: 'var(--text-sm)', padding: '0.25rem 0' }}><span>{c.category}</span><span>{formatNaira(c.amount)}</span></div>
                                    ))}
                                </div>
                            )}
                            {data.expenses.length === 0 && <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>No expenses recorded for this period. Use “Record an expense”.</div>}
                            {data.expenses.map((e) => (
                                <div key={e.reference} className="flex justify-between items-start" style={{ padding: '0.6rem 0', borderTop: '1px solid var(--gray-100)', gap: '1rem' }}>
                                    <div style={{ fontSize: 'var(--text-sm)' }}>
                                        <div style={{ fontWeight: 600 }}>{e.description}</div>
                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{e.date} · {e.category}{e.paidTo ? ` · to ${e.paidTo}` : ''}{e.recordedBy ? ` · by ${e.recordedBy}` : ''}</div>
                                    </div>
                                    <div className="flex items-center" style={{ gap: 6 }}>
                                        <span style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{formatNaira(e.amount)}</span>
                                        <button className="btn btn-ghost btn-sm" aria-label="Delete expense" onClick={() => removeExpense(e.reference, `${e.description} · ${formatNaira(e.amount)}`)}><Trash2 size={14} /></button>
                                    </div>
                                </div>
                            ))}
                        </div>
                        <div style={card}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Wallets with money ({data.wallets.length})</h3>
                            {data.wallets.length === 0 && <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>No customer has money in their wallet.</div>}
                            {data.wallets.map((w) => (
                                <div key={w.userId} className="flex justify-between items-center" style={{ padding: '0.6rem 0', borderTop: '1px solid var(--gray-100)', gap: '1rem' }}>
                                    <div style={{ fontSize: 'var(--text-sm)' }}>
                                        <div style={{ fontWeight: 600 }}>{w.customer}</div>
                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{w.phone}{w.locked ? ` · ${formatNaira(w.locked)} locked savings` : ''}</div>
                                    </div>
                                    <div className="flex items-center" style={{ gap: 8 }}>
                                        <span style={{ fontWeight: 600 }}>{formatNaira(w.main)}</span>
                                        <button className="btn btn-outline btn-sm" onClick={() => onOpenWallet(w.userId, w.customer)}>Wallet</button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    {data.payouts.length > 0 && (
                        <div style={card}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Paid out ({data.payouts.length})</h3>
                            <div className="table-container">
                                <table className="table">
                                    <thead><tr><th>Date</th><th>Customer</th><th>What</th><th>To</th><th>Status</th><th style={{ textAlign: 'right' }}>Amount</th></tr></thead>
                                    <tbody>
                                        {data.payouts.map((p) => (
                                            <tr key={p.id}>
                                                <td style={{ whiteSpace: 'nowrap', fontSize: 'var(--text-sm)' }}>{when(p.date)}</td>
                                                <td style={{ fontWeight: 600 }}>{p.customer}</td>
                                                <td>{p.what}</td>
                                                <td style={{ fontSize: 'var(--text-sm)' }}>{p.to || '—'}</td>
                                                <td><span className={`badge ${p.status === 'success' ? 'badge-success' : 'badge-warning'}`}>{p.status === 'success' ? 'Sent' : 'Sending'}</span></td>
                                                <td style={{ textAlign: 'right', fontWeight: 600 }}>{formatNaira(p.amount)}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </>
            )}
        </div>
    );
}
