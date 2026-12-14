'use client';

import { useCallback, useEffect, useState } from 'react';

type Check = { id: string; label: string; status: 'ok' | 'warn' | 'fail'; detail: string };
type Failure = { at: string; channel: string; error: string; to?: string };

const COLORS = {
  ok: { bg: 'var(--success-bg, #E8F6EE)', fg: 'var(--success, #1B7F4B)', word: 'OK' },
  warn: { bg: 'var(--warning-bg, #FFF6E0)', fg: 'var(--warning, #9A6400)', word: 'Check' },
  fail: { bg: 'var(--danger-bg, #FDECEC)', fg: 'var(--danger, #B42318)', word: 'Broken' },
} as const;

function when(at: string) {
  return new Date(at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Admin → Integrations: can customers get their codes? Shows the SMS/email settings check,
 * the latest failed sends, and buttons that send a test to the admin's own phone or email.
 */
export default function MessagingHealthPanel() {
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [failures, setFailures] = useState<Failure[]>([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [testing, setTesting] = useState<'' | 'sms' | 'email'>('');
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const r = await fetch('/api/admin/integrations/messaging-check');
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Could not run the check');
      setChecks(j.data.checks);
      setFailures(j.data.failures);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function test(channel: 'sms' | 'email') {
    setTesting(channel);
    setResult(null);
    try {
      const r = await fetch('/api/admin/integrations/messaging-check', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channel }),
      });
      const j = await r.json();
      setResult(r.ok
        ? { ok: true, text: `Test ${channel === 'sms' ? 'text' : 'email'} sent to ${j.data.sentTo}. If it doesn't arrive in a few minutes, something is wrong even though the provider accepted it.` }
        : { ok: false, text: `The ${channel === 'sms' ? 'text' : 'email'} failed${j.sentTo ? ` (to ${j.sentTo})` : ''}: ${j.error}` });
    } catch (e) {
      setResult({ ok: false, text: (e as Error).message });
    } finally {
      setTesting('');
      void load();
    }
  }

  const broken = checks?.filter((c) => c.status === 'fail').length ?? 0;

  return (
    <div className="card card-elevated" style={{ padding: '1.25rem 1.5rem', marginBottom: '1.25rem' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', flexWrap: 'wrap', marginBottom: '0.75rem' }}>
        <div>
          <h3 style={{ fontWeight: 700 }}>Can customers get their codes?</h3>
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
            Checks the SMS (Termii) and email (Resend) settings. If 3 sends fail within 15 minutes, super admins are alerted.
          </p>
        </div>
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          <button className="btn btn-outline btn-sm" disabled={!!testing} onClick={() => test('sms')}>{testing === 'sms' ? 'Sending…' : 'Text me a test'}</button>
          <button className="btn btn-outline btn-sm" disabled={!!testing} onClick={() => test('email')}>{testing === 'email' ? 'Sending…' : 'Email me a test'}</button>
          <button className="btn btn-ghost btn-sm" disabled={loading} onClick={() => load()}>{loading ? 'Checking…' : 'Check again'}</button>
        </div>
      </div>

      {error && <div style={{ color: 'var(--danger)', fontSize: 'var(--text-sm)', marginBottom: '0.75rem' }}>{error}</div>}
      {result && (
        <div style={{ padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)', marginBottom: '0.75rem', fontSize: 'var(--text-sm)', background: result.ok ? COLORS.ok.bg : COLORS.fail.bg, color: result.ok ? COLORS.ok.fg : COLORS.fail.fg }}>
          {result.text}
        </div>
      )}
      {broken > 0 && (
        <div style={{ padding: '0.75rem 1rem', borderRadius: 'var(--radius-lg)', marginBottom: '0.75rem', fontSize: 'var(--text-sm)', fontWeight: 600, background: COLORS.fail.bg, color: COLORS.fail.fg }}>
          {broken === 1 ? 'One setting is broken' : `${broken} settings are broken`}: some customers can&apos;t get their codes. See below.
        </div>
      )}

      {!checks && !error ? (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Checking…</p>
      ) : (
        <div className="flex flex-col gap-2">
          {(checks ?? []).map((c) => (
            <div key={c.id} style={{ display: 'grid', gridTemplateColumns: '70px 180px 1fr', gap: '0.75rem', alignItems: 'start', fontSize: 'var(--text-sm)', paddingBottom: '0.5rem', borderBottom: '1px solid var(--gray-100)' }}>
              <span style={{ justifySelf: 'start', padding: '0.125rem 0.5rem', borderRadius: 'var(--radius-full)', fontWeight: 700, fontSize: 'var(--text-xs)', background: COLORS[c.status].bg, color: COLORS[c.status].fg }}>{COLORS[c.status].word}</span>
              <span style={{ fontWeight: 600 }}>{c.label}</span>
              <span style={{ color: 'var(--gray-600)', lineHeight: 1.5 }}>{c.detail}</span>
            </div>
          ))}
        </div>
      )}

      {failures.length > 0 && (
        <details style={{ marginTop: '0.75rem', fontSize: 'var(--text-sm)' }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600 }}>Latest failed sends ({failures.length})</summary>
          <div className="flex flex-col gap-1" style={{ marginTop: '0.5rem' }}>
            {failures.map((f, i) => (
              <div key={`${f.at}-${i}`} style={{ color: 'var(--gray-600)' }}>
                <b>{when(f.at)}</b> · {f.channel.toUpperCase()}{f.to ? ` to ${f.to}` : ''}: {f.error}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
