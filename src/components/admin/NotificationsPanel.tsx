'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Bell, Mail, MessageSquare, Smartphone, Send, X, Search } from 'lucide-react';
import { timeAgo } from '@/lib/utils';

type Audience = 'all' | 'active_loan' | 'overdue' | 'applicants' | 'no_plan' | 'users';
type Channel = 'in_app' | 'push' | 'email' | 'sms';
type Customer = { id: string; firstName: string; lastName: string; email: string; phone: string | null; hasPush: boolean };
type Broadcast = {
  id: string; sentAt: string; sentBy: string; audienceLabel?: string; title?: string; message?: string;
  channels?: Channel[]; recipients?: number; withPush?: number;
};

const AUDIENCES: { value: Audience; label: string }[] = [
  { value: 'all', label: 'All customers' },
  { value: 'active_loan', label: 'Customers repaying a plan' },
  { value: 'overdue', label: 'Customers with an overdue payment' },
  { value: 'applicants', label: 'Applications in review' },
  { value: 'no_plan', label: 'Customers without a plan' },
  { value: 'users', label: 'Specific customers…' },
];

const CHANNELS: { value: Channel; label: string; hint: string; icon: typeof Bell }[] = [
  { value: 'in_app', label: 'In the app', hint: 'Shown in Activity', icon: Bell },
  { value: 'push', label: 'Push', hint: 'Phone notification', icon: Smartphone },
  { value: 'email', label: 'Email', hint: 'To their inbox', icon: Mail },
  { value: 'sms', label: 'SMS', hint: 'Charged per text', icon: MessageSquare },
];

/** Why the server refused, in words the admin can act on. */
const failureText = (status: number, error?: string) =>
  status === 401 ? 'Your sign-in has expired. Sign in again.'
    : error === 'Insufficient permissions' ? "Your staff role isn't allowed to send notifications. Ask the super admin."
      : error || 'The server gave an unexpected answer. Try again.';

