'use client';

import { useEffect, useState } from 'react';
import { AlertTriangle, RotateCcw, Trash2, X } from 'lucide-react';
import UserAvatar from './UserAvatar';

type Action = 'reset_kyc' | 'delete';
type Preview = {
    user: { id: string; name: string; registeredWith: 'phone' | 'email'; notifyVia: 'sms' | 'email' | null; contact: string | null };
    cancelApplications: { id: string; status: string; bike: string | null }[];
    blockers: string[];
    force?: { allowed: boolean; overrides: string[]; effects: string[] };
    kyc: { riderChecks: number; documents: number; faceChecks: number; bvnChecks: number; addressChecks: number; guarantors: number };
    wallet: number;
    money: { owed: number; walletPays: number; refund: number; refundTo: string | null } | null;
};
const ngn = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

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

const OTHER = 'Other';
/** Why staff delete an account. */
const DELETE_REASONS = [
    'Customer asked to delete their account',
    'Duplicate account (they have another one)',
    'Fake or fraudulent sign-up',
    'Signed up with wrong details; will sign up again',
    'Test account',
    'Customer has passed away',
    OTHER,
];
/** Why staff reset a customer's KYC. */
const RESET_REASONS = [
    'Customer wants to redo KYC',
    'Wrong or unclear documents uploaded',
    "Details don't match their ID",
    'Face check problem',
    OTHER,
];

