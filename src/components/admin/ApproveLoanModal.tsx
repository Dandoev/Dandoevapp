'use client';

import { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, ShieldCheck, Sparkles, X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';

type Hardware = { bikeSerialNumber: string; chassisNumber: string; batteryNumber1: string; batteryNumber2: string; chargerNumber: string; imeiNumber: string };
type Details = {
    loan: { id: string; tenure: number; totalRepayable: number; installment: number; payments: number | null; bikeId: string; hardware: Partial<Record<keyof Hardware, string | null>> };
    bike: { name: string; price: number } | null;
    applicant: { name: string; phone: string | null };
    blockers: string[];
};
type Unit = { id: string; chassisNumber: string; motorNumber: string | null; batterySerial: string | null };

const EMPTY: Hardware = { bikeSerialNumber: '', chassisNumber: '', batteryNumber1: '', batteryNumber2: '', chargerNumber: '', imeiNumber: '' };

/** "Approve BNPL Financing & Allocate Assets": eligibility, the bike allocated, notes, underwriter override. */
export default function ApproveLoanModal({ loanId, onClose, onApproved }: { loanId: string; onClose: () => void; onApproved: () => void }) {
    const [d, setD] = useState<Details | null>(null);
    const [hw, setHw] = useState<Hardware>(EMPTY);
    const [notes, setNotes] = useState('Application approved after credit review & KYC validation.');
    const [override, setOverride] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [units, setUnits] = useState<Unit[] | null>(null);
    const [issued, setIssued] = useState<{ viewUrl: string; number: string | null } | null>(null);

    useEffect(() => {
        fetch(`/api/admin/loans/${loanId}/details`, { credentials: 'same-origin' })
            .then(async (r) => { const j = await r.json(); if (!r.ok) throw new Error(j.error || 'Could not load the application.'); return j.data as Details; })
            .then((data) => {
                setD(data);
                const h = data.loan.hardware;
                setHw({ bikeSerialNumber: h.bikeSerialNumber ?? '', chassisNumber: h.chassisNumber ?? '', batteryNumber1: h.batteryNumber1 ?? '', batteryNumber2: h.batteryNumber2 ?? '', chargerNumber: h.chargerNumber ?? '', imeiNumber: h.imeiNumber ?? '' });
                return fetch(`/api/admin/bike-units?bikeId=${encodeURIComponent(data.loan.bikeId)}&status=in_stock`, { credentials: 'same-origin' });
            })
            .then(async (r) => { if (r && r.ok) setUnits(((await r.json()).data ?? []) as Unit[]); else setUnits([]); })
            .catch((e) => setError(e.message));
    }, [loanId]);

    const set = (k: keyof Hardware) => (e: React.ChangeEvent<HTMLInputElement>) => { setHw({ ...hw, [k]: e.target.value }); setError(null); };
    const autoAssign = () => {
        const u = units?.[0];
        if (!u) { setError('No bikes of this model are in the stock register. Type the numbers instead.'); return; }
        setHw({ ...hw, chassisNumber: u.chassisNumber, bikeSerialNumber: u.motorNumber || u.chassisNumber, batteryNumber1: u.batterySerial || hw.batteryNumber1 });
    };

    const blocked = !!d?.blockers.length && !override;
    // Required on the invoice: chassis, battery and charger (second battery and bike serial if any).
    const missing = !hw.chassisNumber.trim() || !hw.batteryNumber1.trim() || !hw.chargerNumber.trim();
    // Tracker IMEI is optional, but when entered it must be 15 digits.
    const badImei = hw.imeiNumber.trim() !== '' && !/^[0-9]{15}$/.test(hw.imeiNumber.trim());

    const approve = async () => {
        setBusy(true);
        setError(null);
        try {
            const res = await fetch(`/api/admin/loans/${loanId}`, {
                method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'approve', adminNotes: notes.trim() || undefined, override: override || undefined,
                    hardware: { ...hw, batteryNumber2: hw.batteryNumber2 || undefined, bikeSerialNumber: hw.bikeSerialNumber || undefined, imeiNumber: hw.imeiNumber || undefined },
                }),
            });
            const j = await res.json().catch(() => ({}));
            if (!res.ok) { setError(j.error || 'Could not approve this application.'); return; }
            // Approved: show the invoice that was issued (or let staff issue it again if that failed).
            if (j.invoice?.viewUrl) {
                const v = await fetch(`/api/admin/loans/${loanId}/invoice`, { credentials: 'same-origin' }).then((r) => r.json()).catch(() => null);
                setIssued({ viewUrl: j.invoice.viewUrl, number: v?.data?.number ?? null });
            } else {
                setIssued({ viewUrl: '', number: null });
            }
        } finally {
            setBusy(false);
        }
    };

    const field = (k: keyof Hardware, labelText: string, required: boolean, placeholder: string) => (
        <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' }}>{labelText}{required ? ' *' : ' (optional)'}</span>
            <input className="form-input" value={hw[k]} onChange={set(k)} placeholder={placeholder} />
        </label>
    );

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 100%)', maxHeight: '92vh', overflowY: 'auto', background: 'var(--white)', borderRadius: 'var(--radius-2xl)', padding: 'var(--space-6)' }}>
                <div className="flex items-start justify-between" style={{ marginBottom: '1rem', gap: '1rem' }}>
                    <div className="flex items-start" style={{ gap: '0.75rem' }}>
                        <CheckCircle2 size={28} color="var(--success)" style={{ flexShrink: 0, marginTop: 4 }} />
                        <div>
                            <h2 style={{ fontSize: 'var(--text-2xl)', fontWeight: 800, lineHeight: 1.2 }}>Approve BNPL Financing &amp; Allocate Assets</h2>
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
                            {issued.viewUrl ? 'The invoice is saved and the rider can see their copy in the app. Print one to sign at handover.' : 'Approved, but the invoice could not be issued. Use "Invoice" on the application card to issue it.'}
                        </p>
                        <div className="flex" style={{ gap: '0.75rem' }}>
                            <button className="btn btn-ghost" onClick={onApproved} style={{ flex: 1 }}>Done</button>
                            {issued.viewUrl && <a className="btn btn-primary" href={issued.viewUrl} target="_blank" rel="noreferrer" style={{ flex: 2 }}>Print invoice</a>}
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
                        <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', letterSpacing: '0.05em', marginBottom: '0.5rem' }}>ON THE INVOICE (FILLED IN FROM THE APPLICATION)</div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.75rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', padding: '0.875rem', marginBottom: '1.25rem' }}>
                            {[
                                ['Rider', d.applicant.name], ['Phone', d.applicant.phone ?? '—'], ['Bike', d.bike?.name ?? '—'],
                                ['Weekly payment', formatNaira(d.loan.installment)], ['Payments', `${d.loan.payments ?? '—'} over ${d.loan.tenure} months`], ['Total repayable', formatNaira(d.loan.totalRepayable)],
                            ].map(([k, v]) => (
                                <div key={k}><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{k}</div><div style={{ fontWeight: 700, color: 'var(--primary)' }}>{v}</div></div>
                            ))}
                        </div>

                        <div className="flex items-center justify-between" style={{ marginBottom: '0.75rem', gap: '0.5rem', flexWrap: 'wrap' }}>
                            <span className="flex items-center" style={{ gap: 6, fontWeight: 700, fontSize: 'var(--text-sm)', letterSpacing: '0.04em' }}><ShieldCheck size={16} color="var(--success)" /> PHYSICAL HARDWARE IDENTIFICATION</span>
                            <button className="btn btn-sm btn-outline" onClick={autoAssign} disabled={units === null}>
                                <Sparkles size={14} /> Auto-assign available unit{units?.length ? ` (${units.length})` : ''}
                            </button>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.75rem', marginBottom: '1rem' }}>
                            {field('chassisNumber', 'Chassis / frame number', true, 'e.g. 459505FKKO')}
                            {field('batteryNumber1', 'Battery number', true, 'e.g. BATT-48V20AH-0192')}
                            {field('chargerNumber', 'Charger number', true, 'e.g. CHG 594030')}
                            {field('batteryNumber2', 'Second battery number', false, 'only if there is one')}
                            {field('bikeSerialNumber', 'Bike serial number', false, 'e.g. DAN 2026-001')}
                            {field('imeiNumber', 'Tracker IMEI', false, '15 digits, e.g. 864893030123456')}
                        </div>
                        <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '1rem' }}>
                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' }}>Operational notes / dispatch instructions</span>
                            <textarea className="form-input" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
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
                            <button className="btn btn-primary" onClick={approve} disabled={busy || blocked || missing || badImei} style={{ flex: 2 }}>
                                {busy ? 'Approving…' : blocked ? 'Resolve the checks or tick the override' : missing ? 'Enter chassis, battery & charger' : badImei ? 'The IMEI is 15 digits' : 'Approve & issue invoice'}
                            </button>
                        </div>
                    </>
                )}
                {!issued && !d && error && <div className="alert alert-danger">{error}</div>}
            </div>
        </div>
    );
}
