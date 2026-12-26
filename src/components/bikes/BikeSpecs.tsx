'use client';

import { useEffect, useRef } from 'react';
import Link from 'next/link';
import { Activity, Battery, Check, Clock, Gauge, Scale, X, Zap } from 'lucide-react';
import { batteryLabel } from '@/lib/bike-specs';
import { formatNaira } from '@/lib/utils';
import type { Bike } from '@/lib/types';

const hours = (n: number) => (n === 1 ? '1 hour' : `${n} hours`);

/** The main figures at a glance. Anything staff haven't filled in is left out. */
export function SpecTiles({ bike }: { bike: Bike }) {
    const tiles = [
        { icon: Zap, label: 'Motor', value: bike.motorPower ? `${bike.motorPower} W` : null },
        { icon: Battery, label: 'Battery', value: batteryLabel(bike.specs) },
        { icon: Activity, label: 'Max range', value: bike.range ? `${bike.range} km` : null },
        { icon: Gauge, label: 'Top speed', value: bike.topSpeed ? `${bike.topSpeed} km/h` : null },
        { icon: Clock, label: 'Full charge', value: bike.chargingTime ? hours(bike.chargingTime) : null },
        { icon: Scale, label: 'Weight', value: bike.weight ? `${bike.weight} kg` : null },
    ].filter((t) => t.value);
    if (!tiles.length) return null;
    return (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '0.5rem' }}>
            {tiles.map(({ icon: Icon, label, value }) => (
                <div key={label} style={{ padding: '0.75rem', background: 'var(--white)', border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-xl)' }}>
                    <Icon size={20} color="var(--primary)" aria-hidden />
                    <div style={{ fontWeight: 700, color: 'var(--gray-900)', marginTop: '0.25rem' }}>{value}</div>
                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-700)' }}>{label}</div>
                </div>
            ))}
        </div>
    );
}

/** The full specification in groups, for the bike page. */
export function SpecTable({ bike }: { bike: Bike }) {
    const s = bike.specs;
    const groups: [string, [string, string | null | undefined | false | 0][]][] = [
        ['Battery and charging', [
            ['Battery', batteryLabel(s)], ['Energy stored', s.batteryWh && `${s.batteryWh} Wh`],
            ['Range on a full battery', bike.range && `Up to ${bike.range} km`], ['Range with pedalling', s.pedalRangeKm && `Up to ${s.pedalRangeKm} km`],
            ['Time to full charge', bike.chargingTime && hours(bike.chargingTime)],
        ]],
        ['Motor and speed', [['Motor power', bike.motorPower && `${bike.motorPower} W`], ['Top speed', bike.topSpeed && `${bike.topSpeed} km/h`]]],
        ['Frame, tyres and brakes', [['Tyres', s.tyres], ['Brakes', s.brakes], ['Weight', bike.weight && `${bike.weight} kg`], ['Maximum load', s.maxLoadKg && `${s.maxLoadKg} kg`]]],
        ['Dashboard and cover', [['Dashboard', s.dashboard], ['Warranty', bike.warranty], ['Model', bike.model]]],
    ];
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
            {groups.map(([title, all]) => {
                const rows = all.filter(([, v]) => v);
                return rows.length === 0 ? null : (
                    <section key={title}>
                        <h3 style={{ fontWeight: 700, fontSize: 'var(--text-base)', marginBottom: '0.5rem' }}>{title}</h3>
                        <dl style={{ margin: 0, border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-2xl)', padding: '0 1rem' }}>
                            {rows.map(([label, value], i) => (
                                <div key={label} style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', padding: '0.7rem 0', borderTop: i ? '1px solid var(--gray-200)' : 'none', fontSize: 'var(--text-sm)' }}>
                                    <dt style={{ color: 'var(--gray-700)' }}>{label}</dt>
                                    <dd style={{ margin: 0, fontWeight: 600, textAlign: 'right' }}>{value}</dd>
                                </div>
                            ))}
                        </dl>
                    </section>
                );
            })}
            {s.extras.length > 0 && <section><h3 style={{ fontWeight: 700, fontSize: 'var(--text-base)', marginBottom: '0.5rem' }}>Also on this bike</h3><Ticks items={s.extras} /></section>}
        </div>
    );
}

