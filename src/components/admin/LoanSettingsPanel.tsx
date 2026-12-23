'use client';

import { useEffect, useMemo, useState } from 'react';
import CollectionSchedule from './CollectionSchedule';
import SupportContactSettings from './SupportContactSettings';
import CustomerMessagesSettings from './CustomerMessagesSettings';
import { Save, RotateCcw } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import { CUSTOMER_FREQUENCIES, DEFAULT_LOAN_TERMS, WEEKDAYS, allowedFrequencies, frequencyOf, quotePlan, type LoanTerms } from '@/lib/loan-terms';
import { DEFAULT_SAVINGS_PLANS, type SavingsPlanSettings } from '@/lib/savings-plans';

type Form = Omit<LoanTerms, 'tenureOptions' | 'savingsPlans'> & { tenureOptions: string; savingsPlans: SavingsPlanSettings };

const toForm = (t: LoanTerms): Form => ({
    ...t,
    tenureOptions: t.tenureOptions.join(', '),
    savingsPlans: t.savingsPlans ?? DEFAULT_SAVINGS_PLANS,
    paymentFrequencies: allowedFrequencies(t),
    dailyRestDay: t.dailyRestDay === undefined ? 0 : t.dailyRestDay,
});

const field: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: '0.3rem' };
const hint: React.CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--gray-500)' };

/**
 * Admin → Loan Settings. Changes apply to NEW applications only: each loan keeps the
 * terms it was applied for on.
 */
