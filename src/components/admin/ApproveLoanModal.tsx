'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, CalendarClock, CheckCircle2, X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Details = {
    loan: { id: string; tenure: number; totalRepayable: number; installment: number; payments: number | null; bikeId: string };
    bike: { name: string; price: number } | null;
    applicant: { name: string; phone: string | null };
    blockers: string[];
};

/** Lagos is UTC+1 all year: turn a date + time typed in Lagos into an ISO time. */
const lagosIso = (date: string, time: string) => new Date(`${date}T${time}:00+01:00`).toISOString();
/** Tomorrow's date in Lagos (YYYY-MM-DD). */
const tomorrowLagos = () => new Date(Date.now() + 60 * 60_000 + 24 * 3600_000).toISOString().slice(0, 10);
const PLACE_KEY = 'dandoev.pickupPlace';

/**
 * Approve an application and book the pickup: the rider is told to come on that date.
 * The bike itself is assigned on the day (Hand over bike → Assign bike), in front of the rider.
 */
export default function ApproveLoanModal({ loanId, onClose, onApproved }: { loanId: string; onClose: () => void; onApproved: () => void }) {
    const [d, setD] = useState<Details | null>(null);
    const [date, setDate] = useState(tomorrowLagos());
    const [time, setTime] = useState('10:00');
    const [place, setPlace] = useState(() => (typeof window !== 'undefined' ? localStorage.getItem(PLACE_KEY) ?? '' : ''));
    const [pickupNote, setPickupNote] = useState('');
    const [notes, setNotes] = useState('Application approved after credit review & KYC validation.');
    const [override, setOverride] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [issued, setIssued] = useState<{ viewUrl: string; number: string | null; when: string } | null>(null);

    useEffect(() => {
        fetch(`/api/admin/loans/${loanId}/details`, { credentials: 'same-origin' })
            .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load the application.'); return j.data as Details; })
            .then(setD)
            .catch((e) => setError(e.message));
    }, [loanId]);

    const blocked = !!d?.blockers.length && !override;
    const at = date && time ? lagosIso(date, time) : '';
    const past = !!at && Date.parse(at) < Date.now();
    const whenText = at ? new Date(at).toLocaleString('en-NG', { weekday: 'long', day: 'numeric', month: 'long', hour: 'numeric', minute: '2-digit', timeZone: 'Africa/Lagos' }) : '';

    const approve = async () => {
        setBusy(true);
        setError(null);
        try {
            if (place.trim()) localStorage.setItem(PLACE_KEY, place.trim());
            const res = await fetch(`/api/admin/loans/${loanId}`, {
                method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'approve', adminNotes: notes.trim() || undefined, override: override || undefined,
                    pickup: { at, place: place.trim() || undefined, note: pickupNote.trim() || undefined },
                }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) { setError(j.error || 'Could not approve this application.'); return; }
            if (j.invoice?.viewUrl) {
                const v = await fetch(`/api/admin/loans/${loanId}/invoice`, { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
                setIssued({ viewUrl: j.invoice.viewUrl, number: v?.data?.number ?? null, when: whenText });
            } else {
                setIssued({ viewUrl: '', number: null, when: whenText });
            }
        } finally {
            setBusy(false);
        }
    };

    const label = { fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' } as const;

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1rem', gap: '1rem' }}>
                    <div className="flex items-start" style={{ gap: '0.75rem' }}>
                        <CheckCircle2 size={28} color="var(--success)" style={{ flexShrink: 0, marginTop: 4 }} />
                        <div>
                            <h2 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, lineHeight: 1.2 }}>Approve &amp; book pickup</h2>
                            <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>Application #{loanId.slice(0, 8)}{d ? ` · ${d.applicant.name}` : ''}</div>
                        </div>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
                </div>

                {issued && (
                    <div style={{ textAlign: 'center', padding: '1rem 0' }}>
                        <CheckCircle2 size={44} color="var(--success)" style={{ margin: '0 auto 0.75rem' }} />
                        <h3 style={{ fontWeight: 800, fontSize: 'var(--text-xl)' }}>Approved{issued.number ? ` · ${issued.number}` : ''}</h3>
                        <p style={{ color: 'var(--gray-600)', margin: '0.5rem 0 1.25rem', fontSize: 'var(--text-sm)' }}>
                            {d?.applicant.name ?? 'The rider'} has been told to come on <strong>{issued.when}</strong>. On the day, open <strong>Assign bike &amp; hand over</strong> on the application: enter the bike&apos;s numbers in front of them, then show the QR code for them to scan.
                            {!issued.viewUrl && ' The invoice could not be issued: use "Invoice" on the application card.'}
                        </p>
                        <div className="flex" style={{ gap: '0.75rem' }}>
                            <button className="btn btn-primary" onClick={onApproved} style={{ flex: 1 }}>Done</button>
                        </div>
                    </div>
                )}
                {!issued && !d && !error && <div style={{ color: 'var(--gray-500)' }}>Loading…</div>}
                {!issued && d && d.blockers.length > 0 && (
                    <div className="alert alert-danger" style={{ display: 'flex', gap: 8, marginBottom: '1rem' }}>
                        <AlertCircle size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                        <span>Loan is not eligible for approval: {d.blockers.join('; ')}</span>
                    </div>
                )}
                {!issued && d && (
                    <>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', padding: '0.875rem', marginBottom: '1.25rem' }}>
                            {[
                                ['Rider', d.applicant.name], ['Phone', d.applicant.phone ?? '—'], ['Bike', d.bike?.name ?? '—'],
                                ['Weekly payment', formatNaira(d.loan.installment)], ['Payments', `${d.loan.payments ?? '—'} over ${d.loan.tenure} months`], ['Total repayable', formatNaira(d.loan.totalRepayable)],
                            ].map(([k, v]) => (
                                <div key={k}><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{k}</div><div style={{ fontWeight: 700, color: 'var(--primary)' }}>{v}</div></div>
                            ))}
                        </div>

                        <div className="flex items-center" style={{ gap: 6, fontWeight: 700, fontSize: 'var(--text-sm)', letterSpacing: '0.04em', marginBottom: '0.75rem' }}>
                            <CalendarClock size={16} color="var(--primary)" /> PICKUP APPOINTMENT
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <span style={label}>Date *</span>
                                <input className="form-input" type="date" value={date} min={new Date(Date.now() + 3600_000).toISOString().slice(0, 10)} onChange={(e) => setDate(e.target.value)} />
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                <span style={label}>Time (Lagos) *</span>
                                <input className="form-input" type="time" step={900} value={time} onChange={(e) => setTime(e.target.value)} />
                            </label>
                        </div>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                            <span style={label}>Where (optional)</span>
                            <input className="form-input" value={place} maxLength={200} onChange={(e) => setPlace(e.target.value)} placeholder="e.g. DandoEv office, 12 Allen Avenue, Ikeja" />
                        </label>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                            <span style={label}>Message to the rider (optional)</span>
                            <input className="form-input" value={pickupNote} maxLength={300} onChange={(e) => setPickupNote(e.target.value)} placeholder="e.g. Bring your NIN slip and your phone with the DandoEV app." />
                        </label>
                        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                            {whenText && <>The rider is told by push and email: &ldquo;Please come on {whenText}{place.trim() ? ` at ${place.trim()}` : ''} to pick up your bike.&rdquo; </>}
                            The bike is assigned (chassis, batteries, IMEI…) on the day, in front of them.
                        </div>

                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '1rem' }}>
                            <span style={label}>Internal notes</span>
                            <textarea className="form-input" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
                        </label>
                        {d.blockers.length > 0 && (
                            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start', background: 'var(--warning-bg)', padding: '0.75rem', borderRadius: 'var(--radius-lg)', marginBottom: '1rem', cursor: 'pointer' }}>
                                <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} style={{ marginTop: 3, width: 18, height: 18 }} />
                                <span style={{ fontSize: 'var(--text-sm)' }}>
                                    <strong>Underwriter manual verification override</strong><br />
                                    I confirm the applicant&apos;s identity (NIN), courier earnings dashboard and guarantor details have been validated by credit operations. This is recorded in the audit log.
                                </span>
                            </label>
                        )}
                        {error && <div className="alert alert-danger" style={{ marginBottom: '1rem' }}>{error}</div>}
                        <div className="flex" style={{ gap: '0.75rem' }}>
                            <button className="btn btn-ghost" onClick={onClose} style={{ flex: 1 }}>Cancel</button>
                            <button className="btn btn-primary" onClick={approve} disabled={busy || blocked || !at || past} style={{ flex: 2 }}>
                                {busy ? 'Approving…' : blocked ? 'Resolve the checks or tick the override' : past ? 'Pick a time in the future' : 'Approve & tell the rider'}
                            </button>
                        </div>
                    </>
                )}
                {!issued && !d && error && <div className="alert alert-danger">{error}</div>}
            </div>
        </div>
    );
}