function Ticks({ items }: { items: string[] }) {
    return (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '0.5rem 1rem', fontSize: 'var(--text-sm)' }}>
            {items.map((f, i) => (
                <li key={`${i}-${f}`} style={{ display: 'flex', gap: '0.5rem' }}><Check size={18} color="#1E8E5E" aria-hidden style={{ flexShrink: 0 }} />{f}</li>
            ))}
        </ul>
    );
}

/** Quick view: everything about a bike without leaving the list. A bottom sheet on a phone, a dialog on a computer (.quick-view in globals.css). */
export function BikeQuickView({ bike, perPayment, onClose }: { bike: Bike; perPayment: string | null; onClose: () => void }) {
    const ref = useRef<HTMLDialogElement>(null);
    // showModal keeps the keyboard inside, closes on Escape and gives focus back afterwards.
    useEffect(() => {
        const d = ref.current;
        d?.showModal();
        document.body.style.overflow = 'hidden';
        return () => { document.body.style.overflow = ''; d?.close(); };
    }, []);
    const s = bike.specs;
    const has = [s.tyres, s.brakes, s.dashboard, ...s.extras, s.maxLoadKg ? `Carries up to ${s.maxLoadKg} kg` : null, bike.warranty ? `Warranty: ${bike.warranty}` : null].filter((x): x is string => !!x);
    const soldOut = bike.availability === 'out_of_stock' || (bike.availability === 'in_stock' && bike.stockQuantity <= 0);
    return (
        <dialog ref={ref} className="quick-view" aria-labelledby="quick-view-name" onCancel={(e) => { e.preventDefault(); onClose(); }} onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
            <div className="quick-view-body">
                <div className="quick-view-photo">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={bike.images?.[0] || '/bikes/placeholder.jpg'} alt={bike.name} />
                </div>
                <div className="quick-view-info">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.75rem' }}>
                        <div>
                            <h2 id="quick-view-name" style={{ fontSize: 'var(--text-2xl)', fontWeight: 800 }}>{bike.name}</h2>
                            <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', margin: '0.25rem 0 0.5rem' }}>{[bike.category, bike.reviewCount > 0 && `${bike.rating} from ${bike.reviewCount} reviews`].filter(Boolean).join(' · ')}</p>
                            <span className={`badge ${soldOut ? 'badge-danger' : bike.availability === 'pre_order' || bike.stockQuantity <= 5 ? 'badge-warning' : 'badge-success'}`}>
                                {soldOut ? 'Sold out' : bike.availability === 'pre_order' ? 'Pre-order' : bike.stockQuantity <= 5 ? `Only ${bike.stockQuantity} left` : `${bike.stockQuantity} in stock`}
                            </span>
                        </div>
                        <button type="button" onClick={onClose} aria-label="Close" style={{ width: 44, height: 44, flexShrink: 0, border: 'none', borderRadius: '50%', background: 'var(--gray-200)', color: 'var(--gray-900)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={20} /></button>
                    </div>
                    {bike.description && <p style={{ color: 'var(--gray-700)', fontSize: 'var(--text-sm)', lineHeight: 1.6 }}>{bike.description}</p>}
                    <SpecTiles bike={bike} />
                    <Ticks items={has} />
                    <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', borderTop: '1px solid var(--gray-200)', paddingTop: '1rem' }}>
                        <div>
                            <div style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>{formatNaira(bike.price)}</div>
                            {perPayment && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)' }}>or {perPayment}</div>}
                        </div>
                        <Link href={`/bikes/${bike.id}`} className="btn btn-primary">Choose how to pay</Link>
                    </div>
                </div>
            </div>
        </dialog>
    );
}
