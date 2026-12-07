'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw, Trash2, X } from 'lucide-react';

type Action = 'reset_kyc' | 'delete';
type Preview = {
    user: { id: string; name: string; registeredWith: 'phone' | 'email'; notifyVia: 'sms' | 'email' | null; contact: string | null };
    cancelApplications: { id: string; status: string; bike: string | null }[];
    blockers: string[];
    kyc: { riderChecks: number; documents: number; faceChecks: number; bvnChecks: number; addressChecks: number; guarantors: number };
    wallet: number;
};

const TEXT: Record<Action, { title: string; button: string; what: string[] }> = {
    reset_kyc: {
        title: 'Reset KYC',
        button: 'Reset KYC',
        what: [
            'All six KYC steps are cleared: address and date of birth, work details, selfie & NIN, BVN, proof of address and guarantors.',
            'The account, wallet, orders and payment history stay.',
            'They do KYC again in the app before applying for Buy Now, Pay Later.',
        ],
    },
    delete: {
        title: 'Delete account',
        button: 'Delete account',
        what: [
            'Their login, name, phone, email, BVN, NIN, KYC documents and checks are erased. This cannot be undone.',
            'Loan and payment records are kept without their personal details (required for financial records).',
            'They can register again with the same phone number or email and start afresh.',
        ],
    },
};

/** Confirm a staff action on a customer's account: shows what will happen and what blocks it. */
export default function AccountActionModal({ userId, action, onClose, onDone }: { userId: string; action: Action; onClose: () => void; onDone: () => void }) {
    const [p, setP] = useState<Preview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [reason, setReason] = useState('');
    const [confirmText, setConfirmText] = useState('');
    const [busy, setBusy] = useState(false);
    const [done, setDone] = useState<{ cancelled: number; notified: 'sms' | 'email' | null } | null>(null);
    const t = TEXT[action];

    useEffect(() => {
        fetch(`/api/admin/users/${userId}/account-actions?action=${action}`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load.'); setP(d.data); })
            .catch((e) => setError(e.message));
    }, [userId, action]);

    const go = async () => {
        setBusy(true);
        setError(null);
        try {
            const r = await fetch(`/api/admin/users/${userId}/account-actions`, {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'It did not work.');
            setDone(d.data);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };

    const needsTyping = action === 'delete';
    const ready = !!p && p.blockers.length === 0 && reason.trim().length >= 5 && (!needsTyping || confirmText.trim().toUpperCase() === 'DELETE');
    const kycCount = p ? Object.values(p.kyc).reduce((a, b) => a + b, 0) : 0;

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1rem' }}>
                    <h2 className="flex items-center" style={{ gap: 8, fontSize: 'var(--text-xl)', fontWeight: 800, color: action === 'delete' ? 'var(--danger)' : undefined }}>
                        {action === 'delete' ? <Trash2 size={22} /> : <RotateCcw size={22} />} {t.title}{p ? `: ${p.user.name}` : ''}
                    </h2>
                    <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </div>

                {done ? (
                    <div>
                        <div className="alert alert-success" style={{ marginBottom: '1rem' }}>
                            {action === 'delete' ? 'Account deleted.' : 'KYC reset.'}
                            {done.cancelled ? ` ${done.cancelled} application(s) cancelled.` : ''}
                            {done.notified ? ` We told them by ${done.notified === 'sms' ? 'SMS' : 'email'}.` : ' They could not be told (no phone or email on file).'}
                        </div>
                        <button className="btn btn-primary w-full" onClick={onDone}>Done</button>
                    </div>
                ) : (
                    <>
                        {!p && !error && <div style={{ color: 'var(--gray-500)' }}>Checking…</div>}
                        {p && (
                            <>
                                <ul style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-700)', lineHeight: 1.6, paddingLeft: '1.1rem', marginBottom: '1rem' }}>
                                    {t.what.map((w) => <li key={w}>{w}</li>)}
                                    {p.cancelApplications.length > 0 && (
                                        <li><strong>{p.cancelApplications.length} application(s) still being decided will be cancelled</strong> ({p.cancelApplications.map((a) => a.bike ?? 'bike').join(', ')}); the bikes go back on sale.</li>
                                    )}
                                    <li>KYC records to clear: {kycCount === 0 ? 'none' : [
                                        p.kyc.riderChecks && `${p.kyc.riderChecks} work check(s)`, p.kyc.documents && `${p.kyc.documents} document(s)`,
                                        p.kyc.faceChecks && `${p.kyc.faceChecks} face check(s)`, p.kyc.bvnChecks && `${p.kyc.bvnChecks} BVN check(s)`,
                                        p.kyc.addressChecks && `${p.kyc.addressChecks} address check(s)`, p.kyc.guarantors && `${p.kyc.guarantors} guarantor(s)`,
                                    ].filter(Boolean).join(', ')}.</li>
                                    <li>
                                        {p.user.notifyVia
                                            ? <>They registered with {p.user.registeredWith === 'phone' ? 'a phone number' : 'an email'}, so we tell them by <strong>{p.user.notifyVia === 'sms' ? 'SMS' : 'email'}</strong> ({p.user.contact}).</>
                                            : 'They have no phone or email on file, so they will not be told.'}
                                    </li>
                                </ul>

                                {p.blockers.length > 0 ? (
                                    <div className="alert alert-danger" style={{ display: 'flex', gap: 8, marginBottom: '1rem' }}>
                                        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                                        <div><strong>Can&apos;t {action === 'delete' ? 'delete this account' : 'reset KYC'} yet.</strong> {p.blockers.join(' ')}</div>
                                    </div>
                                ) : (
                                    <>
                                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                            <span className="form-label">Reason (for the audit log)</span>
                                            <textarea className="form-input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={action === 'delete' ? 'e.g. Customer asked by phone to start afresh' : 'e.g. Customer wants to redo KYC with new documents'} />
                                        </label>
                                        {needsTyping && (
                                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                                <span className="form-label">Type DELETE to confirm</span>
                                                <input className="form-input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="DELETE" />
                                            </label>
                                        )}
                                    </>
                                )}
                            </>
                        )}
                        {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}
                        <div className="flex" style={{ gap: '0.75rem' }}>
                            <button className="btn btn-ghost" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
                            <button className={`btn ${action === 'delete' ? 'btn-danger' : 'btn-primary'}`} onClick={go} disabled={!ready || busy} style={{ flex: 2 }}>
                                {busy ? 'Working…' : t.button}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
