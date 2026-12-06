'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, MessageCircle, Share2, UserCheck } from 'lucide-react';

type G = {
    id: string; fullName: string; kindLabel: string; relationship: string | null;
    status: 'invited' | 'registered' | 'accepted' | 'declined'; inviteLink: string | null; shareMessage: string | null;
};

const STATUS: Record<G['status'], { label: string; badge: string }> = {
    invited: { label: 'Waiting for them', badge: 'warning' },
    registered: { label: 'Started', badge: 'info' },
    accepted: { label: 'Done', badge: 'success' },
    declined: { label: 'Declined', badge: 'danger' },
};

const token = () => (typeof document === 'undefined' ? '' : document.cookie.split('token=')[1]?.split(';')[0] ?? '');

/**
 * The customer's guarantors, each with a link the customer sends themselves (WhatsApp, share, copy).
 * The guarantor opens it, fills in their name, photo, NIN and documents, and submits.
 */
export default function GuarantorShareLinks({ loanId }: { loanId: string }) {
    const [items, setItems] = useState<G[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const t = token();
            const res = await fetch(`/api/loans/${encodeURIComponent(loanId)}/guarantors`, {
                credentials: 'same-origin',
                headers: t ? { Authorization: `Bearer ${t}` } : undefined,
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(d.error || 'Could not load your guarantor links.');
            setItems(d.data.guarantors);
            setError(null);
        } catch (e) {
            setError((e as Error).message);
        }
    }, [loanId]);

    useEffect(() => { load(); }, [load]);

    const share = async (g: G) => {
        if (!g.inviteLink || !g.shareMessage) return;
        if (navigator.share) {
            try { await navigator.share({ title: 'DandoEV guarantor form', text: g.shareMessage }); return; } catch { /* closed: fall back to copy */ }
        }
        await copy(g);
    };
    const copy = async (g: G) => {
        if (!g.shareMessage) return;
        await navigator.clipboard.writeText(g.shareMessage).catch(() => undefined);
        setCopied(g.id);
        setTimeout(() => setCopied(c => (c === g.id ? null : c)), 2500);
    };
    const whatsapp = (g: G) => g.shareMessage ? `https://wa.me/?text=${encodeURIComponent(g.shareMessage)}` : '#';

    if (error) {
        return (
            <div className="alert alert-danger" style={{ textAlign: 'left' }}>
                {error} <button className="btn btn-ghost btn-sm" onClick={load}>Try again</button>
            </div>
        );
    }
    if (!items) return <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Loading your guarantor links…</div>;
    if (!items.length) return null;

    return (
        <div className="card card-elevated" style={{ padding: 'var(--space-6)', borderRadius: 'var(--radius-2xl)', textAlign: 'left' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '0.5rem' }}>
                <UserCheck size={20} color="var(--primary)" />
                <h3 style={{ fontWeight: 700 }}>Send your guarantors their form</h3>
            </div>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)', lineHeight: 1.6, marginBottom: '1rem' }}>
                We&apos;ve texted each guarantor a link. You can also send it yourself. They open the link, add their photo, name, NIN and documents, and submit. No account needed.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                {items.map(g => (
                    <div key={g.id} style={{ border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.875rem' }}>
                        <div className="flex items-center justify-between" style={{ gap: '0.5rem' }}>
                            <div>
                                <div style={{ fontWeight: 600 }}>{g.fullName}</div>
                                <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{g.kindLabel}{g.relationship ? ` · ${g.relationship}` : ''}</div>
                            </div>
                            <span className={`badge badge-${STATUS[g.status]?.badge ?? 'default'}`}>{STATUS[g.status]?.label ?? g.status}</span>
                        </div>
                        {g.inviteLink && (
                            <div className="flex" style={{ gap: '0.5rem', marginTop: '0.75rem', flexWrap: 'wrap' }}>
                                <a href={whatsapp(g)} target="_blank" rel="noreferrer" className="btn btn-primary btn-sm"><MessageCircle size={16} /> WhatsApp</a>
                                <button className="btn btn-outline btn-sm" onClick={() => share(g)}><Share2 size={16} /> Share</button>
                                <button className="btn btn-ghost btn-sm" onClick={() => copy(g)}><Copy size={16} /> {copied === g.id ? 'Copied' : 'Copy link'}</button>
                            </div>
                        )}
                        {g.status === 'declined' && (
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', marginTop: '0.5rem' }}>They declined. Contact us to add another guarantor.</div>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