export default function AccountActionModal({ userId, action, onClose, onDone }: { userId: string; action: Action; onClose: () => void; onDone: () => void }) {
    const [p, setP] = useState<Preview | null>(null);
    const [error, setError] = useState<string | null>(null);
    // A reason picked from the list, plus optional details (required for "Other").
    const [preset, setPreset] = useState('');
    const [details, setDetails] = useState('');
    const presets = action === 'delete' ? DELETE_REASONS : RESET_REASONS;
    const reason = preset === OTHER ? details.trim() : [preset, details.trim()].filter(Boolean).join(': ');
    const [confirmText, setConfirmText] = useState('');
    const [busy, setBusy] = useState(false);
    const [moneyOk, setMoneyOk] = useState(false);
    // Super admin force delete: overrides money owed / plans, confirmed with a code sent to them.
    const [forcing, setForcing] = useState(false);
    const [codeSentTo, setCodeSentTo] = useState<string[] | null>(null);
    const [code, setCode] = useState('');

    const sendCode = async () => {
        setBusy(true); setError(null);
        try {
            const r = await fetch(`/api/admin/users/${userId}/account-actions`, {
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'force_code' }),
            });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not send the code.');
            setCodeSentTo(d.data.sentTo);
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setBusy(false);
        }
    };
    const [done, setDone] = useState<{ cancelled: number; notified: 'sms' | 'email' | null; debtPaid?: number; refund?: { amount: number; bank: string; status: string } | null } | null>(null);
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
                method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, reason, confirmMoney: moneyOk, ...(forcing ? { forceCode: code } : {}) }),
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
    const hasMoney = !!p?.money && (p.money.walletPays > 0 || p.money.refund > 0);
    const canForce = !!p?.force?.allowed;
    const blocked = !!p && p.blockers.length > 0 && !(canForce && forcing);
    const ready = !!p && !blocked && (!forcing || /^[0-9]{6}$/.test(code)) && !!preset && (preset !== OTHER || details.trim().length >= 5) && (!needsTyping || confirmText.trim().toUpperCase() === 'DELETE') && (!hasMoney || moneyOk);
    const kycCount = p ? Object.values(p.kyc).reduce((a, b) => a + b, 0) : 0;

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 80, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(560px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                {p && <div style={{ marginBottom: '0.75rem' }}><UserAvatar userId={p.user.id} name={p.user.name} size={56} /></div>}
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
                            {done.debtPaid ? ` ${ngn(done.debtPaid)} of debt paid from the wallet.` : ''}
                            {done.refund ? ` ${ngn(done.refund.amount)} refunded to ${done.refund.bank}${done.refund.status === 'pending' ? ' (Paystack is processing it)' : ''}.` : ''}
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

                                {p.blockers.length > 0 && (
                                    <div className="alert alert-danger" style={{ display: 'flex', gap: 8, marginBottom: '1rem' }}>
                                        <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                                        <div><strong>Can&apos;t {action === 'delete' ? 'delete this account' : 'reset KYC'} yet.</strong> {p.blockers.join(' ')}</div>
                                    </div>
                                )}
                                {canForce && (
                                    <div style={{ border: '2px solid var(--danger)', borderRadius: 10, padding: '0.75rem', marginBottom: '1rem', fontSize: 'var(--text-sm)' }}>
                                        <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer', fontWeight: 700, color: 'var(--danger)' }}>
                                            <input type="checkbox" checked={forcing} onChange={(e) => { setForcing(e.target.checked); setCode(''); setCodeSentTo(null); }} style={{ marginTop: 3 }} />
                                            <span>Force delete anyway (super admin)</span>
                                        </label>
                                        {forcing && (
                                            <>
                                                <ul style={{ paddingLeft: '1.1rem', margin: '0.5rem 0', lineHeight: 1.6 }}>
                                                    {(p.force?.effects ?? []).map((e) => <li key={e}>{e}</li>)}
                                                    <li>Everything is recorded in the audit log under your name.</li>
                                                </ul>
                                                {!codeSentTo ? (
                                                    <button type="button" className="btn btn-sm btn-danger" disabled={busy} onClick={sendCode}>Send me a confirmation code</button>
                                                ) : (
                                                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                        <span className="form-label">Code sent to {codeSentTo.join(' and ')} (valid 10 minutes)</span>
                                                        <div className="flex gap-2">
                                                            <input className="form-input" inputMode="numeric" maxLength={6} value={code} placeholder="6 digits" style={{ maxWidth: 160, letterSpacing: '0.2em' }}
                                                                onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, '').slice(0, 6))} />
                                                            <button type="button" className="btn btn-sm btn-ghost" disabled={busy} onClick={sendCode}>Send again</button>
                                                        </div>
                                                    </label>
                                                )}
                                            </>
                                        )}
                                    </div>
                                )}
                                {!blocked && (
                                    <>
                                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                            <span className="form-label">Why? (kept in the audit log)</span>
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                                {presets.map((r) => (
                                                    <button key={r} type="button" className={`btn btn-sm ${preset === r ? 'btn-primary' : 'btn-outline'}`} onClick={() => setPreset(r)}>{r}</button>
                                                ))}
                                            </div>
                                        </label>
                                        {preset && (
                                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                                <span className="form-label">{preset === OTHER ? 'Say why' : 'Details (optional)'}</span>
                                                <textarea className="form-input" rows={2} maxLength={240} value={details} onChange={(e) => setDetails(e.target.value)}
                                                    placeholder={preset === OTHER ? 'At least a few words' : action === 'delete' ? 'e.g. Asked by phone on 8 Dec; will sign up again with a new number' : 'e.g. Uploaded the wrong ID card'} />
                                            </label>
                                        )}
                                        {hasMoney && p.money && (
                                            <div style={{ border: '1px solid var(--gray-200)', borderRadius: 10, padding: '0.75rem', marginBottom: '0.75rem', fontSize: 'var(--text-sm)' }}>
                                                <strong>Wallet money ({ngn(p.wallet)})</strong>
                                                <ul style={{ paddingLeft: '1.1rem', margin: '0.35rem 0', lineHeight: 1.6 }}>
                                                    {p.money.walletPays > 0 && <li>{ngn(p.money.walletPays)} pays what they owe on their plan (all remaining payments). The plan is then completed.</li>}
                                                    {p.money.refund > 0 && <li>{ngn(p.money.refund)} is sent to their bank: <strong>{p.money.refundTo}</strong> (Paystack transfer).</li>}
                                                </ul>
                                                <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', cursor: 'pointer' }}>
                                                    <input type="checkbox" checked={moneyOk} onChange={(e) => setMoneyOk(e.target.checked)} style={{ marginTop: 3 }} />
                                                    <span>The customer has confirmed and agreed to this.</span>
                                                </label>
                                            </div>
                                        )}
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
                                {busy ? 'Working…' : forcing ? 'Force delete account' : t.button}
                            </button>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
