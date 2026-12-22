'use client';

import { useCallback, useEffect, useState } from 'react';
import DocThumb from './DocThumb';

type G = {
    id: string; fullName: string; phone: string | null; email: string | null; relationship: string | null;
    kind: 'family_friend' | 'professional'; jobType: string | null; occupation: string | null; status: string;
    invitedAt: string | null; respondedAt: string | null; inviteExpired: boolean; inviteLink: string | null; idDocument: string | null;
    address: string | null; ninLast4: string | null; ninVerified: boolean; ninNameOnRecord: string | null; addressProofStatus: string | null;
    addressProof: string | null; workplaceProof: string | null; photo: string | null;
    openedAt: string | null; failedAt: string | null; failureReason: string | null;
};
type Data = { guarantorsVerified: boolean; guarantors: G[]; mandate: { status: string; bankName: string | null; accountLast4: string | null } | null };

const badge: Record<string, string> = { accepted: 'success', declined: 'danger', invited: 'warning', registered: 'info' };
const statusLabel: Record<string, string> = { accepted: 'Signed ✓', declined: 'Declined', invited: 'Not signed yet', registered: 'Not signed yet' };
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

/** Guarantor answers, their IDs, and the customer's direct-debit status, on an application card. */
export default function GuarantorReview({ loanId, onChange, defaultOpen = false }: { loanId: string; onChange?: () => void; defaultOpen?: boolean }) {
    const [open, setOpen] = useState(defaultOpen);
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
                            <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'flex-start' }}>
                                {g.photo && (
                                    <a href={g.photo} target="_blank" rel="noreferrer" title="Open photo" style={{ flexShrink: 0 }}>
                                        {/* eslint-disable-next-line @next/next/no-img-element */}
                                        <img src={g.photo} alt={g.fullName} style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--gray-200)' }} />
                                    </a>
                                )}
                            <div>
                                <strong>{g.fullName}</strong> <span style={{ color: 'var(--gray-500)' }}>· {g.kind === 'professional' ? `Working person${g.jobType ? ` (${g.jobType})` : ''}` : 'Family / friend'}{g.relationship ? ` · ${g.relationship}` : ''}{g.occupation ? ` · ${g.occupation}` : ''}</span>
                                <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>
                                    {[g.phone, g.email].filter(Boolean).join(' · ')}
                                    {g.address ? ` · ${g.address}` : ''}
                                    {g.respondedAt ? ` · ${g.status === 'declined' ? 'declined' : 'signed'} ${when(g.respondedAt)}` : g.invitedAt ? ` · invited ${new Date(g.invitedAt).toLocaleDateString('en-NG')}` : ' · invite not sent'}
                                </div>
                                {g.status !== 'accepted' && g.status !== 'declined' && (
                                    <div style={{ fontSize: 'var(--text-xs)', marginTop: '0.2rem', color: g.failedAt ? 'var(--danger)' : 'var(--gray-600)' }}>
                                        {g.openedAt ? `Opened the link ${when(g.openedAt)}.` : 'Has not opened the link yet.'}
                                        {g.failedAt && ` Last try to submit (${when(g.failedAt)}) was refused: “${g.failureReason ?? 'unknown reason'}”`}
                                    </div>
                                )}
                            </div>
                            </div>
                            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                                <span className={`badge badge-${badge[g.status] ?? 'info'}`}>{g.inviteExpired ? 'Link expired' : statusLabel[g.status] ?? g.status}</span>
                                {g.status === 'accepted' && <span className={`badge badge-${g.ninVerified ? 'success' : 'warning'}`} title={g.ninNameOnRecord ?? undefined}>{g.ninVerified ? `NIN ✓ ••${g.ninLast4 ?? ''}` : 'NIN not checked'}</span>}
                                {g.status === 'invited' && <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => act({ action: 'resend', guarantorId: g.id }, 'Invite sent again.')}>Resend invite</button>}
                                {g.inviteLink && <button className="btn btn-ghost btn-sm" onClick={() => navigator.clipboard.writeText(g.inviteLink!).then(() => alert('Link copied.'))}>Copy link</button>}
                            </div>
                            {(g.photo || g.addressProof || g.workplaceProof || g.idDocument) && (
                                <div className="flex" style={{ gap: '0.75rem', flexWrap: 'wrap', width: '100%' }}>
                                    {g.photo && <DocThumb url={g.photo} label="Photo" size={76} />}
                                    {g.addressProof && <DocThumb url={g.addressProof} label={`Proof of address${g.addressProofStatus === 'approved' ? ' ✓' : g.addressProofStatus === 'rejected' ? ' ✗ (not accepted)' : ''}`} size={76} />}
                                    {g.workplaceProof && <DocThumb url={g.workplaceProof} label="Workplace proof" size={76} />}
                                    {g.idDocument && <DocThumb url={g.idDocument} label="ID card" size={76} />}
                                </div>
                            )}
                            {g.addressProof && g.status === 'accepted' && (
                                <div className="flex items-center" style={{ gap: '0.5rem', flexWrap: 'wrap', width: '100%', fontSize: 'var(--text-xs)' }}>
                                    {g.addressProofStatus === 'approved' && <span className="badge badge-success">Proof of address checked ✓</span>}
                                    {g.addressProofStatus === 'rejected' && <span className="badge badge-danger">Proof of address not accepted</span>}
                                    {(!g.addressProofStatus || g.addressProofStatus === 'pending') && <span style={{ color: 'var(--gray-600)' }}>Proof of address: open it and check the name and address match <strong>{g.address ?? 'what they typed'}</strong>.</span>}
                                    {g.addressProofStatus !== 'approved' && <button className="btn btn-outline btn-sm" disabled={busy} onClick={() => act({ action: 'address', guarantorId: g.id, status: 'approved' })}>Address matches</button>}
                                    {g.addressProofStatus !== 'rejected' && <button className="btn btn-ghost btn-sm" style={{ color: 'var(--danger)' }} disabled={busy} onClick={() => confirm(`Mark ${g.fullName}'s proof of address as not accepted?`) && act({ action: 'address', guarantorId: g.id, status: 'rejected' })}>Doesn&apos;t match</button>}
                                </div>
                            )}
                        </div>
                    ))}
                    <div className="flex items-center justify-between" style={{ marginTop: '0.75rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)' }}>
                            Direct debit: <strong>{data.mandate ? `${data.mandate.status}${data.mandate.bankName ? ` · ${data.mandate.bankName}` : ''}${data.mandate.accountLast4 ? ` ••••${data.mandate.accountLast4}` : ''}` : 'not set up'}</strong>
                        </span>
                        {!data.guarantorsVerified && data.guarantors.some(g => g.status !== 'accepted') && (
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-600)', flexBasis: '100%', textAlign: 'right' }}>
                                Can&apos;t mark verified yet: waiting for {data.guarantors.filter(g => g.status !== 'accepted').map(g => `${g.fullName} (${g.inviteExpired ? 'link expired' : (statusLabel[g.status] ?? g.status).toLowerCase()})`).join(', ')}. Use Resend invite, or ask the customer to change that guarantor in the app.
                            </span>
                        )}
                        {data.guarantorsVerified
                            ? <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act({ action: 'unverify' })}>Undo verified</button>
                            : <button className="btn btn-primary btn-sm" disabled={busy || !data.guarantors.length || data.guarantors.some(g => g.status !== 'accepted')}
                                onClick={() => confirm('Mark the guarantors verified? Any proof of address not yet checked is marked as checked.') && act({ action: 'verify' })}>Mark guarantors verified</button>}
                    </div>
                </div>
            )}
        </div>
    );
}
