'use client';

import { useState, useMemo } from 'react';
import Link from 'next/link';
import SiteHeader from '@/components/layout/SiteHeader';
import { useCatalogue } from '@/lib/catalogue';
import { formatNaira, capitalize } from '@/lib/utils';
import { APP_NAME, BIKE_CATEGORIES } from '@/lib/constants';
import { quotePlan, perPaymentLabel } from '@/lib/loan-terms';
import { useLoanTerms } from '@/lib/use-loan-terms';
import { Info, Zap, Battery, Gauge, Star, ShoppingCart } from 'lucide-react';
import { useCart } from '@/lib/cart';
import { BikeQuickView } from '@/components/bikes/BikeSpecs';
import type { BikeFilters } from '@/lib/types';

export default function BikeCatalogPage() {
    const { terms } = useLoanTerms();
    const { count: cartCount } = useCart();
    const [filters, setFilters] = useState<BikeFilters>({});
    const [showFilters, setShowFilters] = useState(false);
    const catalogue = useCatalogue();
    const [quickId, setQuickId] = useState<string | null>(null);
    const quick = catalogue.data.find(b => b.id === quickId);
    const perPayment = (price: number) => `${formatNaira(quotePlan(price, terms.defaultTenure, terms).installmentAmount)} ${perPaymentLabel(terms.repaymentIntervalDays)} for ${terms.defaultTenure} months`;

    const filteredBikes = useMemo(() => {
        let bikes = [...catalogue.data];
        if (filters.search) {
            const s = filters.search.toLowerCase();
            bikes = bikes.filter(b => b.name.toLowerCase().includes(s) || b.brand.toLowerCase().includes(s) || b.category.toLowerCase().includes(s));
        }
        if (filters.category) bikes = bikes.filter(b => b.category === filters.category);
        if (filters.priceMin) bikes = bikes.filter(b => b.price >= filters.priceMin!);
        if (filters.priceMax) bikes = bikes.filter(b => b.price <= filters.priceMax!);
        if (filters.rangeMin) bikes = bikes.filter(b => b.range >= filters.rangeMin!);
        if (filters.motorPowerMin) bikes = bikes.filter(b => b.motorPower >= filters.motorPowerMin!);
        if (filters.availability) bikes = bikes.filter(b => b.availability === filters.availability);
        if (filters.sortBy === 'price_asc') bikes.sort((a, b) => a.price - b.price);
        else if (filters.sortBy === 'price_desc') bikes.sort((a, b) => b.price - a.price);
        else if (filters.sortBy === 'rating') bikes.sort((a, b) => b.rating - a.rating);
        return bikes;
    }, [filters, catalogue.data]);

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <SiteHeader extra={
                <Link href="/cart" className="btn btn-outline btn-sm" style={{ display: 'flex', alignItems: 'center', gap: '0.4rem' }}>
                    <ShoppingCart size={16} /> Cart{cartCount > 0 ? ` (${cartCount})` : ''}
                </Link>
            } />

            <div className="container" style={{ padding: '2rem 1rem' }}>
                {/* Header */}
                <div className="flex items-end justify-between flex-wrap gap-4" style={{ marginBottom: '2rem' }}>
                    <div>
                        <h1 style={{ fontSize: 'var(--text-3xl)', fontWeight: 800 }}>Electric Bikes</h1>
                        <p style={{ color: 'var(--gray-600)', marginTop: '0.25rem' }}>{catalogue.loading ? 'Loading bikes…' : catalogue.error ? 'Bikes could not be loaded right now' : `${filteredBikes.length} bikes available`}</p>
                    </div>
                    <button className="btn btn-outline btn-sm" onClick={() => setShowFilters(!showFilters)} style={{ display: 'flex', gap: '0.5rem' }}>
                        🔍 Filters {showFilters ? '▲' : '▼'}
                    </button>
                </div>

                {/* Filters */}
                {showFilters && (
                    <div className="card animate-fade-in-down" style={{ padding: 'var(--space-6)', marginBottom: '2rem', borderRadius: 'var(--radius-2xl)' }}>
                        <div className="grid grid-4" style={{ gap: 'var(--space-4)' }}>
                            <div className="form-group">
                                <label className="form-label">Search</label>
                                <input className="form-input" placeholder="Search bikes..." value={filters.search || ''}
                                    onChange={e => setFilters(f => ({ ...f, search: e.target.value }))} />
                            </div>
                            <div className="form-group">
                                <label className="form-label">Category</label>
                                <select className="form-select" value={filters.category || ''} onChange={e => setFilters(f => ({ ...f, category: e.target.value || undefined }))}>
                                    <option value="">All Categories</option>
                                    {BIKE_CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                                </select>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Min Price</label>
                                <select className="form-select" value={filters.priceMin || ''} onChange={e => setFilters(f => ({ ...f, priceMin: Number(e.target.value) || undefined }))}>
                                    <option value="">Any</option>
                                    <option value="200000">₦200,000+</option>
                                    <option value="500000">₦500,000+</option>
                                    <option value="800000">₦800,000+</option>
                                    <option value="1000000">₦1,000,000+</option>
                                </select>
                            </div>
                            <div className="form-group">
                                <label className="form-label">Sort By</label>
                                <select className="form-select" value={filters.sortBy || ''} onChange={e => setFilters(f => ({ ...f, sortBy: e.target.value as BikeFilters['sortBy'] || undefined }))}>
                                    <option value="">Default</option>
                                    <option value="price_asc">Price: Low to High</option>
                                    <option value="price_desc">Price: High to Low</option>
                                    <option value="rating">Highest Rated</option>
                                </select>
                            </div>
                        </div>
                        <div className="flex justify-end" style={{ marginTop: '1rem' }}>
                            <button className="btn btn-ghost btn-sm" onClick={() => setFilters({})}>Clear Filters</button>
                        </div>
                    </div>
                )}

                {/* Bike Grid */}
                <div className="grid grid-3" style={{ gap: 'var(--space-6)' }}>
                    {filteredBikes.map((bike) => {
                        const loanAmount = bike.price * (1 - bike.bnplMinDownPayment / 100);
                        const emi = quotePlan(loanAmount, terms.defaultTenure, terms).installmentAmount;
                        return (
                            <div key={bike.id} className="card animate-fade-in-up" style={{ borderRadius: 'var(--radius-2xl)', display: 'flex', flexDirection: 'column' }}>
                            <Link href={`/bikes/${bike.id}`} style={{ flex: 1 }}>
                                <div style={{
                                    height: '200px', display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    background: 'var(--gray-100)',
                                    position: 'relative', overflow: 'hidden',
                                }}>
                                    <img src={bike.images && bike.images[0] ? bike.images[0] : '/bikes/placeholder.jpg'} alt={bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '1rem' }} />
                                    <div style={{ position: 'absolute', top: '12px', left: '12px' }}>
                                        {bike.availability === 'out_of_stock' || bike.stockQuantity <= 0 ? (
                                            <span className="badge badge-danger">Sold Out</span>
                                        ) : bike.availability === 'pre_order' ? (
                                            <span className="badge badge-warning">Pre-Order</span>
                                        ) : (
                                            <span className={`badge ${bike.stockQuantity <= 5 ? 'badge-warning' : 'badge-success'}`}>
                                                {bike.stockQuantity <= 5 ? `Only ${bike.stockQuantity} left` : `${bike.stockQuantity} in stock`}
                                            </span>
                                        )}
                                    </div>
                                    {bike.bnplEligible && (
                                        <div style={{
                                            position: 'absolute', top: '12px', right: '12px',
                                            background: 'var(--accent)', color: 'var(--primary-dark)',
                                            padding: '0.2rem 0.6rem', borderRadius: 'var(--radius-full)',
                                            fontSize: '0.65rem', fontWeight: 700,
                                        }}>BNPL</div>
                                    )}
                                </div>
                                <div style={{ padding: 'var(--space-5)' }}>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--primary)', fontWeight: 600, textTransform: 'uppercase', marginBottom: '0.25rem' }}>{bike.category}</div>
                                    <h3 style={{ fontSize: 'var(--text-lg)', fontWeight: 700, marginBottom: '0.5rem' }}>{bike.name}</h3>
                                    <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', lineHeight: 1.5, marginBottom: '0.75rem', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                                        {bike.description}
                                    </p>
                                    <div className="flex items-center gap-4 flex-wrap" style={{ marginBottom: '0.75rem' }}>
                                        <span className="flex items-center gap-1" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}><Zap size={14} /> {bike.motorPower}W</span>
                                        <span className="flex items-center gap-1" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}><Battery size={14} /> {bike.range}km</span>
                                        <span className="flex items-center gap-1" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}><Gauge size={14} /> {bike.topSpeed}km/h</span>
                                        <span className="flex items-center gap-1" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}><Star size={14} style={{ fill: 'var(--warning)', color: 'var(--warning)' }} /> {bike.rating}</span>
                                    </div>
                                    <div style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '0.75rem' }}>
                                        <div style={{ fontSize: 'var(--text-xl)', fontWeight: 800, color: 'var(--primary)' }}>{formatNaira(bike.price)}</div>
                                        {bike.bnplEligible && (
                                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.125rem' }}>
                                                or <strong style={{ color: 'var(--accent-dark)' }}>{formatNaira(emi)} {perPaymentLabel(terms.repaymentIntervalDays)}</strong> for {terms.defaultTenure} months
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </Link>
                            <div style={{ padding: '0 var(--space-5) var(--space-5)' }}>
                                <button type="button" className="btn btn-outline btn-sm btn-full" onClick={() => setQuickId(bike.id)} aria-label={`Quick view of ${bike.name}`} style={{ minHeight: 44, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}><Info size={16} /> Quick view</button>
                            </div>
                            </div>
                        );
                    })}
                </div>

                {quick && <BikeQuickView key={quick.id} bike={quick} perPayment={quick.bnplEligible ? perPayment(quick.price) : null} onClose={() => setQuickId(null)} />}

                {!catalogue.loading && filteredBikes.length === 0 && (
                    <div className="text-center" style={{ padding: '4rem 0' }}>
                        <div style={{ fontSize: '3rem', marginBottom: '1rem' }}>🔍</div>
                        <h3 style={{ fontWeight: 700, marginBottom: '0.5rem' }}>No bikes found</h3>
                        <p style={{ color: 'var(--gray-500)' }}>Try adjusting your filters</p>
                        <button className="btn btn-primary btn-sm" style={{ marginTop: '1rem' }} onClick={() => setFilters({})}>Clear Filters</button>
                    </div>
                )}
            </div>
        </div>
    );
}
