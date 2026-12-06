'use client';

import Link from 'next/link';
import { APP_NAME } from '@/lib/constants';
import { formatNaira } from '@/lib/utils';
import { removeFromCart, updateCartQty, clearCart, useCart } from '@/lib/cart';
import { Minus, Plus, ShoppingCart, Trash2, Bike } from 'lucide-react';

export default function CartPage() {
    const { items, count, subtotal } = useCart();

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <Link href="/bikes" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                        <Link href="/" className="flex items-center gap-2">
                            <img src="/logo.png" alt={APP_NAME} style={{ height: '36px', width: 'auto' }} />
                        </Link>
                    </div>
                    <Link href="/bikes" className="btn btn-outline btn-sm">Browse Bikes</Link>
                </div>
            </nav>

            <div className="container" style={{ maxWidth: '900px', padding: '2rem 1rem' }}>
                <div className="flex items-center justify-between" style={{ marginBottom: '1.5rem' }}>
                    <div>
                        <h1 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>Your Outright Cart ({count})</h1>
                        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                            Buy one or more bikes outright and pay everything at once. No KYC required.
                        </p>
                    </div>
                    {items.length > 0 && (
                        <button type="button" className="btn btn-ghost btn-sm" onClick={clearCart}>
                            Clear cart
                        </button>
                    )}
                </div>

                {items.length === 0 ? (
                    <div className="card card-elevated" style={{ padding: '3rem 1.5rem', borderRadius: 'var(--radius-2xl)', textAlign: 'center' }}>
                        <ShoppingCart size={44} color="var(--gray-400)" style={{ margin: '0 auto 1rem' }} />
                        <h2 style={{ fontWeight: 700, marginBottom: '0.5rem' }}>Your cart is empty</h2>
                        <p style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)', marginBottom: '1.5rem' }}>
                            Add bikes for outright payment from the catalogue to check out together.
                        </p>
                        <Link href="/bikes" className="btn btn-primary">Browse Bikes</Link>
                    </div>
                ) : (
                    <div className="grid grid-2" style={{ gap: '2rem', alignItems: 'start' }}>
                        <div className="flex flex-col gap-3">
                            {items.map(({ bike, quantity }) => (
                                <div key={bike.id} className="card card-elevated" style={{ padding: '1rem 1.25rem', borderRadius: 'var(--radius-2xl)', display: 'flex', gap: '1rem', alignItems: 'center' }}>
                                    <div style={{ width: '68px', height: '68px', borderRadius: 'var(--radius-xl)', background: 'var(--gray-100)', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', flexShrink: 0 }}>
                                        {bike.images?.[0] ? (
                                            <img src={bike.images[0]} alt={bike.name} style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '0.25rem' }} />
                                        ) : (
                                            <Bike size={28} color="var(--primary)" />
                                        )}
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ fontWeight: 700 }}>{bike.name}</div>
                                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{formatNaira(bike.price)} each</div>
                                        <div style={{ fontWeight: 700, color: 'var(--primary)', marginTop: '0.25rem' }}>{formatNaira(Number(bike.price) * quantity)}</div>
                                    </div>
                                    <div className="flex items-center gap-2">
                                        <button type="button" className="btn btn-outline btn-sm" style={{ padding: '0.35rem 0.5rem' }} onClick={() => updateCartQty(bike.id, quantity - 1)} aria-label="Decrease quantity">
                                            <Minus size={14} />
                                        </button>
                                        <span style={{ fontWeight: 700, minWidth: '20px', textAlign: 'center' }}>{quantity}</span>
                                        <button type="button" className="btn btn-outline btn-sm" style={{ padding: '0.35rem 0.5rem' }} onClick={() => updateCartQty(bike.id, quantity + 1)} aria-label="Increase quantity">
                                            <Plus size={14} />
                                        </button>
                                        <button type="button" className="btn btn-ghost btn-sm" style={{ padding: '0.35rem', color: 'var(--danger)' }} onClick={() => removeFromCart(bike.id)} aria-label={`Remove ${bike.name}`}>
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>

                        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)' }}>
                            <h3 style={{ fontWeight: 700, marginBottom: '1rem' }}>Cart Summary</h3>
                            <div className="flex justify-between" style={{ fontSize: 'var(--text-sm)', marginBottom: '0.5rem' }}>
                                <span style={{ color: 'var(--gray-500)' }}>Items ({count})</span>
                                <span style={{ fontWeight: 600 }}>{formatNaira(subtotal)}</span>
                            </div>
                            <div className="flex justify-between" style={{ fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                                <span style={{ color: 'var(--gray-500)' }}>Delivery</span>
                                <span style={{ color: 'var(--gray-600)' }}>Calculated at checkout</span>
                            </div>
                            <div style={{ borderTop: '1px solid var(--gray-200)', paddingTop: '0.75rem', marginBottom: '1.25rem' }} className="flex justify-between">
                                <span style={{ fontWeight: 700 }}>Subtotal</span>
                                <span style={{ fontWeight: 800, fontSize: 'var(--text-xl)', color: 'var(--primary)' }}>{formatNaira(subtotal)}</span>
                            </div>
                            <Link href="/checkout?mode=cart" className="btn btn-primary btn-full">
                                Checkout All ({count}) Outright →
                            </Link>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
