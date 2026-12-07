'use client';

import { useState } from 'react';
import { formatNaira } from '@/lib/utils';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Summary = { bankName: string | null; accountName: string | null; accountLast4: string | null; type: string | null; balance: number | null; dataStatus: string | null };
type Statement = { totalCredits: number; totalDebits: number; recent: { date: string; type: string; amount: number; narration: string; balance: number | null }[] };
type Profile = {
    prove: (Record<string, unknown> & { ok?: boolean; error?: string; data?: Record<string, unknown> }) | null;
    accounts: { accountId: string; summary: Result<Summary>; identity: Result<Record<string, unknown>>; statement: Result<Statement> }[];
    fetchedAt: string;
};

const nice = (k: string) => k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^\w/, (c) => c.toUpperCase());
const isPicture = (k: string, v: unknown) => typeof v === 'string' && (/^data:image\//.test(v) || (/photo|image|picture|selfie/i.test(k) && (v.length > 500 || /^https?:\/\//.test(v))));
const pictureSrc = (v: string) => (/^(data:|https?:)/.test(v) ? v : `data:image/jpeg;base64,${v}`);

/** Every field Mono returned, as label/value rows; nested objects get their own indented block. */
function Fields({ obj, depth = 0 }: { obj: Record<string, unknown>; depth?: number }) {
    return (
        <div style={{ paddingLeft: depth ? '0.75rem' : 0, borderLeft: depth ? '2px solid var(--gray-100)' : undefined }}>
            {Object.entries(obj).map(([k, v]) => {
                if (isPicture(k, v)) return (
                    <div key={k} style={{ padding: '0.4rem 0' }}>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{nice(k)}</div>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={pictureSrc(v as string)} alt={nice(k)} style={{ maxWidth: 140, borderRadius: 8, marginTop: 4 }} />
                    </div>
                );
                if (v && typeof v === 'object' && !Array.isArray(v)) return (
                    <div key={k} style={{ padding: '0.35rem 0' }}>
                        <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-600)' }}>{nice(k)}</div>
                        <Fields obj={v as Record<string, unknown>} depth={depth + 1} />
                    </div>
                );
                const text = Array.isArray(v) ? v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ') : String(v);
                return (
                    <div key={k} className="flex justify-between" style={{ gap: '1rem', padding: '0.3rem 0', borderBottom: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
                        <span style={{ color: 'var(--gray-500)' }}>{nice(k)}</span>
                        <span style={{ fontWeight: 600, textAlign: 'right', wordBreak: 'break-word' }}>{text}</span>
                    </div>
                );
            })}
        </div>
    );
}

const Err = ({ what, error }: { what: string; error: string }) => (
    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', padding: '0.3rem 0' }}>{what}: {error}</div>
);

/** Super admin: pull everything Mono holds for this customer into DandoEV. Asked on demand; each look is audit-logged. */
export default function MonoProfile({ userId }: { userId: string }) {
    const [state, setState] = useState<Profile | 'loading' | { error: string } | null>(null);

    const load = () => {
        setState('loading');
        fetch(`/api/admin/users/${userId}/mono-profile`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not reach Mono.'); setState(d.data); })
            .catch((e) => setState({ error: e.message }));
    };

    if (state === null) return (
        <div>
            <button className="btn btn-sm btn-outline" onClick={load}>Get this customer&apos;s details from Mono</button>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.35rem' }}>
                NIN and BVN details, phone, email, date of birth, address, each linked bank account and its recent transactions. Each look is recorded in the audit log.
            </div>
        </div>
    );
    if (state === 'loading') return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Asking Mono…</div>;
    if ('error' in state) return <div><Err what="Mono" error={state.error} /><button className="btn btn-ghost btn-sm" onClick={load}>Try again</button></div>;

    const prove = state.prove;
    return (
        <div>
            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-600)', margin: '0.25rem 0' }}>Identity check (Mono Prove: NIN, face, blacklist)</div>
            {!prove && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>This customer has not done the Mono identity check.</div>}
            {prove && prove.ok === false && <Err what="Identity check" error={String(prove.error)} />}
            {prove && prove.ok !== false && <Fields obj={{ checkedAt: prove.checkedAt ? new Date(String(prove.checkedAt)).toLocaleString('en-NG') : undefined, ourStatus: prove.ourStatus, ...(prove.data ?? {}) }} />}

            {state.accounts.length === 0 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginTop: '0.75rem' }}>No bank account linked with Mono.</div>}
            {state.accounts.map((a) => (
                <div key={a.accountId} style={{ marginTop: '1rem', padding: '0.75rem', border: '1px solid var(--gray-100)', borderRadius: 10 }}>
                    <div style={{ fontWeight: 700, marginBottom: '0.35rem' }}>
                        {a.summary.ok ? `${a.summary.data.bankName ?? 'Bank'} ••${a.summary.data.accountLast4 ?? '????'}${a.summary.data.type ? ` · ${a.summary.data.type}` : ''}` : 'Linked account'}
                        {a.summary.ok && a.summary.data.balance != null && <span style={{ float: 'right' }}>{formatNaira(a.summary.data.balance)}</span>}
                    </div>
                    {!a.summary.ok && <Err what="Account" error={a.summary.error} />}
                    {a.summary.ok && a.summary.data.accountName && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Account name: {a.summary.data.accountName}</div>}

                    <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-600)', margin: '0.6rem 0 0.2rem' }}>Account holder (from the bank)</div>
                    {a.identity.ok ? <Fields obj={a.identity.data} /> : <Err what="Identity" error={a.identity.error} />}

                    <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-600)', margin: '0.6rem 0 0.2rem' }}>Last month</div>
                    {!a.statement.ok && <Err what="Transactions" error={a.statement.error} />}
                    {a.statement.ok && (
                        <>
                            <div style={{ fontSize: 'var(--text-sm)' }}>In {formatNaira(a.statement.data.totalCredits)} · Out {formatNaira(a.statement.data.totalDebits)}</div>
                            <div style={{ maxHeight: 220, overflowY: 'auto', marginTop: '0.35rem' }}>
                                <table style={{ width: '100%', fontSize: 'var(--text-xs)', borderCollapse: 'collapse' }}>
                                    <tbody>
                                        {a.statement.data.recent.map((t, i) => (
                                            <tr key={i} style={{ borderBottom: '1px solid var(--gray-100)' }}>
                                                <td style={{ padding: '0.25rem 0', whiteSpace: 'nowrap' }}>{new Date(t.date).toLocaleDateString('en-NG', { day: 'numeric', month: 'short' })}</td>
                                                <td style={{ padding: '0.25rem 0.5rem' }}>{t.narration}</td>
                                                <td style={{ padding: '0.25rem 0', textAlign: 'right', whiteSpace: 'nowrap', color: t.type === 'debit' ? 'var(--danger)' : 'var(--success)' }}>{t.type === 'debit' ? '−' : '+'}{formatNaira(t.amount)}</td>
                                            </tr>
                                        ))}
                                        {a.statement.data.recent.length === 0 && <tr><td style={{ color: 'var(--gray-500)' }}>No transactions in the last month.</td></tr>}
                                    </tbody>
                                </table>
                            </div>
                        </>
                    )}
                </div>
            ))}
            <div className="flex items-center justify-between" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.5rem' }}>
                <span>From Mono, {new Date(state.fetchedAt).toLocaleString('en-NG')}.</span>
                <button className="btn btn-ghost btn-sm" onClick={load}>Refresh</button>
            </div>
        </div>
    );
}
