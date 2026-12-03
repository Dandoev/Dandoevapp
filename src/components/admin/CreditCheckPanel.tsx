'use client';

import { useState } from 'react';

export interface CreditCheckView {
  id: string;
  status: 'link_started' | 'bank_linked' | 'processing' | 'completed' | 'failed';
  bankName: string | null;
  accountLast4: string | null;
  bureauCheck: boolean;
  canAfford: boolean | null;
  monthlyPayment: number | null;
  monthlyInflow?: number | null;
  term?: number | null;
  totalDebt: number | null;
  debtByInstitution: { institution: string; amountOwed: number }[];
  assessedFrom: string | null;
  assessedTo: string | null;
  message: string | null;
  completedAt: string | null;
}

const naira = (n: number) => `₦${Math.round(n).toLocaleString('en-NG')}`;
const month = (d: string | null) => (d ? new Date(d).toLocaleDateString('en-NG', { month: 'short', year: 'numeric' }) : '');

/**
 * Mono's affordability check on the applicant's bank account, shown on the
 * application. It informs the decision; it doesn't make it.
 */
export function CreditCheckPanel({ check, planMonthly, onChanged, showTitle = true, loanTenure }: {
  check: CreditCheckView | null;
  /** The application's plan length now; a check made for another length is flagged. */
  loanTenure?: number;
  /** False inside CreditChecksPanel, which has its own heading. */
  showTitle?: boolean;
  /** What this plan costs the customer per month, to compare with Mono's figure. */
  planMonthly: number;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);

  const box = (tone: 'success' | 'danger' | 'warning' | 'default', children: React.ReactNode) => (
    <div style={{
      border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem 1rem', marginBottom: '0.75rem',
      background: tone === 'success' ? 'rgba(34,197,94,0.06)' : tone === 'danger' ? 'rgba(239,68,68,0.06)' : tone === 'warning' ? 'rgba(245,158,11,0.06)' : 'var(--gray-50)',
      fontSize: 'var(--text-sm)',
    }}>{children}</div>
  );
  const title = showTitle ? <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 600, marginBottom: '0.25rem' }}>BANK AFFORDABILITY (MONO)</div> : null;

  const rerun = async (bureau: boolean) => {
    const cost = bureau ? 'This bank assessment and a credit-bureau check' : 'This bank assessment';
    if (!confirm(`${cost} will be billed by Mono. Run it again?`)) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/credit-checks/${check!.id}/rerun`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bureau }),
      });
      const json = await res.json().catch(() => ({}));
      alert(res.ok ? json.message : json.error || 'Could not rerun the check.');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  if (!check || check.status === 'link_started') {
    return box('default', <>{title}<span style={{ color: 'var(--gray-500)' }}>The applicant hasn&apos;t connected a bank account yet. The app asks them to do this after applying.</span></>);
  }
  const bank = check.bankName ? `${check.bankName}${check.accountLast4 ? ` ••${check.accountLast4}` : ''}` : 'Linked account';

  if (check.status === 'bank_linked' || check.status === 'processing') {
    return box('default', <>{title}{bank} connected. Waiting for Mono&apos;s assessment, which usually takes a few minutes.</>);
  }

  if (check.status === 'failed') {
    return box('warning', <>
      {title}
      <div>{bank}: the check didn&apos;t complete. {check.message}</div>
      <div className="flex gap-2" style={{ marginTop: '0.5rem' }}>
        <button className="btn btn-sm btn-outline" disabled={busy} onClick={() => rerun(false)}>Rerun on bank data only</button>
        <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => rerun(true)}>Rerun with credit bureau</button>
      </div>
    </>);
  }

  const above = check.monthlyPayment != null && planMonthly > check.monthlyPayment * 1.05;
  return box(check.canAfford ? 'success' : 'danger', <>
    {title}
    <div style={{ fontWeight: 700, fontSize: 'var(--text-base)' }}>
      {check.canAfford === true ? '✓ Can afford this plan' : check.canAfford === false ? '✗ May not afford this plan' : 'No verdict returned'}
    </div>
    <div style={{ color: 'var(--gray-600)', marginTop: '0.25rem' }}>
      {bank}{check.assessedFrom ? ` · ${month(check.assessedFrom)} – ${month(check.assessedTo)} assessed` : ''}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '0.75rem', marginTop: '0.75rem' }}>
      {check.monthlyInflow != null && (
        <div><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Paid in per month</div><div style={{ fontWeight: 600 }}>{naira(check.monthlyInflow)}</div></div>
      )}
      {check.monthlyPayment != null && (
        <div><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Mono&apos;s monthly payment</div><div style={{ fontWeight: 600 }}>{naira(check.monthlyPayment)}</div></div>
      )}
      <div><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>This plan, per month</div><div style={{ fontWeight: 600 }}>{naira(planMonthly)}</div></div>
      <div>
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Debt owed elsewhere</div>
        <div style={{ fontWeight: 600 }}>{check.bureauCheck ? (check.totalDebt != null ? naira(check.totalDebt) : 'None found') : 'Bureau not checked'}</div>
      </div>
    </div>
    {loanTenure != null && check.term != null && check.term !== loanTenure && (
      <div style={{ marginTop: '0.5rem', color: 'var(--warning, #B45309)' }}>
        Checked against the earlier {check.term}-month plan. The customer has changed plan since.
      </div>
    )}
    {above && (
      <div style={{ marginTop: '0.5rem', color: 'var(--warning, #B45309)' }}>
        This plan costs more each month than the amount Mono assessed, so their verdict may be generous.
      </div>
    )}
    {check.debtByInstitution.length > 0 && (
      <ul style={{ margin: '0.5rem 0 0', paddingLeft: '1.1rem', color: 'var(--gray-600)' }}>
        {check.debtByInstitution.map((d) => <li key={d.institution}>{d.institution}: {naira(d.amountOwed)}</li>)}
      </ul>
    )}
    {!check.bureauCheck && check.message && <div style={{ marginTop: '0.5rem', color: 'var(--gray-500)', fontSize: 'var(--text-xs)' }}>{check.message}. Assessed on bank transactions only.</div>}
  </>);
}

export type Affordability = 'needs_more_evidence' | 'passed' | 'exhausted' | null;

const AFFORDABILITY_BADGE: Record<string, { cls: string; text: string }> = {
  needs_more_evidence: { cls: 'badge-warning', text: 'Waiting for another bank account' },
  passed: { cls: 'badge-success', text: 'An account can afford the plan' },
  exhausted: { cls: 'badge-danger', text: 'No account can afford the plan' },
};

/**
 * Every bank account the applicant connected, with Mono's result for each,
 * and a way to ask them for another one.
 */
export function CreditChecksPanel({ loanId, loanStatus, checks, affordability, maxAccounts = 3, planMonthly, onChanged, loanTenure }: {
  loanId: string;
  loanTenure?: number;
  loanStatus: string;
  checks: CreditCheckView[];
  affordability: Affordability;
  maxAccounts?: number;
  planMonthly: number;
  onChanged: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const completed = checks.filter((c) => c.status === 'completed');
  const passing = completed.filter((c) => c.canAfford === true).length;
  const open = loanStatus === 'pending' || loanStatus === 'under_review';
  const canAsk = open && completed.length < maxAccounts && affordability !== 'needs_more_evidence';
  const badge = affordability ? AFFORDABILITY_BADGE[affordability] : null;

  const ask = async () => {
    if (!confirm('Ask the customer to connect another bank account? They will get a notification.')) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/loans/${loanId}/request-bank-account`, { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      alert(res.ok ? json.message : json.error || 'Could not send the request.');
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ marginBottom: '0.75rem' }}>
      <div className="flex items-center gap-2" style={{ flexWrap: 'wrap', marginBottom: '0.5rem' }}>
        <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', fontWeight: 600 }}>
          BANK AFFORDABILITY (MONO){completed.length ? ` · ${passing} of ${completed.length} account${completed.length === 1 ? '' : 's'} can afford` : ''}
        </span>
        {badge && <span className={`badge ${badge.cls}`}>{badge.text}</span>}
        {canAsk && (
          <button className="btn btn-sm btn-ghost" style={{ marginLeft: 'auto' }} disabled={busy} onClick={ask}>Ask for another bank account</button>
        )}
      </div>
      {checks.length === 0
        ? <CreditCheckPanel check={null} planMonthly={planMonthly} onChanged={onChanged} showTitle={false} />
        : checks.map((c) => <CreditCheckPanel key={c.id} check={c} planMonthly={planMonthly} onChanged={onChanged} showTitle={false} loanTenure={loanTenure} />)}
    </div>
  );
}
