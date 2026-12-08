'use client';

import { useCallback, useEffect, useState } from 'react';

type Schedule = { enabled: boolean; time: string };
type LastRun = {
    date: string; trigger: 'schedule' | 'manual'; startedAt: string; finishedAt?: string; ok?: boolean; error?: string;
    result?: { collection?: { successCount?: number; failCount?: number }; overdue?: number; reminders?: number };
};
type Data = { schedule: Schedule; lastRun: LastRun | null; now: { date: string; time: string }; schedulerReady: boolean };

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });

/** Admin → Loan Settings: the time of day payments are collected (Lagos time), and the last run. */
export default function CollectionSchedule({ canEdit }: { canEdit: boolean }) {
    const [data, setData] = useState<Data | null>(null);
    const [form, setForm] = useState<Schedule | null>(null);
    const [busy, setBusy] = useState<'' | 'save' | 'run'>('');
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

    const load = useCallback(async () => {
        const res = await fetch('/api/admin/system/schedule', { credentials: 'same-origin' });
        if (!res.ok) return;
        const d: Data = await res.json();
        setData(d);
        setForm(d.schedule);
    }, []);

    useEffect(() => {
        let live = true;
        fetch('/api/admin/system/schedule', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : null))
            .then((d: Data | null) => { if (live && d) { setData(d); setForm(d.schedule); } })
            .catch(() => {});
        return () => { live = false; };
    }, []);

    if (!data || !form) return null;
    const changed = form.enabled !== data.schedule.enabled || form.time !== data.schedule.time;

    const save = async () => {
        setBusy('save'); setMessage(null);
        const res = await fetch('/api/admin/system/schedule', {
            method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
        });
        const body = await res.json().catch(() => ({}));
        setBusy('');
        setMessage(res.ok ? { ok: true, text: form.enabled ? `Saved. Payments are collected every day at ${form.time}.` : 'Saved. Automatic collection is off.' } : { ok: false, text: body.error || 'Could not save.' });
        if (res.ok) load();
    };

    const runNow = async () => {
        if (!confirm('Collect payments now? This charges every payment due today or earlier, adds overdue fees and sends reminders. It counts as today’s run.')) return;
        setBusy('run'); setMessage(null);
        const res = await fetch('/api/admin/system/sweep', { method: 'POST', credentials: 'same-origin' });
        const body = await res.json().catch(() => ({}));
        setBusy('');
        setMessage(res.ok ? { ok: true, text: 'Done. See the last run below.' } : { ok: false, text: body.error || 'The run failed.' });
        load();
    };

    const last = data.lastRun;
    const c = last?.result?.collection;
    const ranToday = last?.date === data.now.date && last.ok;

    return (
        <div className="card card-elevated" style={{ padding: '1.5rem', marginBottom: '1rem' }}>
            <h3 style={{ fontWeight: 700, marginBottom: '0.25rem' }}>Collection time</h3>
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)', marginBottom: '1rem' }}>
                Every day at this time (Lagos), riders are charged for payments due that day or earlier: wallet first, then their debit mandate or card.
                Payments missed then are tried again at the same time the next day, up to the number of tries under &ldquo;Late payments and limits&rdquo;.
                Savings, overdue fees and tomorrow&apos;s reminders run at the same time.
            </p>

            {!data.schedulerReady && (
                <div className="alert alert-warning" style={{ fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                    The automatic run isn&apos;t connected yet: <strong>CRON_SECRET</strong> must be set in Admin → Integrations → Scheduled collection (16+ characters) and the same value in GitHub. Until then use &ldquo;Collect now&rdquo;.
                </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '1rem', alignItems: 'flex-end' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 'var(--text-sm)', fontWeight: 600 }}>
                    <input type="checkbox" checked={form.enabled} disabled={!canEdit || !!busy} onChange={e => setForm({ ...form, enabled: e.target.checked })} />
                    Collect automatically every day
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                    <span className="form-label">Time (Lagos)</span>
                    <input className="form-input" type="time" step={60} value={form.time} disabled={!canEdit || !form.enabled || !!busy}
                        onChange={e => setForm({ ...form, time: e.target.value })} style={{ width: 140 }} />
                </label>
                {canEdit && (
                    <>
                        <button className="btn btn-primary btn-sm" disabled={!changed || !!busy} onClick={save}>{busy === 'save' ? 'Saving…' : 'Save time'}</button>
                        <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={runNow}>{busy === 'run' ? 'Collecting…' : 'Collect now'}</button>
                    </>
                )}
            </div>
            <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: 6 }}>
                Starts within about 10 minutes of the set time. Changing the time takes effect from the next run{ranToday ? ' (today’s has already happened)' : ''}.
            </span>

            {message && <div className={`alert ${message.ok ? 'alert-success' : 'alert-error'}`} style={{ fontSize: 'var(--text-sm)', marginTop: '0.75rem' }}>{message.text}</div>}

            <div style={{ marginTop: '1rem', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>
                <strong>Last run: </strong>
                {!last ? 'none yet.' : (
                    <>
                        {when(last.startedAt)} ({last.trigger === 'manual' ? 'by hand' : 'automatic'}){' · '}
                        {!last.finishedAt ? 'still running or stopped part-way.'
                            : last.ok ? `${c?.successCount ?? 0} collected, ${c?.failCount ?? 0} not collected, ${last.result?.overdue ?? 0} marked overdue, ${last.result?.reminders ?? 0} reminders sent.`
                                : <span style={{ color: 'var(--danger, #c0392b)' }}>failed: {last.error}</span>}
                    </>
                )}
            </div>
        </div>
    );
}
