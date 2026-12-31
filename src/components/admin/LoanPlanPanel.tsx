'use client';

import { useState } from 'react';
import HandoverModal from './HandoverModal';

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;

interface Offer {
  tenure: number;
  interestRate: number;
  installmentAmount: number;
  numberOfInstallments: number;
  totalRepayable: number;
  note: string | null;
  offeredAt: string;
}

interface PlanData {
  offer: Offer | null;
  planChanges: number;
  planChangedAt: string | null;
  recommendations: {
    budgetMonthly: number | null;
    currentMonthlyCost: number;
    sameBike: { tenure: number; installmentAmount: number; numberOfInstallments: number; monthlyCost: number; fits: boolean }[];
    otherBikes: { bikeId: string; name: string; tenure: number; installmentAmount: number }[];
  } | null;
}

const box = { border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem 1rem', marginBottom: '0.75rem', fontSize: 'var(--text-sm)' } as const;
const heading = { fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 600, marginBottom: '0.25rem' } as const;

/**
 * The payment plan on an application:
 *  - before a decision: the system's suggestions, and a plan staff can offer the customer
 *    (they accept it in the app; staff then approve as usual)
 *  - once approved: when repayments start (the day the customer receives the bike)
 */
export default function LoanPlanPanel({ loan, onChanged }: {
  loan: { id: string; status: string; tenure: number; interestRate?: unknown; disbursedAt?: string | null; planChanges?: number; planChangedAt?: string | null; offerAccepted?: { at: string; details: string | null } | null };
  onChanged: () => void;
}) {
  const [data, setData] = useState<PlanData | null>(null);
  const [openForm, setOpenForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tenure, setTenure] = useState(String(loan.tenure));
  const [rate, setRate] = useState(String(Number(loan.interestRate ?? 0)));
  const [note, setNote] = useState('');

  const isOpen = loan.status === 'pending' || loan.status === 'under_review';

  const load = async () => {
    const res = await fetch(`/api/admin/loans/${loan.id}/plan-offer`);
    const json = await res.json().catch(() => ({}));
    if (res.ok) setData(json.data);
    else alert(json.error || 'Could not load the plan.');
  };

  const call = async (method: 'POST' | 'DELETE', body?: unknown) => {
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/loans/${loan.id}/plan-offer`, {
        method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined,
      });
      const json = await res.json().catch(() => ({}));
      alert(res.ok ? json.message : json.error || 'Something went wrong.');
      if (res.ok) { await load(); onChanged(); }
    } finally {
      setBusy(false);
    }
  };

  const [handover, setHandover] = useState(false);

  const markReceived = async () => {
    if (!confirm('Mark the bike as received without the rider confirming in the app? Use this only if their phone isn’t available. Their first payment becomes due today.')) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/loans/${loan.id}/bike-received`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      alert(res.ok ? json.message : json.error || 'Could not start repayments.');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  // ---- After approval: repayments start on receipt of the bike ----
  if (loan.status === 'approved' || loan.status === 'active') {
    return (
      <div style={{ ...box, background: 'var(--gray-50)' }}>
        <div style={heading}>BIKE HANDOVER &amp; REPAYMENTS</div>
        {loan.disbursedAt
          ? (
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <span style={{ flex: 1 }}>Bike handed over and payments started {new Date(loan.disbursedAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric' })}.</span>
              <button className="btn btn-sm btn-ghost" onClick={() => setHandover(true)}>Handover record</button>
            </div>
          )
          : (
            <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
              <span style={{ flex: 1 }}>On the pickup day: unbox the bike with the rider, assign it (enter its numbers), then they scan the QR code in their app to confirm. Payments start that day.</span>
              <button className="btn btn-sm btn-primary" disabled={busy} onClick={() => setHandover(true)}>Assign bike &amp; hand over</button>
              <button className="btn btn-sm btn-ghost" disabled={busy} onClick={markReceived} title="Without the rider's confirmation">Mark received without app</button>
            </div>
          )}
        {handover && <HandoverModal loanId={loan.id} onClose={() => setHandover(false)} onDone={onChanged} />}
      </div>
    );
  }
  if (!isOpen) return null;

  // The customer accepted a plan staff offered: say so first, it's what staff act on next.
  const acceptedNote = loan.offerAccepted ? (
    <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid var(--success)', borderRadius: 'var(--radius-md)', padding: '0.5rem 0.75rem', marginBottom: '0.5rem', color: 'var(--gray-700)' }}>
      <strong style={{ color: 'var(--success)' }}>✓ The customer accepted your plan</strong> on {new Date(loan.offerAccepted.at).toLocaleString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' })}.
      {loan.offerAccepted.details ? <> {(() => {
        // "Customer accepted the plan staff offered: kept the 18-month plan, …." → "Kept the 18-month plan, …"
        // (older entries: "Customer moved from a 12-month to a 18-month plan (staff offer): …").
        const t = loan.offerAccepted.details
          .replace(/^Customer accepted the plan staff offered:\s*/, '')
          .replace(/^Customer moved /, 'moved ')
          .replace(/ \(staff offer\)/, '')
          .replace(/^from /, 'moved from ')
          // Older entries said "from a 18-month to a 18-month plan" when only the rate changed.
          .replace(/moved from an? (\d+)-month to an? \1-month plan/, 'kept the $1-month plan')
          .replace(/\.$/, '');
        return t.charAt(0).toUpperCase() + t.slice(1);
      })()}.</> : null}
      {' '}It&apos;s now their plan; approve the application with the bike&apos;s numbers.
    </div>
  ) : null;

  // ---- Before a decision ----
  if (!data) {
    return (
      <div style={box}>
        {acceptedNote}
        <div className="flex items-center gap-2">
          <span style={{ ...heading, marginBottom: 0, flex: 1 }}>
            PAYMENT PLAN{loan.planChanges ? ` · changed by the customer ${loan.planChanges}×` : ''}
          </span>
          <button className="btn btn-sm btn-ghost" onClick={load}>Suggestions & set plan</button>
        </div>
      </div>
    );
  }

  const rec = data.recommendations;
  return (
    <div style={box}>
      <div style={heading}>PAYMENT PLAN</div>
      {acceptedNote}
      {rec && (
        <div style={{ color: 'var(--gray-600)', marginBottom: '0.5rem' }}>
          This plan costs about {naira(rec.currentMonthlyCost)} a month.{' '}
          {rec.budgetMonthly != null
            ? <>From their bank inflow, plans up to {naira(rec.budgetMonthly)} a month fit (Loan & Charges Settings limit).</>
            : <>No bank inflow from Mono yet, so suggestions aren&apos;t checked against income.</>}
        </div>
      )}
      {rec && (rec.sameBike.length > 0 || rec.otherBikes.length > 0) ? (
        <ul style={{ margin: '0 0 0.5rem', paddingLeft: '1.1rem' }}>
          {rec.sameBike.map((p) => (
            <li key={p.tenure}>
              {p.tenure} months: {naira(p.installmentAmount)} per payment ({naira(p.monthlyCost)} / month){p.fits ? ' ✓ fits' : ''}
              {' '}<button className="btn btn-sm btn-ghost" onClick={() => { setTenure(String(p.tenure)); setOpenForm(true); }}>Offer this</button>
            </li>
          ))}
          {rec.otherBikes.map((b) => <li key={b.bikeId}>{b.name}: {naira(b.installmentAmount)} per payment over {b.tenure} months (new application)</li>)}
        </ul>
      ) : rec ? <div style={{ color: 'var(--gray-500)', marginBottom: '0.5rem' }}>No plan on offer fits. You can set one below.</div> : null}

      {data.offer && (
        <div style={{ background: 'rgba(59,130,246,0.06)', borderRadius: 'var(--radius-md)', padding: '0.5rem 0.75rem', marginBottom: '0.5rem' }}>
          Offered {new Date(data.offer.offeredAt).toLocaleDateString('en-NG')}: {data.offer.tenure} months at {data.offer.interestRate}% a month,
          {' '}{naira(data.offer.installmentAmount)} × {data.offer.numberOfInstallments} = {naira(data.offer.totalRepayable)}. Waiting for the customer to accept.
          {' '}<button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => call('DELETE')}>Withdraw</button>
        </div>
      )}

      {openForm ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0.5rem', alignItems: 'end' }}>
          <label><span className="form-label">Months</span>
            <input className="form-input" type="number" min={1} max={36} value={tenure} onChange={(e) => setTenure(e.target.value)} /></label>
          <label><span className="form-label">Interest (% a month)</span>
            <input className="form-input" type="number" min={0} max={20} step="0.1" value={rate} onChange={(e) => setRate(e.target.value)} /></label>
          <label style={{ gridColumn: '1 / -1' }}><span className="form-label">Note to the customer (optional)</span>
            <input className="form-input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. A longer plan keeps your weekly payment lower." /></label>
          <div className="flex gap-2">
            <button className="btn btn-sm btn-primary" disabled={busy}
              onClick={() => call('POST', { tenure: Number(tenure), interestRate: Number(rate), note: note || undefined })}>Offer plan</button>
            <button className="btn btn-sm btn-ghost" onClick={() => setOpenForm(false)}>Cancel</button>
          </div>
        </div>
      ) : (
        <button className="btn btn-sm btn-outline" onClick={() => setOpenForm(true)}>Set a payment plan</button>
      )}
      <div style={{ color: 'var(--gray-500)', fontSize: 'var(--text-xs)', marginTop: '0.5rem' }}>
        The customer accepts the plan in the app. It becomes their plan straight away (no new Mono check), you&apos;re told by email and on this card, and you approve as usual.
      </div>
    </div>
  );
}