/** Admin → Notifications: compose a message, preview its reach, send, and see past sends. */
export default function NotificationsPanel() {
  const [audience, setAudience] = useState<Audience>('all');
  const [selected, setSelected] = useState<Customer[]>([]);
  const [search, setSearch] = useState('');
  const [results, setResults] = useState<Customer[]>([]);
  const [title, setTitle] = useState('');
  const [message, setMessage] = useState('');
  const [channels, setChannels] = useState<Channel[]>(['in_app', 'push']);
  const [reach, setReach] = useState<{ recipients: number; withPush: number; withPhone: number } | null>(null);
  const [reachError, setReachError] = useState<string | null>(null);
  const [reachTry, setReachTry] = useState(0); // "Try again" counts the customers once more
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState<Broadcast[]>([]);

  const payload = useMemo(() => ({
    audience,
    userIds: audience === 'users' ? selected.map((s) => s.id) : undefined,
    title: title.trim() || 'Preview',
    message: message.trim() || 'Preview',
    channels: channels.length ? channels : ['in_app'],
  }), [audience, selected, title, message, channels]);

  const loadHistory = useCallback(async () => {
    const res = await fetch('/api/admin/notifications');
    if (res.ok) setHistory((await res.json()).data ?? []);
  }, []);
  useEffect(() => { loadHistory(); }, [loadHistory]);

  // Live reach preview whenever the audience changes.
  useEffect(() => {
    setReach(null);
    setReachError(null);
    if (audience === 'users' && selected.length === 0) return;
    let stale = false;
    const t = setTimeout(async () => {
      try {
        const res = await fetch('/api/admin/notifications', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, title: 'Preview', message: 'Preview', dryRun: true }),
        });
        const json = await res.json().catch(() => null);
        if (stale) return;
        if (res.ok && json?.data) setReach(json.data);
        else setReachError(failureText(res.status, json?.error));
      } catch {
        if (!stale) setReachError('Could not reach the server. Check your connection.');
      }
    }, 250);
    return () => { stale = true; clearTimeout(t); };
  }, [audience, selected, reachTry]); // eslint-disable-line react-hooks/exhaustive-deps

  // Customer search for "Specific customers".
  useEffect(() => {
    if (audience !== 'users' || search.trim().length < 2) { setResults([]); return; }
    const t = setTimeout(async () => {
      const res = await fetch(`/api/admin/notifications?search=${encodeURIComponent(search.trim())}`);
      if (res.ok) setResults((await res.json()).data ?? []);
    }, 250);
    return () => clearTimeout(t);
  }, [search, audience]);

  const toggle = (c: Channel) => setChannels((cs) => (cs.includes(c) ? cs.filter((x) => x !== c) : [...cs, c]));

  const send = async () => {
    setNotice(null);
    if (!title.trim() || !message.trim()) { setNotice({ ok: false, text: 'Add a title and a message.' }); return; }
    if (!channels.length) { setNotice({ ok: false, text: 'Choose at least one channel.' }); return; }
    if (audience === 'users' && !selected.length) { setNotice({ ok: false, text: 'Choose at least one customer.' }); return; }
    // Never send without knowing how many people it goes to.
    if (!reach) { setNotice({ ok: false, text: reachError ?? 'Still counting the customers. Try again in a moment.' }); return; }
    if (!reach.recipients) { setNotice({ ok: false, text: 'No customers match this audience.' }); return; }
    const who = `${reach.recipients.toLocaleString()} customer${reach.recipients === 1 ? '' : 's'}`;
    const smsWarning = channels.includes('sms') ? `\n\nSMS will be sent to ${reach.withPhone.toLocaleString()} numbers and is charged per text.` : '';
    if (!window.confirm(`Send “${title.trim()}” to ${who}?${smsWarning}`)) return;

    setSending(true);
    try {
      const res = await fetch('/api/admin/notifications', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...payload, title: title.trim(), message: message.trim() }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.data) { setNotice({ ok: false, text: failureText(res.status, json?.error) }); return; }
      setNotice({ ok: true, text: `Sent to ${json.data.recipients.toLocaleString()} customers.` });
      setTitle(''); setMessage(''); setSelected([]);
      loadHistory();
    } catch {
      setNotice({ ok: false, text: 'The connection dropped. Check “Recently sent” before sending again.' });
    } finally {
      setSending(false);
    }
  };

  const label: React.CSSProperties = { fontSize: 'var(--text-sm)', fontWeight: 600, marginBottom: '0.5rem', display: 'block' };
  const muted: React.CSSProperties = { fontSize: 'var(--text-xs)', color: 'var(--gray-500)' };

  return (
    <div className="animate-fade-in" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.4fr) minmax(0, 1fr)', gap: '1.5rem', alignItems: 'start' }}>
      {/* Compose */}
      <div className="card card-elevated" style={{ padding: '1.5rem' }}>
        <h3 style={{ fontWeight: 700, marginBottom: '1.25rem' }}>New notification</h3>

        <div className="form-group">
          <label className="form-label" style={label}>Send to</label>
          <select className="form-input" value={audience} onChange={(e) => setAudience(e.target.value as Audience)}>
            {AUDIENCES.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </select>
        </div>

        {audience === 'users' && (
          <div className="form-group">
            <div style={{ position: 'relative' }}>
              <Search size={16} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--gray-400)' }} />
              <input className="form-input" style={{ paddingLeft: 36 }} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name, email or phone" />
            </div>
            {results.length > 0 && (
              <div style={{ border: '1px solid var(--gray-200)', borderRadius: 8, marginTop: 6, maxHeight: 220, overflowY: 'auto' }}>
                {results.filter((r) => !selected.some((s) => s.id === r.id)).map((r) => (
                  <button key={r.id} type="button" onClick={() => { setSelected((s) => [...s, r]); setSearch(''); setResults([]); }}
                    style={{ display: 'block', width: '100%', textAlign: 'left', padding: '0.6rem 0.8rem', background: 'none', border: 0, borderBottom: '1px solid var(--gray-100)', cursor: 'pointer' }}>
                    <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{r.firstName} {r.lastName}</div>
                    <div style={muted}>{r.email}{r.phone ? ` · ${r.phone}` : ''}{r.hasPush ? ' · push on' : ''}</div>
                  </button>
                ))}
              </div>
            )}
            {selected.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                {selected.map((s) => (
                  <span key={s.id} className="badge badge-primary" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    {s.firstName} {s.lastName}
                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setSelected((x) => x.filter((y) => y.id !== s.id))} />
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="form-group">
          <label className="form-label" style={label}>Title <span style={muted}>({title.length}/65)</span></label>
          <input className="form-input" value={title} maxLength={65} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Service update" />
        </div>
        <div className="form-group">
          <label className="form-label" style={label}>Message <span style={muted}>({message.length}/500)</span></label>
          <textarea className="form-input" rows={4} value={message} maxLength={500} onChange={(e) => setMessage(e.target.value)}
            placeholder="Keep it short and clear. Push notifications show about the first 100 characters." style={{ resize: 'vertical' }} />
        </div>

        <label className="form-label" style={label}>Channels</label>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: 8, marginBottom: '1.25rem' }}>
          {CHANNELS.map((ch) => {
            const on = channels.includes(ch.value);
            return (
              <button key={ch.value} type="button" onClick={() => toggle(ch.value)} aria-pressed={on}
                style={{ textAlign: 'left', padding: '0.75rem', borderRadius: 10, cursor: 'pointer', background: on ? 'var(--primary-50, #EEF0FF)' : 'var(--white)', border: `1.5px solid ${on ? 'var(--primary, #2E3192)' : 'var(--gray-200)'}` }}>
                <ch.icon size={18} style={{ color: on ? 'var(--primary, #2E3192)' : 'var(--gray-400)' }} />
                <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)', marginTop: 6 }}>{ch.label}</div>
                <div style={muted}>{ch.hint}</div>
              </button>
            );
          })}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap' }}>
          <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>
            {reach ? (
              <>
                Reaches <b>{reach.recipients.toLocaleString()}</b> customer{reach.recipients === 1 ? '' : 's'}
                {channels.includes('push') ? <> · <b>{reach.withPush.toLocaleString()}</b> can get push</> : null}
              </>
            ) : reachError ? (
              <span role="alert" style={{ color: 'var(--danger)' }}>
                {reachError}{' '}
                <button type="button" onClick={() => setReachTry((n) => n + 1)} style={{ background: 'none', border: 0, padding: 0, color: 'inherit', textDecoration: 'underline', cursor: 'pointer' }}>Try again</button>
              </span>
            ) : audience === 'users' && !selected.length ? 'Choose customers to message' : 'Counting…'}
          </div>
          <button className="btn btn-primary" onClick={send} disabled={sending} style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <Send size={16} /> {sending ? 'Sending…' : 'Send notification'}
          </button>
        </div>
        {notice && (
          <p style={{ marginTop: '1rem', fontSize: 'var(--text-sm)', color: notice.ok ? 'var(--success)' : 'var(--danger)' }}>{notice.text}</p>
        )}
      </div>

      {/* Preview + history */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
        <div className="card card-elevated" style={{ padding: '1.25rem' }}>
          <div style={{ ...muted, textTransform: 'uppercase', letterSpacing: 1, fontWeight: 600, marginBottom: 10 }}>Phone preview</div>
          <div style={{ background: '#F2F2F5', borderRadius: 16, padding: 12, display: 'flex', gap: 10 }}>
            <img src="/icon.png" alt="" width={36} height={36} style={{ borderRadius: 9, background: '#fff', flexShrink: 0 }} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <b style={{ fontSize: 13 }}>{title || 'Title'}</b><span style={{ ...muted, flexShrink: 0 }}>now</span>
              </div>
              <div style={{ fontSize: 13, color: '#444', overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical' }}>
                {message || 'Your message appears here.'}
              </div>
            </div>
          </div>
        </div>

        <div className="card card-elevated" style={{ padding: '1.25rem' }}>
          <h4 style={{ fontWeight: 700, marginBottom: '0.75rem' }}>Recently sent</h4>
          {history.length === 0 ? <p style={muted}>Nothing sent yet.</p> : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {history.map((h) => (
                <div key={h.id} style={{ borderBottom: '1px solid var(--gray-100)', paddingBottom: 10 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--text-sm)' }}>{h.title ?? 'Notification'}</div>
                  <div style={{ ...muted, marginTop: 2 }}>
                    {h.audienceLabel} · {h.recipients?.toLocaleString() ?? '?'} recipients · {(h.channels ?? []).map((c) => c.replace('_', '-')).join(', ')}
                  </div>
                  <div style={{ ...muted, marginTop: 2 }}>{h.sentBy} · {timeAgo(h.sentAt)}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
