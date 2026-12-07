'use client';

import { useState } from 'react';
import { formatNaira } from '@/lib/utils';

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Summary = { bankName: string | null; accountName: string | null; accountLast4: string | null; type: string | null; balance: number | null; dataStatus: string | null };
type Statement = { totalCredits: number; totalDebits: number; recent: { date: string; type: string; amount: number; narration: string; balance: number | null }[] };
type Profile = {
    prove: (Record<string, unknown> & { ok?: boolean; error?: string; data?: Record<string, unknown> }) | null;
    accounts: { accountId: string; summary: Result<Summary>; identity: Result<Record<string, unknown>>; statement: Result<Statement> }[];
    otherAccounts?: { id: string; name: string; contact: string | null; joined: string; hasBank: boolean; hasIdentityCheck: boolean }[];
    fetchedAt: string;
};

const ACRONYMS: Record<string, string> = { nin: 'NIN', bvn: 'BVN', lga: 'LGA', dob: 'Date of birth', id: 'ID', phonenumber: 'Phone number' };
const nice = (k: string) => k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').split(' ')
    .map((w, i) => ACRONYMS[w.toLowerCase()] ?? (i === 0 ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(' ');

/** "2026-12-06T19:05:07.777Z" → "6 Dec 2026, 8:05 pm"; a date-only value ("1990-05-01") → "1 May 1990". */
const ISO = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/;
function formatValue(v: unknown): string {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'string' && ISO.test(v)) {
        const d = new Date(v);
        if (!isNaN(+d)) {
            const dateOnly = !v.includes('T') || /T00:00(:00(\.0+)?)?(Z|\+00:?00)?$/.test(v);
            return dateOnly
                ? d.toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
                : d.toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
        }
    }
    if (typeof v === 'string' && /^[a-z]+$/.test(v) && v.length > 2) return v.charAt(0).toUpperCase() + v.slice(1); // "nigeria" → "Nigeria"
    return String(v);
}

/** Identity documents ({ id/type: "nin", number }) become their own rows: "NIN  46547787609". */
function identityRows(list: unknown[]): [string, string][] | null {
    const rows = list.map((x) => {
        if (!x || typeof x !== 'object') return null;
        const o = x as Record<string, unknown>;
        const kind = String(o.type ?? o.id ?? o.name ?? '').trim();
        const num = o.number ?? o.value;
        return kind && num != null ? [ACRONYMS[kind.toLowerCase()] ?? kind.toUpperCase(), String(num)] as [string, string] : null;
    });
    return rows.every(Boolean) ? (rows as [string, string][]) : null;
}

const RowLine = ({ k, v }: { k: string; v: string }) => (
    <div className="flex justify-between" style={{ gap: '1rem', padding: '0.3rem 0', borderBottom: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
        <span style={{ color: 'var(--gray-500)' }}>{k}</span>
        <span style={{ fontWeight: 600, textAlign: 'right', wordBreak: 'break-word' }}>{v}</span>
    </div>
);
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
                if (Array.isArray(v)) {
                    if (v.length === 0) return null; // nothing to show
                    const ids = identityRows(v);
                    if (ids) return <div key={k}>{ids.map(([label, num], i) => <RowLine key={i} k={label} v={num} />)}</div>;
                    if (v.every((x) => x && typeof x === 'object')) return (
                        <div key={k} style={{ padding: '0.35rem 0' }}>
                            <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-600)' }}>{nice(k)}</div>
                            {v.map((x, i) => <Fields key={i} obj={x as Record<string, unknown>} depth={depth + 1} />)}
                        </div>
                    );
                    return <RowLine key={k} k={nice(k)} v={v.map(formatValue).join(', ')} />;
                }
                return <RowLine key={k} k={nice(k)} v={formatValue(v)} />;
            })}
        </div>
    );
}

const Err = ({ what, error }: { what: string; error: string }) => (
    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)', padding: '0.3rem 0' }}>{what}: {error}</div>
);

/** Super admin: pull everything Mono holds for this customer into DandoEV. Asked on demand; each look is audit-logged. */
export default function MonoProfile({ userId: initialUserId }: { userId: string }) {
    const [state, setState] = useState<Profile | 'loading' | { error: string } | null>(null);
    // Switched to another account of the same customer (see otherAccounts).
    const [userId, setUserId] = useState(initialUserId);
    const [switchedTo, setSwitchedTo] = useState<string | null>(null);

    const load = (forId = userId) => {
        setState('loading');
        fetch(`/api/admin/users/${forId}/mono-profile`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not reach Mono.'); setState(d.data); })
            .catch((e) => setState({ error: e.message }));
    };

    if (state === null) return (
        <div>
            <button className="btn btn-sm btn-outline" onClick={() => load()}>Get this customer&apos;s details from Mono</button>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.35rem' }}>
                NIN and BVN details, phone, email, date of birth, address, each linked bank account and its recent transactions. Each look is recorded in the audit log.
            </div>
        </div>
    );
    if (state === 'loading') return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Asking Mono…</div>;
    if ('error' in state) return <div><Err what="Mono" error={state.error} /><button className="btn btn-ghost btn-sm" onClick={() => load()}>Try again</button></div>;

    const prove = state.prove;
    const others = state.otherAccounts ?? [];
    return (
        <div>
            {switchedTo && (
                <div className="alert alert-info" style={{ marginBottom: '0.75rem', fontSize: 'var(--text-sm)' }}>
                    Showing {switchedTo}&apos;s other DandoEV account.{' '}
                    <button className="btn btn-ghost btn-sm" onClick={() => { setUserId(initialUserId); setSwitchedTo(null); load(initialUserId); }}>Back to the first account</button>
                </div>
            )}
            {others.length > 0 && (
                <div style={{ border: '1px solid var(--warning)', background: 'rgba(245,158,11,0.06)', borderRadius: 10, padding: '0.75rem', marginBottom: '0.9rem', fontSize: 'var(--text-sm)' }}>
                    <strong>This account has no Mono data, but this customer has another DandoEV account that does.</strong>
                    {others.map((o) => (
                        <div key={o.id} className="flex items-center justify-between" style={{ gap: '0.75rem', marginTop: '0.5rem' }}>
                            <span>{o.name}{o.contact ? ` · ${o.contact}` : ''} · joined {new Date(o.joined).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}<br />
                                <span style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>{[o.hasBank && 'bank linked', o.hasIdentityCheck && 'identity checked'].filter(Boolean).join(' · ')}</span></span>
                            <button className="btn btn-sm btn-primary" onClick={() => { setUserId(o.id); setSwitchedTo(o.name); load(o.id); }}>Open it</button>
                        </div>
                    ))}
                </div>
            )}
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
                <button className="btn btn-ghost btn-sm" onClick={() => load()}>Refresh</button>
            </div>
        </div>
    );
}
