'use client';

import { useEffect, useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { formatNaira } from '@/lib/utils';
import { WEEKDAYS, frequencyOf, restDayNote } from '@/lib/loan-terms';
import type { CalendarStatus, PaymentCalendar as Data } from '@/lib/repayment-calendar';
import UserAvatar from './UserAvatar';

/** Colours and words for each day (the customer's app uses the same ones). */
const LOOK: Record<CalendarStatus, { label: string; bg: string; fg: string; border?: string }> = {
  paid: { label: 'Paid on time', bg: '#16a34a', fg: '#fff' },
  paid_late: { label: 'Paid late', bg: '#f59e0b', fg: '#fff' },
  part_paid: { label: 'Part paid', bg: '#fef3c7', fg: '#92400e', border: '#f59e0b' },
  missed: { label: 'Missed', bg: '#dc2626', fg: '#fff' },
  due: { label: 'Due today', bg: 'transparent', fg: 'var(--primary)', border: 'var(--primary)' },
  upcoming: { label: 'Coming up', bg: 'transparent', fg: 'var(--gray-700)', border: 'var(--gray-300)' },
};

const LOAN_STATUS: Record<string, string> = { active: 'Running', defaulted: 'In default', completed: 'Paid off', approved: 'Approved, waiting for the bike', under_review: 'Under review', pending: 'Applied' };

const monthKey = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const nice = (ymd: string) => new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });

/**
 * A customer's payments on a month calendar, exactly as their app shows them:
 * paid on time, paid late, part paid, missed, due today and coming up.
 * userId "me": the signed-in customer's own calendar (their account page on the website).
 */
