'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';

/**
 * Printable receipt. Rendered in a sandboxed frame from the server's HTML so the
 * page shows exactly what was emailed. "Print / save as PDF" uses the browser's print dialog.
 */
export default function ReceiptPage() {
    const { id } = useParams<{ id: string }>();
    const [data, setData] = useState<{ receiptNumber: string; html: string; status: string } | null>(null);
    const [error, setError] = useState('');
    const frameRef = useRef<HTMLIFrameElement>(null);

    useEffect(() => {
        fetch(`/api/receipts/${id}`, { credentials: 'same-origin' })
            .then(async r => {
                const d = await r.json().catch(() => ({}));
                if (!r.ok) throw new Error(d.error || 'Receipt not found');
                setData(d.data);
            })
            .catch(e => setError(e.message));
    }, [id]);

    return (
        <div style={{ minHeight: '100vh', background: 'var(--gray-50)', padding: '1rem' }}>
            <div style={{ maxWidth: 700, margin: '0 auto' }}>
                <div className="flex justify-between items-center" style={{ marginBottom: '1rem', gap: '1rem', flexWrap: 'wrap' }}>
                    <Link href="/receipts" style={{ color: 'var(--gray-600)' }}>← My receipts</Link>
                    {data && (
                        <button className="btn btn-primary btn-sm" onClick={() => frameRef.current?.contentWindow?.print()}>
                            Print / save as PDF
                        </button>
                    )}
                </div>
                {error && <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--danger)' }}>{error}</div>}
                {!data && !error && <div className="card" style={{ padding: '1.5rem', textAlign: 'center', color: 'var(--gray-400)' }}>Loading receipt…</div>}
                {data && (
                    <iframe
                        ref={frameRef}
                        title={`Receipt ${data.receiptNumber}`}
                        srcDoc={data.html}
                        sandbox="allow-modals allow-same-origin"
                        style={{ width: '100%', height: '1150px', border: 0, borderRadius: 'var(--radius-xl)', background: 'transparent' }}
                    />
                )}
            </div>
        </div>
    );
}
