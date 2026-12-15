'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { useCatalogueBike, rememberSelectedBike } from '@/lib/catalogue';
import { formatNaira, calculateDownPayment } from '@/lib/utils';
import { APP_NAME } from '@/lib/constants';
import { quotePlan, perPaymentLabel, frequencyOf, allowedFrequencies, defaultFrequency, restDayNote } from '@/lib/loan-terms';
import { useLoanTerms } from '@/lib/use-loan-terms';
import { DEFAULT_SAVINGS_PLANS, quoteSavingsPlan, type SavingsSelection } from '@/lib/savings-plans';
import SavingsPlanSheet from '@/components/bnpl/SavingsPlanSheet';
import { addToCart, useCart } from '@/lib/cart';
import SiteHeader from '@/components/layout/SiteHeader';
import { Zap, Battery, Activity, Gauge, Clock, Scale, ShieldCheck, Truck, PiggyBank, ShoppingCart } from 'lucide-react';

export default function BikeDetailPage() {
    const params = useParams();
    const router = useRouter();
    const { data: bike, loading: bikeLoading } = useCatalogueBike(typeof params.id === 'string' ? params.id : null);
    const [selectedColor, setSelectedColor] = useState(0);
    const [photoAt, setPhotoAt] = useState(0);
    const { terms } = useLoanTerms();
    const [chosenTenure, setSelectedTenure] = useState<number | null>(null);
    const selectedTenure = chosenTenure && terms.tenureOptions.includes(chosenTenure) ? chosenTenure : terms.defaultTenure;
    const [chosenFrequency, setChosenFrequency] = useState<number | null>(null);
    const frequencies = allowedFrequencies(terms);
    const repaymentIntervalDays = chosenFrequency && frequencies.includes(chosenFrequency) ? chosenFrequency : defaultFrequency(terms);
    const [paymentChoice, setPaymentChoice] = useState<'buy' | 'bnpl'>('bnpl');
    const [checkingKyc, setCheckingKyc] = useState(false);
    const [savingsPlan, setSavingsPlan] = useState<SavingsSelection>({ type: 'none' });
    const [savingsSheetOpen, setSavingsSheetOpen] = useState(false);
    const { items: cartItems, count: cartCount } = useCart();
    const [justAdded, setJustAdded] = useState(false);

    // The application itself (identity checks, guarantors) is done in the app: show the
    // chosen bike and plan with the steps to finish there.
    const startBnpl = (installment: number) => {
        if (!bike || checkingKyc) return;
        setCheckingKyc(true);
        rememberSelectedBike(bike.id);
        const qs = new URLSearchParams({ bike: bike.id, tenure: String(selectedTenure), every: String(repaymentIntervalDays), amount: String(Math.round(installment)) });
        router.push(`/bnpl/continue?${qs}`);
    };

    if (bikeLoading) {
        return <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--gray-500)' }}>Loading bike…</div>;
    }

    if (!bike) {
        return (
            <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: '1rem' }}>
                <span style={{ fontSize: '4rem' }}>🔍</span>
                <h2>Bike not found</h2>
                <Link href="/bikes" className="btn btn-primary">Browse Bikes</Link>
            </div>
        );
    }

    const downPayment = 0;
    const loanAmount = bike.price;
    const isOutOfStock = bike.availability === 'out_of_stock' || (bike.availability === 'in_stock' && bike.stockQuantity <= 0);
    const savingsSettings = terms.savingsPlans ?? DEFAULT_SAVINGS_PLANS;
    const savingsQuote = quoteSavingsPlan(savingsPlan, selectedTenure, savingsSettings);
    const { installmentAmount, numberOfInstallments, totalInterest, totalRepayable, healthInsuranceFee, processingFee, totalSavings } = quotePlan(
        loanAmount,
        selectedTenure,
        { ...terms, repaymentIntervalDays, savingsPerDay: savingsQuote.equivalentDailyRate }
    );

    return (
        <div style={{ minHeight: '100vh', background: 'var(--white)' }}>
            <SiteHeader extra={
                <Link href="/cart" className="btn btn-outline btn-sm" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <ShoppingCart size={16} /> Cart{cartCount > 0 ? ` (${cartCount})` : ''}
                </Link>
            } />

            <div className="container" style={{ padding: '2rem 1rem', maxWidth: '1100px' }}>
                <div className="grid grid-2" style={{ gap: '3rem' }}>
                    {/* Left: Image */}
                    <div>
                        <div style={{
                            height: '400px', borderRadius: 'var(--radius-2xl)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            background: 'var(--gray-100)',
                            position: 'relative', overflow: 'hidden',
                        }}>
                            <img src={bike.images?.[photoAt] || bike.images?.[0] || '/bikes/placeholder.jpg'} alt={bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '1rem' }} />
                            {bike.bnplEligible && (
                                <div style={{ position: 'absolute', top: '16px', right: '16px', background: 'var(--accent)', color: 'var(--primary-dark)', padding: '0.375rem 1rem', borderRadius: 'var(--radius-full)', fontWeight: 700, fontSize: 'var(--text-sm)' }}>BNPL Available</div>
                            )}
                        </div>
                        {(bike.images?.length ?? 0) > 1 && (
                            <div style={{ display: 'flex', gap: '0.5rem', marginTop: '0.75rem', overflowX: 'auto' }}>
                                {bike.images!.map((src: string, i: number) => (
                                    <button key={`${i}-${src}`} type="button" onClick={() => setPhotoAt(i)} aria-label={`Photo ${i + 1}`}
                                        style={{ width: 72, height: 72, flexShrink: 0, borderRadius: 'var(--radius-lg)', background: 'var(--gray-100)', padding: 4, cursor: 'pointer', border: i === photoAt ? '2px solid var(--primary)' : '2px solid transparent' }}>
                                        <img src={src} alt="" style={{ width: '100%', height: '100%', objectFit: 'contain' }} />
                                    </button>
                                ))}
                            </div>
                        )}
                        {/* Colors */}
                        <div style={{ marginTop: '1rem' }}>
                            <p style={{ fontSize: 'var(--text-sm)', fontWeight: 500, marginBottom: '0.5rem' }}>Available Colors:</p>
                            <div className="flex gap-2">
                                {bike.color.map((c, i) => (
                                    <button key={c} onClick={() => setSelectedColor(i)}
                                        style={{
                                            padding: '0.375rem 0.75rem', borderRadius: 'var(--radius-full)',
                                            border: selectedColor === i ? '2px solid var(--primary)' : '2px solid var(--gray-300)',
                                            background: selectedColor === i ? 'rgba(45,10,78,0.05)' : 'transparent',
                                            fontSize: 'var(--text-xs)', fontWeight: 600, cursor: 'pointer',
                                        }}>
                                        {c}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Right: Details */}
                    <div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--primary)', fontWeight: 600, textTransform: 'uppercase', marginBottom: '0.5rem' }}>{bike.category} • {bike.brand}</div>
                        <div className="flex items-center justify-between flex-wrap gap-2" style={{ marginBottom: '0.5rem' }}>
                            <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800 }}>{bike.name}</h1>
                            {isOutOfStock ? (
                                <span className="badge badge-danger" style={{ fontSize: 'var(--text-sm)', padding: '0.35rem 0.85rem' }}>
                                    Sold Out · Out of Stock
                                </span>
                            ) : bike.availability === 'pre_order' ? (
                                <span className="badge badge-warning" style={{ fontSize: 'var(--text-sm)', padding: '0.35rem 0.85rem' }}>
                                    Pre-Order {bike.stockQuantity > 0 ? `· ${bike.stockQuantity} left` : ''}
                                </span>
                            ) : (
                                <span className={`badge ${bike.stockQuantity <= 5 ? 'badge-warning' : 'badge-success'}`} style={{ fontSize: 'var(--text-sm)', padding: '0.35rem 0.85rem' }}>
                                    {bike.stockQuantity} in stock
                                </span>
                            )}
                        </div>
                        <div className="flex items-center gap-3" style={{ marginBottom: '1rem' }}>
                            <span className="flex items-center gap-1" style={{ fontWeight: 600 }}>⭐ {bike.rating}</span>
                            <span style={{ color: 'var(--gray-400)' }}>•</span>
                            <span style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>{bike.reviewCount} reviews</span>
                        </div>
                        <p style={{ color: 'var(--gray-600)', lineHeight: 1.7, marginBottom: '1.5rem' }}>{bike.description}</p>

                        {/* Specs */}
                        <div className="grid grid-3" style={{ gap: '0.75rem', marginBottom: '1.5rem' }}>
                            {[
                                { icon: <Zap size={18} />, label: 'Motor', value: `${bike.motorPower}W` },
                                { icon: <Battery size={18} />, label: 'Battery', value: `${bike.batteryCapacity}Wh` },
                                { icon: <Activity size={18} />, label: 'Range', value: `${bike.range}km` },
                                { icon: <Gauge size={18} />, label: 'Speed', value: `${bike.topSpeed}km/h` },
                                { icon: <Clock size={18} />, label: 'Charge', value: `${bike.chargingTime}h` },
                                { icon: <Scale size={18} />, label: 'Weight', value: `${bike.weight}kg` },
                            ].map(s => (
                                <div key={s.label} style={{ padding: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                    <div style={{ color: 'var(--primary)', marginBottom: '0.25rem' }}>{s.icon}</div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.125rem' }}>{s.label}</div>
                                    <div style={{ fontWeight: 700, fontSize: 'var(--text-sm)' }}>{s.value}</div>
                                </div>
                            ))}
                        </div>

                        {/* Features */}
                        <div style={{ marginBottom: '1.5rem' }}>
                            <h3 style={{ fontWeight: 700, marginBottom: '0.5rem', fontSize: 'var(--text-base)' }}>Features</h3>
                            <div className="flex flex-wrap gap-2">
                                {bike.features.map(f => (
                                    <span key={f} style={{ background: 'var(--mint)', color: 'var(--accent-dark)', padding: '0.25rem 0.75rem', borderRadius: 'var(--radius-full)', fontSize: 'var(--text-xs)', fontWeight: 500 }}>{f}</span>
                                ))}
                            </div>
                        </div>

                        {/* Payment Choice */}
                        <div style={{ background: 'var(--gray-50)', borderRadius: 'var(--radius-2xl)', padding: '1.5rem', marginBottom: '1.5rem' }}>
                            <div className="flex gap-2" style={{ marginBottom: '1rem' }}>
                                <button onClick={() => setPaymentChoice('buy')}
                                    style={{ flex: 1, padding: '0.75rem', borderRadius: 'var(--radius-xl)', fontWeight: 700, border: paymentChoice === 'buy' ? '2px solid var(--primary)' : '2px solid var(--gray-300)', background: paymentChoice === 'buy' ? 'var(--white)' : 'transparent', color: paymentChoice === 'buy' ? 'var(--primary)' : 'var(--gray-600)', cursor: 'pointer', transition: 'all 0.2s' }}>
                                    💳 Outright Payment
                                </button>
                                <button onClick={() => setPaymentChoice('bnpl')}
                                    style={{ flex: 1, padding: '0.75rem', borderRadius: 'var(--radius-xl)', fontWeight: 700, border: paymentChoice === 'bnpl' ? '2px solid var(--primary)' : '2px solid var(--gray-300)', background: paymentChoice === 'bnpl' ? 'var(--white)' : 'transparent', color: paymentChoice === 'bnpl' ? 'var(--primary)' : 'var(--gray-600)', cursor: 'pointer', transition: 'all 0.2s' }}>
                                    📅 Buy Now, Pay Later
                                </button>
                            </div>

                            {paymentChoice === 'buy' ? (
                                <div>
                                    <div style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--primary)', marginBottom: '0.5rem' }}>{formatNaira(bike.price)}</div>
                                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                        {isOutOfStock ? 'This bike is currently sold out.' : `One-time outright payment · ${bike.stockQuantity} remaining. No KYC required.`}
                                    </p>
                                    <div className="flex flex-col gap-2" style={{ marginTop: '1rem' }}>
                                        {isOutOfStock ? (
                                            <button type="button" disabled className="btn btn-primary btn-full" style={{ opacity: 0.5, cursor: 'not-allowed' }}>
                                                Out of Stock
                                            </button>
                                        ) : (
                                            <Link href={`/checkout?bike=${bike.id}`} onClick={() => rememberSelectedBike(bike.id)} className="btn btn-primary btn-full">Pay Outright Now →</Link>
                                        )}
                                        <button
                                            type="button"
                                            disabled={isOutOfStock}
                                            onClick={() => {
                                                addToCart(bike, 1);
                                                setJustAdded(true);
                                                setTimeout(() => setJustAdded(false), 1800);
                                            }}
                                            className="btn btn-outline btn-full"
                                            style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', opacity: isOutOfStock ? 0.5 : 1 }}
                                        >
                                            <ShoppingCart size={16} />
                                            {isOutOfStock
                                                ? 'Sold Out'
                                                : justAdded
                                                ? 'Added to Cart!'
                                                : cartItems.some(x => x.bike.id === bike.id)
                                                    ? `Add Another to Cart (${cartItems.find(x => x.bike.id === bike.id)?.quantity} in cart)`
                                                    : 'Add to Cart (Buy Multiple)'}
                                        </button>
                                        {cartCount > 0 && (
                                            <Link href="/cart" className="btn btn-ghost btn-sm" style={{ textAlign: 'center' }}>
                                                View Cart &amp; Checkout All ({cartCount}) →
                                            </Link>
                                        )}
                                    </div>
                                </div>
                            ) : (
                                <div>
                                    <div className="flex items-baseline gap-2" style={{ marginBottom: '0.5rem' }}>
                                        <span style={{ fontSize: 'var(--text-3xl)', fontWeight: 800, color: 'var(--primary)' }}>{formatNaira(installmentAmount)}</span>
                                        <span style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>{perPaymentLabel(repaymentIntervalDays)}</span>
                                    </div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                                        {numberOfInstallments} {frequencyOf(repaymentIntervalDays).noun} payments over {selectedTenure} months{restDayNote(repaymentIntervalDays, terms.dailyRestDay) ? ` (${restDayNote(repaymentIntervalDays, terms.dailyRestDay)})` : ''}
                                    </div>

                                    {/* Tenure selector */}
                                    <div style={{ marginBottom: '1rem' }}>
                                        <p style={{ fontSize: 'var(--text-xs)', fontWeight: 500, marginBottom: '0.375rem', color: 'var(--gray-600)' }}>Select Tenure:</p>
                                        <div className="flex gap-2 flex-wrap">
                                            {terms.tenureOptions.map(t => (
                                                <button key={t} onClick={() => setSelectedTenure(t)}
                                                    style={{
                                                        padding: '0.375rem 0.75rem', borderRadius: 'var(--radius-full)',
                                                        border: selectedTenure === t ? '2px solid var(--primary)' : '2px solid var(--gray-300)',
                                                        background: selectedTenure === t ? 'var(--primary)' : 'transparent',
                                                        color: selectedTenure === t ? 'var(--white)' : 'var(--gray-700)',
                                                        fontWeight: 600, fontSize: 'var(--text-xs)', cursor: 'pointer',
                                                    }}>
                                                    {t} months
                                                </button>
                                            ))}
                                        </div>
                                    </div>
{/* How often to pay (the admin chooses which are offered) */}
                                    {frequencies.length > 1 && (
                                        <div style={{ marginBottom: '1rem' }}>
                                            <p style={{ fontSize: 'var(--text-xs)', fontWeight: 500, marginBottom: '0.375rem', color: 'var(--gray-600)' }}>How often do you want to pay?</p>
                                            <div className="flex gap-2 flex-wrap">
                                                {frequencies.map(d => (
                                                    <button key={d} onClick={() => setChosenFrequency(d)}
                                                        style={{
                                                            padding: '0.375rem 0.75rem', borderRadius: 'var(--radius-full)',
                                                            border: repaymentIntervalDays === d ? '2px solid var(--primary)' : '2px solid var(--gray-300)',
                                                            background: repaymentIntervalDays === d ? 'var(--primary)' : 'transparent',
                                                            color: repaymentIntervalDays === d ? 'var(--white)' : 'var(--gray-700)',
                                                            fontWeight: 600, fontSize: 'var(--text-xs)', cursor: 'pointer',
                                                        }}>
                                                        {frequencyOf(d).label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                    {/* Breakdown */}
                                    <div style={{ fontSize: 'var(--text-sm)', display: 'flex', flexDirection: 'column', gap: '0.375rem' }}>
                                        <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Bike Price</span><span style={{ fontWeight: 600 }}>{formatNaira(bike.price)}</span></div>
                                        <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Down Payment ({bike.bnplMinDownPayment}%)</span><span style={{ fontWeight: 600 }}>{formatNaira(downPayment)}</span></div>
                                        <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Loan Amount</span><span style={{ fontWeight: 600 }}>{formatNaira(loanAmount)}</span></div>
                                        <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Processing Fee</span><span style={{ fontWeight: 600 }}>{formatNaira(processingFee)}</span></div>
                                        {(terms.insuranceCover ?? []).length ? (
                                            <details>
                                                <summary className="flex justify-between" style={{ cursor: 'pointer', listStyle: 'none' }}><span style={{ color: 'var(--gray-500)' }}>Comprehensive Insurance (health &amp; personal accident) <span style={{ color: 'var(--primary)', fontSize: 'var(--text-xs)', fontWeight: 600 }}>What&apos;s covered ▾</span></span><span style={{ fontWeight: 600 }}>{formatNaira(healthInsuranceFee)}</span></summary>
                                                <ul style={{ margin: '0.5rem 0 0.25rem', paddingLeft: '1.25rem', color: 'var(--gray-600)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>
                                                    {terms.insuranceCover!.map((line, i) => <li key={i}>{line}</li>)}
                                                </ul>
                                            </details>
                                        ) : (
                                            <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Comprehensive Insurance (health &amp; personal accident)</span><span style={{ fontWeight: 600 }}>{formatNaira(healthInsuranceFee)}</span></div>
                                        )}
                                        <div className="flex justify-between items-center">
                                            <span style={{ color: 'var(--gray-500)' }}>
                                                Savings (Optional){savingsQuote.type !== 'none' ? ` · ${savingsQuote.intervalLabel} (+${savingsQuote.interestRatePercent}%/mo)` : ''}
                                            </span>
                                            <span style={{ fontWeight: 600 }}>{savingsQuote.type === 'none' ? 'Not added' : formatNaira(totalSavings)}</span>
                                        </div>
                                        <div className="flex justify-between"><span style={{ color: 'var(--gray-500)' }}>Total Interest</span><span style={{ fontWeight: 600 }}>{formatNaira(totalInterest)}</span></div>
                                        <div style={{ borderTop: '1px solid var(--gray-300)', paddingTop: '0.375rem', marginTop: '0.25rem' }} className="flex justify-between">
                                            <span style={{ fontWeight: 700 }}>Total Repayable</span><span style={{ fontWeight: 700, color: 'var(--primary)' }}>{formatNaira(totalRepayable)}</span>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => setSavingsSheetOpen(true)}
                                        className="btn btn-outline btn-full btn-sm"
                                        style={{ marginTop: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem' }}
                                    >
                                        <PiggyBank size={16} />
                                        {savingsPlan.type === 'none' ? 'Choose a Savings Plan (Optional)' : `Savings: ${savingsPlan.type.toUpperCase()} · Change`}
                                    </button>
                                    <button type="button" onClick={() => startBnpl(installmentAmount)} disabled={checkingKyc || isOutOfStock || !bike.bnplEligible} className="btn btn-accent btn-full" style={{ marginTop: '0.75rem', opacity: isOutOfStock ? 0.5 : 1 }}>
                                        {isOutOfStock ? 'Out of Stock' : checkingKyc ? 'Opening…' : 'Apply for Buy Now, Pay Later →'}
                                    </button>
                                </div>
                            )}
                        </div>
                        <SavingsPlanSheet
                            open={savingsSheetOpen}
                            onClose={() => setSavingsSheetOpen(false)}
                            value={savingsPlan}
                            onChange={setSavingsPlan}
                            tenureMonths={selectedTenure}
                            settings={savingsSettings}
                        />

                        <div className="flex items-center gap-2" style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                            <ShieldCheck size={16} color="var(--primary)" /> {bike.warranty} Warranty • <Truck size={16} color="var(--primary)" /> Free Delivery
                        </div>
                    </div>
                </div >
            </div >
        </div >
    );
}
