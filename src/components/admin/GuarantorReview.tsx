'use client';

import { useCallback, useEffect, useState } from 'react';

type G = {
    id: string; fullName: string; phone: string | null; email: string | null; relationship: string | null;
    kind: 'civil_servant' | 'family_member'; occupation: string | null; status: string;
    invitedAt: string | null; respondedAt: string | null; inviteExpired: boolean; inviteLink: string | null; idDocument: string | null;
};
type Data = { guarantorsVerified: boolean; guarantors: G[]; mandate: { status: string; bankName: string | null; accountLast4: string | null } | null };

const badge: Record<string, string> = { accepted: 'success', declined: 'danger', invited: 'warning', registered: 'info' };

/** Guarantor answers, their IDs, and the customer's direct-debit status, on an application card. */
export default function GuarantorReview({ loanId, onChange }: { loanId: string; onChange?: () => void }) {
    const [open, setOpen] = useState(false);
    const [data, setData] = useState<Data | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        const res = await fetch(`/api/admin/loans/${loanId}/guarantors`, { credentials: 'same-origin' });
        if (res.ok) setData((await res.json()).data);
    }, [loanId]);

    useEffect(() => { if (open && !data) load(); }, [open, data, load]);

    const act = async (body: object, okText?: string) => {
        setBusy(true);
        try {
            const res = await fetch(`/api/admin/loans/${loanId}/guarantors`, {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
            });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) alert(d.error || 'That did not work.');
            else { if (okText) alert(okText); await load(); onChange?.(); }
        } finally { setBusy(false); }
    };

    return (
        <div style={{ marginBottom: '1rem', fontSize: 'var(--text-sm)' }}>
            <button className="btn btn-ghost btn-sm" onClick={() => setOpen(!open)}>{open ? '▾' : '▸'} Guarantors &amp; direct debit</button>
            {open && !data && <div style={{ color: 'var(--gray-500)', padding: '0.5rem' }}>Loading…</div>}
            {open && data && (
                <div style={{ border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem', marginTop: '0.5rem' }}>
                    {data.guarantors.length === 0 && <div style={{ color: 'var(--gray-500)' }}>No guarantors on this application.</div>}
                    {data.guarantors.map(g => (
                        <div key={g.id} style={{ display: 'flex', justifyContent: 'space-between', gap: '0.75rem', flexWrap: 'wrap', padding: '0.5rem 0', borderBottom: '1px solid var(--gray-100)' }}>
                            <div>
                                <strong>{g.fullName}</strong> <span style={{ color: 'var(--gray-500)' }}>· {g.relationship || (g.kind === 'civil_servant' ? 'Civil servant' : 'Family')}{g.occupation ? ` · ${g.occupation}` : ''}</span>
                                <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>
                                    {[g.phone, g.email].filter(Boolean).join(' · ')}
                                    {g.respondedAt ? ` · answered ${new Date(g.respondedAt).toLocaleDateString('en-NG')}` : g.invitedAt ? ` · invited ${new Date(g.invitedAt).toLocaleDateString('en-NG')}` : ' · invite not sent'}
                                </div>
                            </div>
                            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                                <span className={`badge badge-${badge[g.status] ?? 'info'}`}>{g.inviteExpired ? 'Link expired' : g.status}</span>
                                {g.idDocument && <a href={g.idDocument} target="_blank" rel="noreferrer" style={{ color: 'var(--primary)', fontWeight: 600 }}>View {g.kind === 'civil_servant' ? 'work ID' : 'ID'}</a>}
                                {g.status === 'invited' && <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => act({ action: 'resend', guarantorId: g.id }, 'Invite sent again.')}>Resend invite</button>}
                                {g.inviteLink && <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(g.inviteLink!).then(() => alert('Link copied.'))}>Copy link</button>}
                            </div>
                        </div>
                    ))}
                    <div className="flex items-center justify-between" style={{ marginTop: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)' }}>
                            Direct debit: <strong>{data.mandate ? `${data.mandate.status}${data.mandate.bankName ? ` · ${data.mandate.bankName}` : ''}${data.mandate.accountLast4 ? ` ••••${data.mandate.accountLast4}` : ''}` : 'not set up'}</strong>
                        </span>
                        {data.guarantorsVerified
                            ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act({ action: 'unverify' })}>Undo verified</button>
                            : <button className="btn btn-primary btn-sm" disabled={busy || !data.guarantors.length || data.guarantors.some(g => g.status !== 'accepted')}
                                onClick={() => confirm('Have you checked each guarantor’s ID? Mark them verified?') && act({ action: 'verify' })}>Mark guarantors verified</button>}
                    </div>
                </div>
            )}
        </div>
    );
}
