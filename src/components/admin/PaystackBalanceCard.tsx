'use client';

import { useCallback, useEffect, useState } from 'react';
import { Copy, ExternalLink, RefreshCw } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Status = {
    balance: number | null;
    balanceError: string | null;
    level: 'ok' | 'low' | 'empty' | 'unknown';
    setup: { bankName: string; accountNumber: string; accountName: string; lowAt: number };
    inWallets: number;
    pendingOut: number;
    pendingCount: number;
    failedForBalance: { count: number; amount: number; last: string | null };
    checkedAt: string;
};

const LOOK = {
    ok: { bg: '#E8F6EE', fg: '#1B7F4B', word: 'Enough for now' },
    low: { bg: '#FFF6E0', fg: '#9A6400', word: 'Running low' },
    empty: { bg: '#FDECEC', fg: '#B42318', word: 'Empty: withdrawals will fail' },
    unknown: { bg: '#F2F2F4', fg: '#55576B', word: "Couldn't read it" },
} as const;

/**
 * Admin → Money: DandoEV's Paystack balance, which customer withdrawals and refunds to banks
 * are paid from, with the ways to top it up (Paystack can't be topped up from here).
 */
export default function PaystackBalanceCard() {
    const [s, setS] = useState<Status | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [editing, setEditing] = useState(false);
    const [form, setForm] = useState({ bankName: '', accountNumber: '', accountName: '', lowAt: '20000' });
    const [saving, setSaving] = useState(false);
    const [copied, setCopied] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const r = await fetch('/api/admin/money/paystack-balance');
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Could not read the Paystack balance');
            setS(j.data);
            setError('');
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);

    function startEdit() {
        if (s) setForm({ bankName: s.setup.bankName, accountNumber: s.setup.accountNumber, accountName: s.setup.accountName, lowAt: String(s.setup.lowAt) });
        setEditing(true);
    }

    async function save() {
        setSaving(true);
        try {
            const r = await fetch('/api/admin/money/paystack-balance', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...form, lowAt: Number(form.lowAt || 0) }),
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error || 'Could not save');
            setS(j.data);
            setEditing(false);
            setError('');
        } catch (e) {
            setError((e as Error).message);
        } finally {
            setSaving(false);
        }
    }

    const look = LOOK[s?.level ?? 'unknown'];
    const card = { background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)', border: `1px solid ${s && s.level !== 'ok' ? look.fg : 'var(--gray-100)'}`, marginBottom: '1.5rem' } as const;
    const small = { fontSize: 'var(--text-sm)', color: 'var(--gray-600)', lineHeight: 1.6 } as const;

    return (
        <div style={card}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                <div>
                    <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Paystack balance for withdrawals</h3>
                    <p style={{ ...small, color: 'var(--gray-500)', maxWidth: 560 }}>
                        Customer withdrawals and refunds to banks are paid from this. Money customers pay in goes to the company bank, so this only holds what you top up.
                    </p>
                </div>
                <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
                    <a className="btn btn-primary btn-sm" href="https://dashboard.paystack.com/" target="_blank" rel="noreferrer"><ExternalLink size={14} /> Top up in Paystack</a>
                    <button className="btn btn-ghost btn-sm" onClick={() => load()} disabled={loading}><RefreshCw size={14} /> {loading ? 'Checking…' : 'Check again'}</button>
                </div>
            </div>

            {error && <p style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)', marginTop: '0.75rem' }}>{error}</p>}

            {s && (
                <>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', margin: '1rem 0' }}>
                        <span style={{ fontSize: '2rem', fontWeight: 800 }}>{s.balance === null ? '—' : formatNaira(s.balance)}</span>
                        <span style={{ padding: '0.25rem 0.75rem', borderRadius: 'var(--radius-full)', fontWeight: 700, fontSize: 'var(--text-xs)', background: look.bg, color: look.fg }}>{look.word}</span>
                    </div>
                    {s.balanceError && <p style={{ ...small, color: LOOK.unknown.fg }}>Paystack said: {s.balanceError}</p>}

                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
                        <div style={small}><b>{formatNaira(s.inWallets)}</b><br />in customer wallets (what they could withdraw)</div>
                        <div style={small}><b>{formatNaira(s.pendingOut)}</b><br />{s.pendingCount} withdrawal{s.pendingCount === 1 ? '' : 's'} on the way</div>
                        <div style={{ ...small, color: s.failedForBalance.count ? LOOK.empty.fg : small.color }}>
                            <b>{s.failedForBalance.count}</b> failed for low balance in 7 days{s.failedForBalance.count ? ` (${formatNaira(s.failedForBalance.amount)})` : ''}
                            <br />money went back to their wallets
                        </div>
                    </div>

                    <div style={{ background: 'var(--gray-50, #F7F7F9)', borderRadius: 'var(--radius-xl)', padding: '1rem 1.25rem' }}>
                        <div style={{ fontWeight: 700, marginBottom: '0.5rem' }}>How to top it up</div>
                        <ol style={{ ...small, paddingLeft: '1.25rem', margin: 0 }}>
                            <li><b>Paystack dashboard:</b> click &quot;Top up in Paystack&quot;, sign in with the company&apos;s Paystack login, then Top up on the Home or Balance page.</li>
                            <li>
                                <b>Bank transfer:</b>{' '}
                                {s.setup.accountNumber ? (
                                    <>send money from the company account to <b>{s.setup.accountNumber}</b>{s.setup.bankName ? `, ${s.setup.bankName}` : ''}{s.setup.accountName ? ` (${s.setup.accountName})` : ''}.{' '}
                                        <button className="btn btn-ghost btn-sm" style={{ padding: '0 0.5rem' }} onClick={() => { void navigator.clipboard.writeText(s.setup.accountNumber); setCopied(true); setTimeout(() => setCopied(false), 1500); }}>
                                            <Copy size={12} /> {copied ? 'Copied' : 'Copy'}
                                        </button>
                                        {' '}It shows in the balance within minutes.</>
                                ) : (
                                    <>Paystack gives the business its own account number (on the Home or Balance page). Add it here so finance can transfer to it from the bank app.</>
                                )}
                            </li>
                            <li>Put in more than the withdrawals you expect: Paystack also takes a small fee from the balance for each transfer.</li>
                        </ol>
                        <div style={{ ...small, marginTop: '0.5rem' }}>
                            Admins are alerted when the balance drops below <b>{formatNaira(s.setup.lowAt)}</b> and whenever a withdrawal fails for lack of funds.{' '}
                            {!editing && <button className="btn btn-ghost btn-sm" style={{ padding: '0 0.5rem' }} onClick={startEdit}>Change account / warning level</button>}
                        </div>

                        {editing && (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem', marginTop: '0.75rem', alignItems: 'end' }}>
                                <label><span className="form-label">Paystack account number</span><input className="form-input" inputMode="numeric" maxLength={10} value={form.accountNumber} onChange={(e) => setForm({ ...form, accountNumber: e.target.value.replace(/\D/g, '') })} /></label>
                                <label><span className="form-label">Bank</span><input className="form-input" placeholder="e.g. Paystack-Titan" value={form.bankName} onChange={(e) => setForm({ ...form, bankName: e.target.value })} /></label>
                                <label><span className="form-label">Account name</span><input className="form-input" value={form.accountName} onChange={(e) => setForm({ ...form, accountName: e.target.value })} /></label>
                                <label><span className="form-label">Warn below (₦)</span><input className="form-input" inputMode="numeric" value={form.lowAt} onChange={(e) => setForm({ ...form, lowAt: e.target.value.replace(/\D/g, '') })} /></label>
                                <div style={{ display: 'flex', gap: '0.5rem' }}>
                                    <button className="btn btn-primary btn-sm" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
                                    <button className="btn btn-ghost btn-sm" onClick={() => setEditing(false)}>Cancel</button>
                                </div>
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
    );
}
