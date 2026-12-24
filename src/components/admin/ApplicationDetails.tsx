'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import { WEEKDAYS, frequencyOf, restDayNote } from '@/lib/loan-terms';
import GuarantorReview from './GuarantorReview';
import DocThumb from './DocThumb';
import MonoProfile from './MonoProfile';
import UserAvatar from './UserAvatar';
import PaymentCalendar from './PaymentCalendar';

type Step = { label: string; state: string };
type Details = {
    loan: { id: string; status: string; createdAt: string; tenure: number; repaymentIntervalDays: number; repaymentDayOfWeek: number | null; loanAmount: number; installment: number; totalRepayable: number; payments: number | null; deliveryFee: number; insurance: number; rejectionReason: string | null; guarantorsVerified: boolean; savings?: { each: number; overPlan: number; savedSoFar: number } };
    bike: { name: string; brand: string; price: number; image: string | null } | null;
    applicant: { id: string; name: string; email: string | null; phone: string | null; phoneVerified: boolean; dateOfBirth: string | null; address: string | null; workType: string | null; workAreas: string[]; joined: string; bvnVerified: boolean; ninVerified: boolean; bank: string | null; bankFromMono?: boolean };
    kyc: { nextStep: string; completed: boolean; verified: boolean; steps: Step[] };
    faceCheck: { provider: string; status: string; reason: string | null; at: string; ninLast4: string | null } | null;
    work: { platform: string; status: string; startedWorkingAt: string | null; riderId: string | null; flags: string[]; activityScreenshot: string | null; profileScreenshot: string | null; recording: string | null }[];
    documents: { id: string; type: string; status: string; uploadedAt: string; url: string | null }[];
};

const STATE: Record<string, { label: string; badge: string }> = {
    verified: { label: 'Done', badge: 'success' },
    pending: { label: 'Checking', badge: 'warning' },
    needs_info: { label: 'Needs info', badge: 'warning' },
    rejected: { label: 'Rejected', badge: 'danger' },
    expired: { label: 'Expired', badge: 'danger' },
    not_started: { label: 'Not started', badge: 'default' },
};
const date = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const label = (t: string) => t.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());

function Row({ k, v }: { k: string; v: React.ReactNode }) {
    return (
        <div className="flex justify-between" style={{ gap: '1rem', padding: '0.4rem 0', borderBottom: '1px solid var(--gray-100)', fontSize: 'var(--text-sm)' }}>
            <span style={{ color: 'var(--gray-500)' }}>{k}</span>
            <span style={{ fontWeight: 600, textAlign: 'right' }}>{v}</span>
        </div>
    );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <div style={{ marginBottom: '1.25rem' }}>
            <h4 style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>{title}</h4>
            {children}
        </div>
    );
}

/** Full review of one application: applicant, bike & plan, KYC, documents and guarantors. */
type BankAccount = { ok: true; bankName: string | null; accountName: string | null; accountLast4: string | null; type: string | null; balance: number | null; dataStatus: string | null } | { ok: false; error: string };