export default function LoanSettingsPanel({ canEdit = true }: { canEdit?: boolean }) {
    const [form, setForm] = useState<Form | null>(null);
    const [saved, setSaved] = useState<Form | null>(null);
    const [updatedAt, setUpdatedAt] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [examplePrice, setExamplePrice] = useState(800000);

    useEffect(() => {
        fetch('/api/admin/loan-settings', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then(d => {
                const f = toForm({ ...DEFAULT_LOAN_TERMS, ...(d?.data ?? {}) });
                setForm(f);
                setSaved(f);
                setUpdatedAt(d?.data?.updatedAt ?? null);
            })
            .catch(() => setMessage({ ok: false, text: 'Could not load the loan settings.' }));
    }, []);

    const tenures = useMemo(
        () => (form?.tenureOptions ?? '').split(/[\s,]+/).map(Number).filter(n => Number.isInteger(n) && n > 0),
        [form?.tenureOptions]
    );

    if (!form) return <div className="text-center py-10 text-gray-400">Loading loan settings…</div>;

    const set = <K extends keyof Form>(k: K, v: Form[K]) => { setForm({ ...form, [k]: v }); setMessage(null); };
    const num = (k: keyof Form) => (e: React.ChangeEvent<HTMLInputElement>) => set(k, (e.target.value === '' ? 0 : Number(e.target.value)) as never);
    const dirty = JSON.stringify(form) !== JSON.stringify(saved);
    const offered = allowedFrequencies(form);
    const weekdayApplies = offered.includes(7);
    // Switch a way of paying on or off; the one shown first moves if it was switched off.
    const toggleFrequency = (days: number, on: boolean) => {
        const next = on ? [...new Set([...offered, days])].sort((a, b) => a - b) : offered.filter((d) => d !== days);
        if (!next.length) return;
        setForm({ ...form, paymentFrequencies: next, repaymentIntervalDays: next.includes(form.repaymentIntervalDays) ? form.repaymentIntervalDays : next.includes(7) ? 7 : next[0] });
        setMessage(null);
    };
    const terms: LoanTerms = { ...form, tenureOptions: tenures.length ? tenures : [form.defaultTenure] };
    const example = quotePlan(examplePrice, tenures.includes(form.defaultTenure) ? form.defaultTenure : tenures[0] || 12, terms);
    const freq = frequencyOf(form.repaymentIntervalDays);

    const save = async () => {
        setBusy(true);
        setMessage(null);
        try {
            const res = await fetch('/api/admin/loan-settings', {
                method: 'PUT',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...form, insuranceCover: (form.insuranceCover ?? []).map(l => l.trim()).filter(Boolean).slice(0, 12), tenureOptions: tenures, repaymentDayOfWeek: weekdayApplies ? form.repaymentDayOfWeek : null }),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) {
                setMessage({
                    ok: false,
                    text: res.status === 403
                        ? 'Only a super admin or finance admin can change the loan settings.'
                        : d.details?.[0]?.message || d.error || 'Could not save.',
                });
                return;
            }
            const f = toForm(d.data);
            setForm(f);
            setSaved(f);
            setUpdatedAt(new Date().toISOString());
            setMessage({ ok: true, text: 'Saved. New applications use these terms; existing loans keep theirs.' });
        } catch {
            setMessage({ ok: false, text: 'Could not reach the server.' });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex flex-col gap-4">
            <div className="alert alert-info" style={{ fontSize: 'var(--text-sm)' }}>
                These terms apply to <strong>new applications</strong>. Every loan keeps the terms it was applied for on, so changing them never alters an existing customer&apos;s payments.
                {updatedAt && <> Last changed {new Date(updatedAt).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}.</>}
                {!canEdit && <> You can view these settings; only a super admin or finance admin can change them.</>}
            </div>

            <fieldset disabled={!canEdit || busy} style={{ border: 'none', padding: 0, margin: 0 }}>
                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Payments</h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1rem' }}>
                        <div style={field}>
                            <span className="form-label">How riders may pay</span>
                            <div className="flex" style={{ gap: '1rem', flexWrap: 'wrap', padding: '0.5rem 0' }}>
                                {CUSTOMER_FREQUENCIES.map(d => (
                                    <label key={d} className="flex items-center" style={{ gap: 6, fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                                        <input type="checkbox" checked={offered.includes(d)} disabled={offered.length === 1 && offered.includes(d)} onChange={e => toggleFrequency(d, e.target.checked)} />
                                        {frequencyOf(d).label}
                                    </label>
                                ))}
                            </div>
                            <span style={hint}>Riders choose one of these on the bike page, before KYC. Keep at least one on.</span>
                        </div>
                        <label style={field}>
                            <span className="form-label">Selected first</span>
                            <select className="form-input" value={offered.includes(form.repaymentIntervalDays) ? form.repaymentIntervalDays : offered[0]} onChange={e => set('repaymentIntervalDays', Number(e.target.value))}>
                                {offered.map(d => <option key={d} value={d}>{frequencyOf(d).label}</option>)}
                            </select>
                            <span style={hint}>What riders see until they pick.</span>
                        </label>
                        {weekdayApplies && (
                            <label style={field}>
                                <span className="form-label">Payment day (weekly plans)</span>
                                <select className="form-input" value={form.repaymentDayOfWeek ?? ''} onChange={e => set('repaymentDayOfWeek', e.target.value === '' ? null : Number(e.target.value))}>
                                    <option value="">Same weekday as approval</option>
                                    {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
                                </select>
                            </label>
                        )}
                        {offered.includes(1) && (
                            <label style={field}>
                                <span className="form-label">Rest day (daily plans)</span>
                                <select className="form-input" value={form.dailyRestDay ?? ''} onChange={e => set('dailyRestDay', e.target.value === '' ? null : Number(e.target.value))}>
                                    <option value="">No rest day (pay 7 days a week)</option>
                                    {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d} (pay 6 days a week)</option>)}
                                </select>
                                <span style={hint}>No daily payment falls on this day. The plan total stays the same; each payment is a little higher.</span>
                            </label>
                        )}
                        <label style={field}>
                            <span className="form-label">Plan lengths (months)</span>
                            <input className="form-input" value={form.tenureOptions} onChange={e => set('tenureOptions', e.target.value)} placeholder="6, 12, 18" />
                            <span style={hint}>Separate with commas.</span>
                        </label>
                        <label style={field}>
                            <span className="form-label">Default plan length</span>
                            <select className="form-input" value={form.defaultTenure} onChange={e => set('defaultTenure', Number(e.target.value))}>
                                {(tenures.length ? tenures : [form.defaultTenure]).map(t => <option key={t} value={t}>{t} months</option>)}
                            </select>
                        </label>
                    </div>
                </div>

            </fieldset>

            {/* Its own save: when payments are collected each day. */}
            <CollectionSchedule canEdit={canEdit} />
            <SupportContactSettings canEdit={canEdit} />
            <CustomerMessagesSettings canEdit={canEdit} />

            <fieldset disabled={!canEdit || busy} style={{ border: 'none', padding: 0, margin: 0 }}>
                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Interest, fees and savings</h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                        <label style={field}><span className="form-label">Interest (% per month, flat)</span>
                            <input className="form-input" type="number" step="0.1" min={0} value={form.interestRatePercent} onChange={num('interestRatePercent')} /></label>
                        <label style={field}><span className="form-label">Processing fee (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.processingFee} onChange={num('processingFee')} /></label>
                        <label style={field}><span className="form-label">Comprehensive insurance (% of bike price)</span>
                            <input className="form-input" type="number" step="0.5" min={0} max={50} value={form.insurancePercent ?? 10} onChange={num('insurancePercent')} />
                            <span style={hint}>Health &amp; personal accident cover, added to the plan total.</span></label>
                        <label style={{ ...field, gridColumn: '1 / -1' }}><span className="form-label">What the insurance covers (one per line)</span>
                            <textarea className="form-input" rows={4} value={(form.insuranceCover ?? []).join('\n')} onChange={e => set('insuranceCover', e.target.value.split('\n'))}
                                placeholder={'Hospital bills up to ₦…\nAccidental death or permanent disability: ₦…\nHow to claim: call …'} />
                            <span style={hint}>Customers see these lines when they tap the insurance line in the app (bike page, plan, checkout). Up to 12 lines.</span></label>
                        <label style={field}><span className="form-label">Legacy fallback savings (₦ per day)</span>
                            <input className="form-input" type="number" min={0} value={form.savingsPerDay} onChange={num('savingsPerDay')} />
                            <span style={hint}>Savings are now optional via the 4 plans below.</span></label>
                        <label style={field}><span className="form-label">Out of hub fee — Lagos (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.deliveryFeeLagos} onChange={num('deliveryFeeLagos')} />
                            <span style={hint}>For bikes on a plan. Added to the plan total.</span></label>
                        <label style={field}><span className="form-label">Out of hub fee — other states (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.deliveryFeeOtherStates} onChange={num('deliveryFeeOtherStates')} />
                            <span style={hint}>For bikes on a plan.</span></label>
                    </div>
                </div>

                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Direct debit</h3>
                    <p style={{ ...hint, marginBottom: '0.75rem' }}>When a plan is approved, the rider is texted a link to approve automatic payments from their bank (Mono). If their wallet is short on a payment day, the payment is taken from their bank.</p>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                        <input type="checkbox" checked={form.requireDirectDebit !== false} onChange={e => set('requireDirectDebit', e.target.checked)} />
                        Required before handover: a plan bike can’t be handed over until the rider has approved it
                    </label>
                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600, marginTop: 8 }}>
                        <input type="checkbox" checked={form.savingsDebitCharge === true} onChange={e => set('savingsDebitCharge', e.target.checked)} />
                        Add the direct-debit service charge to savings plans paid from the bank (off: savings debits cost the customer nothing extra)
                    </label>
                </div>

                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Buying outright</h3>
                    <p style={{ ...hint, marginBottom: '1rem' }}>What customers who pay for the bike in full are charged on top of the bike. Hub pick-up is always free.</p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', marginBottom: '1rem' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                            <input type="checkbox" checked={form.outrightInsurance !== false} onChange={e => set('outrightInsurance', e.target.checked)} />
                            Charge comprehensive insurance ({form.insurancePercent ?? 10}% of the bike price)
                        </label>
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                            <input type="checkbox" checked={form.outrightProcessingFee === true} onChange={e => set('outrightProcessingFee', e.target.checked)} />
                            Charge the processing fee (₦{Number(form.processingFee).toLocaleString()}, once per checkout)
                        </label>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                        <label style={field}><span className="form-label">Out of hub fee — Lagos (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.outrightDeliveryFeeLagos} onChange={num('outrightDeliveryFeeLagos')} /></label>
                        <label style={field}><span className="form-label">Out of hub fee — other states (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.outrightDeliveryFeeOtherStates} onChange={num('outrightDeliveryFeeOtherStates')} /></label>
                    </div>
                </div>

                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Optional savings plans &amp; interest rates</h3>
                    <p style={{ ...hint, marginBottom: '1rem' }}>Customers can optionally pick one of these 4 savings plans during BNPL application. Update the monthly interest rate (%) and default contribution for each plan.</p>
                    {([
                        { key: 'daily', label: 'Daily plan', amountLabel: 'Default daily amount (₦)' },
                        { key: 'weekly', label: 'Weekly plan', amountLabel: 'Default weekly amount (₦)' },
                        { key: 'monthly', label: 'Monthly plan', amountLabel: 'Default monthly amount (₦)' },
                        { key: 'custom', label: 'Custom plan (hours / days)', amountLabel: 'Default per-interval amount (₦)' },
                    ] as const).map(plan => {
                        const cfg = form.savingsPlans[plan.key];
                        const setPlan = (patch: Partial<{ interestRatePercent: number; defaultAmount: number }>) =>
                            set('savingsPlans', { ...form.savingsPlans, [plan.key]: { ...cfg, ...patch } });
                        return (
                            <div key={plan.key} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '0.85rem' }}>
                                <label style={field}>
                                    <span className="form-label">{plan.label} — interest rate (% / month)</span>
                                    <input
                                        className="form-input"
                                        type="number"
                                        step="0.1"
                                        min={0}
                                        max={50}
                                        value={cfg.interestRatePercent}
                                        onChange={e => setPlan({ interestRatePercent: e.target.value === '' ? 0 : Number(e.target.value) })}
                                    />
                                </label>
                                <label style={field}>
                                    <span className="form-label">{plan.amountLabel}</span>
                                    <input
                                        className="form-input"
                                        type="number"
                                        min={0}
                                        value={cfg.defaultAmount}
                                        onChange={e => setPlan({ defaultAmount: e.target.value === '' ? 0 : Number(e.target.value) })}
                                    />
                                </label>
                            </div>
                        );
                    })}
                </div>

                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Applications: affordability and plan changes</h3>
                    <p style={{ ...hint, marginBottom: '1rem' }}>When Mono says a customer can&apos;t afford their plan, the app suggests plans that cost no more than this share of what is paid into their bank account each month.</p>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                        <label style={field}><span className="form-label">Most of monthly income a plan may take (%)</span>
                            <input className="form-input" type="number" min={5} max={100} value={form.maxRepaymentToIncomePercent} onChange={num('maxRepaymentToIncomePercent')} />
                            <span style={hint}>30% is a common limit.</span></label>
                        <label style={field}><span className="form-label">Bank accounts per application</span>
                            <input className="form-input" type="number" min={1} max={5} value={form.maxBankAccounts} onChange={num('maxBankAccounts')} />
                            <span style={hint}>How many accounts Mono checks before we stop asking for another. Each is billed.</span></label>
                        <label style={field}><span className="form-label">Plan changes per application</span>
                            <input className="form-input" type="number" min={0} max={10} value={form.maxPlanChanges} onChange={num('maxPlanChanges')} />
                            <span style={hint}>Each change is re-checked by Mono (billed). 0 turns customer plan changes off.</span></label>
                    </div>
                </div>

                <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Late payments and limits</h3>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem' }}>
                        <label style={field}><span className="form-label">Late fee (% of the payment)</span>
                            <input className="form-input" type="number" step="0.1" min={0} value={form.lateFeePercent} onChange={num('lateFeePercent')} />
                            <span style={hint}>Charged on what&apos;s unpaid when the grace period ends.</span></label>
                        <label style={field}><span className="form-label">Extra late fee per further day (%)</span>
                            <input className="form-input" type="number" step="0.1" min={0} max={10} value={form.lateFeeDailyPercent ?? 0} onChange={num('lateFeeDailyPercent')} />
                            <span style={hint}>Added for each further day it stays unpaid (e.g. 2% on day one, then 3%, 4%…). Plans approved from when this was first set.</span></label>
                        <label style={field}><span className="form-label">Payments kept in the wallet</span>
                            <input className="form-input" type="number" min={0} max={12} value={form.walletReserveInstalments ?? 2} onChange={num('walletReserveInstalments')} />
                            <span style={hint}>While a plan is open, the wallet keeps anything owed now plus this many upcoming payments. Customers and riders can withdraw the rest. Defaulted plans keep everything.</span></label>
                        <label style={field}><span className="form-label">Grace period (days)</span>
                            <input className="form-input" type="number" min={0} value={form.gracePeriodDays} onChange={num('gracePeriodDays')} />
                            <span style={hint}>Full days after the due day to pay in full before the late fee. 1 = due Monday, pay by the end of Tuesday, late fee on Wednesday.</span></label>
                        <label style={field}><span className="form-label">Failed-payment messages</span>
                            <input className="form-input" type="number" min={1} max={10} value={form.collectionRetries} onChange={num('collectionRetries')} />
                            <span style={hint}>Days in a row we tell the customer a payment could not be taken. Everything owed is tried every day (wallet, bank, card) until it is paid.</span></label>
                        <label style={field}><span className="form-label">Missed payments before default</span>
                            <input className="form-input" type="number" min={1} max={20} value={form.missedPaymentsBeforeDefault} onChange={num('missedPaymentsBeforeDefault')} />
                            <span style={hint}>Overdue payments that put a plan in default: guarantors are told and a recovery case opens.</span></label>
                        <label style={field}><span className="form-label">Smallest loan (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.minLoanAmount} onChange={num('minLoanAmount')} /></label>
                        <label style={field}><span className="form-label">Largest loan (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.maxLoanAmount} onChange={num('maxLoanAmount')} /></label>
                        <label style={field}><span className="form-label">Minimum monthly income (₦)</span>
                            <input className="form-input" type="number" min={0} value={form.minMonthlyIncome} onChange={num('minMonthlyIncome')} /></label>
                    </div>
                </div>
            </fieldset>

            <div className="card" style={{ padding: '1.25rem 1.5rem', background: 'var(--gray-50)' }}>
                <div className="flex items-center gap-3 flex-wrap" style={{ marginBottom: '0.75rem' }}>
                    <strong>Example:</strong>
                    <span style={{ fontSize: 'var(--text-sm)' }}>a bike priced</span>
                    <input className="form-input" type="number" min={0} style={{ width: 140 }} value={examplePrice} onChange={e => setExamplePrice(Number(e.target.value) || 0)} />
                    <span style={{ fontSize: 'var(--text-sm)' }}>over {example.tenure} months</span>
                </div>
                <div style={{ fontSize: 'var(--text-sm)', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.5rem' }}>
                    <div>{freq.label} payment: <strong>{formatNaira(example.installmentAmount)}</strong></div>
                    <div>Number of payments: <strong>{example.numberOfInstallments}</strong></div>
                    <div>Total repayable: <strong>{formatNaira(example.totalRepayable)}</strong></div>
                    <div>Interest: <strong>{formatNaira(example.totalInterest)}</strong></div>
                    <div>Savings in each payment: <strong>{formatNaira(example.savingsPerPayment)}</strong></div>
                    {weekdayApplies && form.repaymentDayOfWeek !== null && <div>Due every <strong>{WEEKDAYS[form.repaymentDayOfWeek]}</strong></div>}
                </div>
            </div>

            {message && <div role="status" className={`alert ${message.ok ? 'alert-success' : 'alert-danger'}`} style={{ fontSize: 'var(--text-sm)' }}>{message.text}</div>}

            {canEdit && (
                <div className="flex gap-2 justify-end">
                    <button className="btn btn-ghost" disabled={!dirty || busy} onClick={() => { setForm(saved); setMessage(null); }}>
                        <RotateCcw size={16} /> Undo changes
                    </button>
                    <button className="btn btn-primary" disabled={!dirty || busy} onClick={() => {
                        if (confirm(`Save these terms? Riders can choose to pay ${offered.map((d) => frequencyOf(d).label.toLowerCase()).join(', ')}. Example: ${freq.label.toLowerCase()}, ${formatNaira(example.installmentAmount)} on a ${formatNaira(examplePrice)} bike over ${example.tenure} months.`)) save();
                    }}>
                        <Save size={16} /> {busy ? 'Saving…' : 'Save loan settings'}
                    </button>
                </div>
            )}
        </div>
    );
}
