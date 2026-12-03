'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Receipt as ReceiptIcon } from 'lucide-react';
import { formatNaira, formatDate } from '@/lib/utils';

type Receipt = {
    id: string;
    receiptNumber: string;
    type: 'full_payment' | 'bnpl_sale' | 'ownership_transfer';
    status: 'issued' | 'voided';
    issuedAt: string;
    amountPaid: number;
    totalPrice: number;
    balanceAtIssue: number;
    bikeName: string;
    chassisNumber: string;
};

const TYPE_LABEL: Record<Receipt['type'], string> = {
    full_payment: 'Paid in full',
    bnpl_sale: 'Buy Now, Pay Later',
    ownership_transfer: 'Final payment · ownership transferred',
};

/** The customer's sales receipts. Each opens as a printable receipt. */
export default function MyReceiptsPage() {
    const [receipts, setReceipts] = useState<Receipt[] | null>(null);
    const [error, setError] = useState('');

    useEffect(() => {
        fetch('/api/receipts', { credentials: 'same-origin' })
            .then(async r => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || 'Could not load your receipts');
                setReceipts(d.data);
            })
            .catch(e => setError(e.message));
    }, []);

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)' }}>
            <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '0.75rem 0' }}>
                <div className="container flex items-center gap-4">
                    <Link href="/dashboard" style={{ color: 'var(--gray-600)', fontSize: '1.25rem' }}>←</Link>
                    <div style={{ fontFamily: 'var(--font-display)', fontWeight: 700, fontSize: 'var(--text-lg)' }}>My Receipts</div>
                </div>
            </nav>

            <div className="container-sm" style={{ padding: '1.5rem 1rem' }}>
                {error && <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--danger)' }}>{error}</div>}
                {!receipts && !error && <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--gray-400)' }}>Loading…</div>}
                {receipts && receipts.length === 0 && (
                    <div className="card" style={{ padding: '2rem', textAlign: 'center', color: 'var(--gray-500)' }}>
                        You don&apos;t have any receipts yet. Your receipt appears here when your bike is handed over to you.
                    </div>
                )}
                <div className="flex flex-col gap-3">
                    {receipts?.map(r => (
                        <Link key={r.id} href={`/receipts/${r.id}`} className="card card-elevated"
                            style={{ padding: '1.25rem 1.5rem', display: 'flex', gap: '1rem', alignItems: 'center', opacity: r.status === 'voided' ? 0.6 : 1 }}>
                            <span style={{ color: 'var(--primary)', display: 'flex' }}><ReceiptIcon size={24} /></span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontWeight: 700 }}>{r.bikeName}</div>
                                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                                    {r.receiptNumber} · {TYPE_LABEL[r.type]} · {formatDate(r.issuedAt)}
                                </div>
                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontFamily: 'monospace' }}>Chassis {r.chassisNumber}</div>
                            </div>
                            <div style={{ textAlign: 'right' }}>
                                <div style={{ fontWeight: 700 }}>{formatNaira(r.amountPaid)}</div>
                                {r.status === 'voided' && <span className="badge badge-danger">Void</span>}
                                {r.type === 'bnpl_sale' && r.status === 'issued' && (
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--warning)' }}>DandoEv owns until paid</div>
                                )}
                            </div>
                        </Link>
                    ))}
                </div>
            </div>
        </div>
    );
}
