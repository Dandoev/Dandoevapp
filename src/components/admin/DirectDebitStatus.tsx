'use client';

import { useCallback, useEffect, useState } from 'react';

type Info = {
    required: boolean;
    linkSentAt: string | null;
    mandate: { status: string; readyToDebit: boolean; bankName: string | null; accountLast4: string | null; message: string | null } | null;
};

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' });

/** The rider's direct debit, shown before handover: approved, waiting, or not set up (with "Send link"). */
export default function DirectDebitStatus({ loanId }: { loanId: string }) {
    const [info, setInfo] = useState<Info | null>(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<string | null>(null);

    const load = useCallback(() => {
        fetch(`/api/admin/loans/${loanId}/direct-debit`, { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null)).then(setInfo).catch(() => null);
    }, [loanId]);
    useEffect(() => { load(); }, [load]);

    const send = async () => {
        setBusy(true); setNote(null);
        const r = await fetch(`/api/admin/loans/${loanId}/direct-debit`, { method: 'POST', credentials: 'same-origin' }).catch(() => null);
        const b = r ? await r.json().catch(() => ({})) : {};
        setBusy(false);
        setNote(r?.ok ? b.message : b.error || 'Could not send the link.');
        load();
    };

    if (!info) return null;
    const m = info.mandate;
    const ok = m && ['approved', 'ready'].includes(m.status);
    const bank = m?.bankName ? `${m.bankName}${m.accountLast4 ? ` ••${m.accountLast4}` : ''}` : 'their bank';
    const box = { border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem 0.875rem', marginBottom: '0.75rem', fontSize: 'var(--text-sm)' } as const;

    return (
        <div style={{ ...box, background: ok ? 'var(--success-50, #ecfdf5)' : info.required ? 'var(--warning-50, #fffbeb)' : undefined }}>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', marginBottom: 4 }}>DIRECT DEBIT (AUTOMATIC BANK PAYMENTS)</div>
            {ok ? (
                <div>✓ {m!.status === 'ready' ? 'On' : 'Approved by the rider, waiting for their bank to activate it'}: {bank}.</div>
            ) : (
                <div>
                    <div style={{ marginBottom: 6 }}>
                        {m?.status === 'initiated' ? 'Started, but the rider hasn’t finished approving it.'
                            : m && ['rejected', 'failed', 'expired', 'cancelled'].includes(m.status) ? `Not set up: the last attempt was ${m.status}${m.message ? ` (${m.message})` : ''}.`
                            : 'Not set up yet.'}
                        {info.required ? ' The bike can’t be handed over until the rider approves it.' : ' (Not required: Admin → Loan & Charges Settings.)'}
                        {info.linkSentAt ? ` Link last sent ${when(info.linkSentAt)}.` : ''}
                    </div>
                    <button className="btn btn-sm btn-outline" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send the rider the link (SMS, push, email)'}</button>
                </div>
            )}
            {note && <div style={{ marginTop: 6, color: 'var(--gray-600)' }}>{note}</div>}
        </div>
    );
}