export default function ApplicationDetails({ loanId, onClose, onAccountAction, showMonoProfile }: {
    loanId: string; onClose: () => void;
    /** Super admin only: everything Mono holds for the applicant. */
    showMonoProfile?: boolean;
    /** Given for staff who may reset KYC / delete the account (super admin, logistics admin). */
    onAccountAction?: (userId: string, action: 'reset_kyc' | 'delete' | 'correct_name') => void;
}) {
    const [data, setData] = useState<Details | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [banks, setBanks] = useState<{ accounts: BankAccount[]; checkedAt: string } | 'loading' | null>('loading');
    const fetchBanks = () =>
        fetch(`/api/admin/loans/${loanId}/bank-accounts`, { credentials: 'same-origin' })
            .then((r) => r.json()).then((d) => setBanks(d.data ?? { accounts: [], checkedAt: new Date().toISOString() }))
            .catch(() => setBanks({ accounts: [], checkedAt: new Date().toISOString() }));
    const loadBanks = () => { setBanks('loading'); fetchBanks(); };

    useEffect(() => { fetchBanks(); }, [loanId]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        fetch(`/api/admin/loans/${loanId}/details`, { credentials: 'same-origin' })
            .then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error || 'Could not load this application.'); setData(d.data); })
            .catch((e) => setError(e.message));
    }, [loanId]);

    return (
        <div role="dialog" aria-modal="true" onClick={onClose}
            style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
            <div onClick={(e) => e.stopPropagation()}
                style={{ width: 'min(640px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--white)', padding: 'var(--space-6)', boxShadow: '-8px 0 30px rgba(0,0,0,0.12)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1.25rem' }}>
                    <div className="flex items-center" style={{ gap: 12 }}>
                        {data && <UserAvatar userId={data.applicant.id} name={data.applicant.name} size={52} />}
                        <div>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Application #{loanId.slice(0, 8)}</div>
                        <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 800 }}>{data?.applicant.name || 'Application'}</h2>
                        </div>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </div>

                {error && <div className="alert alert-danger">{error}</div>}
                {!data && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}

                {data && (
                    <>
                        <Section title="Applicant">
                            <Row k="Name" v={data.applicant.name} />
                            <Row k="Phone" v={data.applicant.phone ? `${data.applicant.phone}${data.applicant.phoneVerified ? ' ✓' : ''}` : '—'} />
                            <Row k="Email" v={data.applicant.email ?? '—'} />
                            <Row k="Date of birth" v={date(data.applicant.dateOfBirth)} />
                            <Row k="Home address" v={data.applicant.address ?? '—'} />
                            <Row k={!data.applicant.bank ? 'Bank account' : data.applicant.bankFromMono ? 'Bank account (from Mono)' : 'Bank account (typed in, not Mono)'} v={data.applicant.bank ?? 'Not added yet'} />
                            <Row k="Joined" v={date(data.applicant.joined)} />
                            {onAccountAction && (
                                <div className="flex" style={{ gap: '0.5rem', marginTop: '0.75rem' }}>
                                    <button className="btn btn-sm btn-outline" onClick={() => onAccountAction(data.applicant.id, 'correct_name')}>Correct name</button>
                                    <button className="btn btn-sm btn-outline" onClick={() => onAccountAction(data.applicant.id, 'reset_kyc')}>Reset KYC</button>
                                    <button className="btn btn-sm btn-outline" style={{ color: 'var(--danger)', borderColor: 'var(--danger)' }} onClick={() => onAccountAction(data.applicant.id, 'delete')}>Delete account</button>
                                </div>
                            )}
                        </Section>

                        <Section title="Bank accounts (Mono)">
                            {banks === 'loading' && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Asking Mono…</div>}
                            {banks && banks !== 'loading' && banks.accounts.length === 0 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>No bank account linked with Mono yet.</div>}
                            {banks && banks !== 'loading' && banks.accounts.map((a, i) => a.ok ? (
                                <Row key={i} k={`${a.bankName ?? 'Bank'} ••${a.accountLast4 ?? '????'}${a.type ? ` · ${a.type}` : ''}`}
                                    v={a.balance != null ? <span style={{ color: a.balance < 0 ? 'var(--danger)' : undefined }}>{formatNaira(a.balance)}</span> : 'Balance not available'} />
                            ) : <Row key={i} k="Linked account" v={a.error} />)}
                            {banks && banks !== 'loading' && banks.accounts.length > 0 && (
                                <div className="flex items-center justify-between" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.35rem' }}>
                                    <span>Balance as Mono last read it.</span>
                                    <button className="btn btn-ghost btn-sm" onClick={loadBanks}>Refresh</button>
                                </div>
                            )}
                        </Section>

                        {showMonoProfile && (
                            <Section title="Everything Mono holds (super admin)">
                                <MonoProfile userId={data.applicant.id} />
                            </Section>
                        )}

                        <Section title="Bike & plan">
                            {data.bike && (
                                <div className="flex items-center" style={{ gap: '0.75rem', marginBottom: '0.5rem' }}>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {data.bike.image && <img src={data.bike.image} alt={data.bike.name} style={{ width: 72, height: 54, objectFit: 'contain', background: 'var(--gray-50)', borderRadius: 8 }} />}
                                    <div><strong>{data.bike.name}</strong><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{data.bike.brand} · {formatNaira(data.bike.price)}</div></div>
                                </div>
                            )}
                            <Row k="Status" v={label(data.loan.status)} />
                            <Row k="Applied" v={date(data.loan.createdAt)} />
                            <Row k="Financed" v={formatNaira(data.loan.loanAmount)} />
                            <Row k="Plan" v={`${data.loan.tenure} months · ${data.loan.payments ?? '—'} payments`} />
                            <Row k="How often" v={(() => {
                                const d = data.loan.repaymentIntervalDays;
                                const extra = restDayNote(d, data.loan.repaymentDayOfWeek)
                                    ?? ((d === 7 || d === 14) && data.loan.repaymentDayOfWeek != null ? `on ${WEEKDAYS[data.loan.repaymentDayOfWeek]}s` : null);
                                return `${frequencyOf(d).label}${extra ? ` (${extra})` : ''}`;
                            })()} />
                            <Row k="Each payment" v={formatNaira(data.loan.installment)} />
                            {data.loan.savings && data.loan.savings.each > 0 && (
                                <>
                                    <Row k="Savings in each payment" v={`${formatNaira(data.loan.savings.each)} (to their locked savings)`} />
                                    <Row k="Savings over the plan" v={formatNaira(data.loan.savings.overPlan)} />
                                </>
                            )}
                            {data.loan.savings && <Row k="Saved so far (locked)" v={`${formatNaira(data.loan.savings.savedSoFar)}, released when the plan is finished`} />}
                            <Row k="Comprehensive insurance" v={formatNaira(data.loan.insurance)} />
                            <Row k="Total repayable" v={formatNaira(data.loan.totalRepayable)} />
                            {data.loan.rejectionReason && <Row k="Rejection reason" v={data.loan.rejectionReason} />}
                        </Section>

                        {['approved', 'active', 'defaulted', 'completed'].includes(data.loan.status) && (
                            <Section title="Payment calendar (as the customer sees it)">
                                <PaymentCalendar userId={data.applicant.id} loanId={data.loan.id} />
                            </Section>
                        )}

                        <Section title={`KYC · ${data.kyc.verified ? 'fully verified' : data.kyc.completed ? 'submitted, still checking' : 'incomplete'}`}>
                            {data.kyc.steps.map((s, i) => (
                                <Row key={s.label} k={`${i + 1}. ${s.label}`} v={<span className={`badge badge-${STATE[s.state]?.badge ?? 'default'}`}>{STATE[s.state]?.label ?? s.state}</span>} />
                            ))}
                            {data.faceCheck && <Row k="Face check" v={`${label(data.faceCheck.provider)}: ${data.faceCheck.status}${data.faceCheck.reason ? ` (${data.faceCheck.reason})` : ''}${data.faceCheck.ninLast4 ? ` · NIN ••${data.faceCheck.ninLast4}` : ''}`} />}
                            <Row k="BVN / NIN" v={`${data.applicant.bvnVerified ? 'BVN ✓' : 'BVN ✗'} · ${data.applicant.ninVerified ? 'NIN ✓' : 'NIN ✗'}`} />
                        </Section>

                        <Section title="Work">
                            <Row k="Type of work" v={data.applicant.workType || 'Not given'} />
                            <Row k="Operational area" v={data.applicant.workAreas.join(', ') || 'Not given'} />
                            {data.work.length === 0 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>No work details submitted.</div>}
                            {data.work.map((w, i) => (
                                <div key={i} style={{ marginBottom: '0.5rem' }}>
                                    <Row k={w.platform} v={`${label(w.status)} · started ${date(w.startedWorkingAt)}`} />
                                    {w.flags.length > 0 && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--danger)' }}>⚠ {w.flags.join('; ')}</div>}
                                    <div className="flex" style={{ gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.5rem' }}>
                                        {w.activityScreenshot && <DocThumb url={w.activityScreenshot} label="Activity screenshot" />}
                                        {w.profileScreenshot && <DocThumb url={w.profileScreenshot} label="Profile screenshot" />}
                                        {w.recording && <DocThumb url={w.recording} label="Screen recording" />}
                                    </div>
                                </div>
                            ))}
                        </Section>

                        <Section title="Documents">
                            {data.documents.length === 0 && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>No documents uploaded.</div>}
                            <div className="flex" style={{ gap: '0.9rem', flexWrap: 'wrap' }}>
                                {data.documents.map((d) => (
                                    <div key={d.id} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                        {d.url ? <DocThumb url={d.url} label={label(d.type)} /> : <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{label(d.type)}: unavailable</span>}
                                        <span className={`badge badge-${STATE[d.status]?.badge ?? 'default'}`} style={{ fontSize: 10 }}>{label(d.status)}</span>
                                    </div>
                                ))}
                            </div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-400)', marginTop: '0.5rem' }}>Click a picture to see it full size. Links last 10 minutes: reopen the details to refresh them.</div>
                        </Section>

                        <Section title="Guarantors & direct debit">
                            <GuarantorReview loanId={loanId} defaultOpen />
                        </Section>
                    </>
                )}
            </div>
        </div>
    );
}