export default function PaymentCalendar({ userId, loanId }: { userId: string; loanId?: string }) {
  const [month, setMonth] = useState<string | null>(null);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [picked, setPicked] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const qs = new URLSearchParams({ ...(month ? { month } : {}), ...(loanId ? { loanId } : {}) });
    fetch(userId === 'me' ? `/api/repayments/calendar?${qs}` : `/api/admin/users/${userId}/payment-calendar?${qs}`, { credentials: 'same-origin' })
      .then(async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || 'Could not load the calendar.'); return j.data as Data; })
      .then((d) => { if (live) { setData(d); setError(null); } })
      .catch((e) => { if (live) setError(e.message); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [userId, loanId, month]);

  const byDay = useMemo(() => new Map((data?.days ?? []).map((d) => [Number(d.date.slice(8, 10)), d])), [data]);

  if (!data) return <div style={{ padding: '1rem', color: error ? 'var(--danger, #dc2626)' : 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>{error ?? 'Loading the payment calendar…'}</div>;
  if (!data.loan) return <div style={{ padding: '1rem', color: 'var(--gray-500)', fontSize: 'var(--text-sm)' }}>No payment plan with a schedule yet.</div>;

  const [y, m] = data.month.split('-').map(Number);
  const first = new Date(y, m - 1, 1);
  const daysInMonth = new Date(y, m, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // Monday first, as in the app
  const cells: (number | null)[] = [...Array(lead).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7) cells.push(null);
  const canPrev = !!data.firstDay && data.month > data.firstDay.slice(0, 7);
  const canNext = !!data.lastDay && data.month < data.lastDay.slice(0, 7);
  const shift = (n: number) => { setLoading(true); setPicked(null); setMonth(monthKey(new Date(y, m - 1 + n, 1))); };
  const todayKey = new Date().toLocaleDateString('en-CA', { timeZone: 'Africa/Lagos' });
  const s = data.summary;
  const pickedDay = picked ? data.days.find((d) => d.date === picked) : null;
  const rest = data.loan.restDay;
  const freq = frequencyOf(data.loan.repaymentIntervalDays).label;
  const note = restDayNote(data.loan.repaymentIntervalDays, rest);

  return (
    <div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem', marginBottom: '0.75rem', fontSize: 'var(--text-xs)' }}>
        <span className={`badge ${data.loan.status === 'defaulted' ? 'badge-danger' : data.loan.status === 'completed' ? 'badge-success' : 'badge-info'}`}>{LOAN_STATUS[data.loan.status] ?? data.loan.status}</span>
        <span className="badge badge-default">{freq}{note ? ` · ${note}` : ''}</span>
        {!data.loan.started && <span className="badge badge-warning">Dates are provisional until the customer receives the bike</span>}
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: '0.5rem', marginBottom: '1rem' }}>
        {[
          ['Paid on time', s.paid, LOOK.paid.bg],
          ['Paid late', s.paidLate, LOOK.paid_late.bg],
          ['Missed', s.missed, LOOK.missed.bg],
          ['Part paid', s.partPaid, LOOK.part_paid.border!],
          ['Coming up', s.upcoming, 'var(--gray-400)'],
        ].map(([label, n, color]) => (
          <div key={label as string} className="card" style={{ padding: '0.6rem 0.75rem' }}>
            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ width: 8, height: 8, borderRadius: 4, background: color as string }} />{label}</div>
            <div style={{ fontWeight: 800, fontSize: 'var(--text-lg)' }}>{n as number}<span style={{ fontWeight: 400, fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}> / {s.total}</span></div>
          </div>
        ))}
      </div>

      <div className="card" style={{ padding: '1rem', maxWidth: 460 }}>
        <div className="flex items-center" style={{ marginBottom: '0.5rem' }}>
          <strong style={{ flex: 1 }}>{first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}{loading ? ' …' : ''}</strong>
          <button className="btn btn-ghost btn-sm" disabled={!canPrev} onClick={() => shift(-1)} aria-label="Previous month"><ChevronLeft size={16} /></button>
          <button className="btn btn-ghost btn-sm" disabled={!canNext} onClick={() => shift(1)} aria-label="Next month"><ChevronRight size={16} /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', textAlign: 'center', fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: 4 }}>
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((w, i) => <div key={i}>{w}</div>)}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', rowGap: 4 }}>
          {cells.map((d, i) => {
            if (!d) return <div key={i} />;
            const item = byDay.get(d);
            const ymd = `${data.month}-${String(d).padStart(2, '0')}`;
            const look = item ? LOOK[item.status] : null;
            const isRest = rest !== null && new Date(y, m - 1, d).getDay() === rest;
            const isToday = ymd === todayKey;
            return (
              <div key={i} style={{ display: 'grid', placeItems: 'center' }}>
                <button type="button" disabled={!item} onClick={() => setPicked(item ? ymd : null)}
                  title={item ? `${look!.label}: ${formatNaira(item.amount)}${item.paidOn ? `, paid ${nice(item.paidOn)}` : ''}` : isRest ? `${WEEKDAYS[rest!]}: no payment` : undefined}
                  style={{
                    width: 36, height: 36, borderRadius: 18, fontSize: 13, fontWeight: item ? 700 : 400, fontVariantNumeric: 'tabular-nums',
                    background: look?.bg ?? 'transparent', color: look?.fg ?? (isRest ? 'var(--gray-300)' : 'var(--gray-500)'),
                    border: look?.border ? `1.5px solid ${look.border}` : isToday ? '1.5px solid var(--primary)' : '1px solid transparent',
                    outline: picked === ymd ? '2px solid var(--gray-800)' : 'none', outlineOffset: 1, cursor: item ? 'pointer' : 'default',
                  }}>{d}</button>
              </div>
            );
          })}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem', marginTop: '0.75rem', fontSize: 'var(--text-xs)', color: 'var(--gray-600)', justifyContent: 'center' }}>
          {(Object.keys(LOOK) as CalendarStatus[]).map((k) => (
            <span key={k} style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <span style={{ width: 10, height: 10, borderRadius: 5, background: LOOK[k].bg === 'transparent' ? 'var(--white)' : LOOK[k].bg, border: LOOK[k].border ? `1.5px solid ${LOOK[k].border}` : 'none' }} />{LOOK[k].label}
            </span>
          ))}
        </div>
      </div>

      {pickedDay && (
        <div className="card" style={{ padding: '0.75rem 1rem', marginTop: '0.75rem', maxWidth: 460, fontSize: 'var(--text-sm)' }}>
          <div className="flex items-center" style={{ marginBottom: 4 }}>
            <strong style={{ flex: 1 }}>Payment {pickedDay.installmentNumber} of {s.total} · {nice(pickedDay.date)}</strong>
            <button className="btn btn-ghost btn-sm" onClick={() => setPicked(null)} aria-label="Close"><X size={14} /></button>
          </div>
          <div>{LOOK[pickedDay.status].label} · due {formatNaira(pickedDay.amount)}{pickedDay.amountPaid > 0 ? ` · paid ${formatNaira(pickedDay.amountPaid)}` : ''}</div>
          {pickedDay.paidOn && <div style={{ color: 'var(--gray-600)' }}>Paid on {nice(pickedDay.paidOn)}</div>}
          {pickedDay.lateFee > 0 && <div style={{ color: 'var(--gray-600)' }}>Late fee {formatNaira(pickedDay.lateFee)}</div>}
        </div>
      )}
    </div>
  );
}

/** Users → Payments: the calendar in a side panel. */
export function PaymentCalendarDrawer({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  return (
    <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 60, display: 'flex', justifyContent: 'flex-end' }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: 'min(620px, 100%)', height: '100%', overflowY: 'auto', background: 'var(--white)', padding: 'var(--space-6)', boxShadow: '-8px 0 30px rgba(0,0,0,0.12)' }}>
        <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
          <div>
            <h2 className="flex items-center" style={{ gap: 10, fontSize: 'var(--text-xl)', fontWeight: 800 }}><UserAvatar userId={userId} name={name} size={40} />{name || 'Customer'}</h2>
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginTop: 4 }}>Payment calendar: the same days the customer sees in their app.</div>
          </div>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </div>
        <PaymentCalendar userId={userId} />
      </div>
    </div>
  );
}
