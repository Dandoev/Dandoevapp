'use client';
// Shared bits for Admin → Operations: API calls, status chips, KPI tiles, drawer, reason prompt.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { X } from 'lucide-react';

export async function opsGet<T>(path: string): Promise<T> {
  const r = await fetch(`/api/admin/ops/${path}`, { credentials: 'same-origin', cache: 'no-store' });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Could not load (${r.status})`);
  return j.data as T;
}

export async function opsPost<T = unknown>(path: string, body: unknown = {}): Promise<T> {
  const r = await fetch(`/api/admin/ops/${path}`, {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `Failed (${r.status})`);
  return j.data as T;
}

/** Loads `path`, optionally refreshing every `everyMs` while the tab is visible. */
export function useOps<T>(path: string | null, everyMs?: number) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const alive = useRef(true);
  const load = useCallback(async (quiet = false) => {
    if (!path) return;
    if (!quiet) setLoading(true);
    try {
      const d = await opsGet<T>(path);
      if (alive.current) { setData(d); setError(''); }
    } catch (e) {
      if (alive.current) setError((e as Error).message);
    } finally {
      if (alive.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    alive.current = true;
    void load();
    if (!everyMs) return () => { alive.current = false; };
    const t = setInterval(() => { if (document.visibilityState === 'visible') void load(true); }, everyMs);
    return () => { alive.current = false; clearInterval(t); };
  }, [load, everyMs]);
  return { data, error, loading, reload: load, setData };
}

export function ago(at: string | Date | null | undefined): string {
  if (!at) return '—';
  const s = Math.max(0, Math.round((Date.now() - new Date(at).getTime()) / 1000));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export function when(at: string | Date | null | undefined): string {
  if (!at) return '—';
  return new Date(at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export const naira = (n: number | null | undefined) => (n == null ? '—' : `₦${Number(n).toLocaleString('en-NG')}`);

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'muted';
const TONES: Record<Tone, { bg: string; fg: string }> = {
  ok: { bg: 'rgba(27,127,75,0.10)', fg: 'var(--success, #1B7F4B)' },
  warn: { bg: 'rgba(154,100,0,0.12)', fg: 'var(--warning, #9A6400)' },
  bad: { bg: 'rgba(180,35,24,0.10)', fg: 'var(--danger, #B42318)' },
  info: { bg: 'rgba(37,99,235,0.10)', fg: '#1D4ED8' },
  muted: { bg: 'var(--gray-100, #F2F4F7)', fg: 'var(--gray-600, #475467)' },
};

export function Chip({ tone = 'muted', children, dot }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  const t = TONES[tone];
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '2px 9px', borderRadius: 999, background: t.bg, color: t.fg, fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap', lineHeight: '20px' }}>
      {dot && <span style={{ width: 6, height: 6, borderRadius: 999, background: t.fg }} />}
      {children}
    </span>
  );
}

export const connTone = (c?: string | null): Tone => (c === 'live' ? 'ok' : c === 'stale' ? 'warn' : 'bad');
export const connWord = (c?: string | null) => (c === 'live' ? 'Online' : c === 'stale' ? 'Stale' : 'Offline');
export const sevTone = (s?: string | null): Tone => (s === 'high' ? 'bad' : s === 'medium' ? 'warn' : 'muted');

export const BATTERY_STATUS: Record<string, { label: string; tone: Tone }> = {
  ready: { label: 'Ready', tone: 'ok' }, charging: { label: 'Charging', tone: 'info' }, in_bike: { label: 'In a bike', tone: 'muted' },
  in_transit: { label: 'In transit', tone: 'muted' }, quarantined: { label: 'Quarantined', tone: 'bad' }, repair: { label: 'In repair', tone: 'warn' },
  retired: { label: 'Retired', tone: 'muted' }, missing: { label: 'Missing', tone: 'bad' }, unknown: { label: 'Unknown', tone: 'muted' },
};

export const COMMAND_STATUS: Record<string, { label: string; tone: Tone }> = {
  requested: { label: 'Requested', tone: 'info' }, waiting_to_stop: { label: 'Waiting for bike to stop', tone: 'warn' }, sent: { label: 'Sent to bike', tone: 'info' },
  acknowledged: { label: 'Bike acknowledged', tone: 'info' }, confirmed: { label: 'Confirmed by bike', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' },
  expired: { label: 'Expired', tone: 'muted' }, cancelled: { label: 'Withdrawn', tone: 'muted' },
};

export const SWAP_STATUS: Record<string, { label: string; tone: Tone }> = {
  checking_door: { label: 'Opening door', tone: 'info' }, return_door_open: { label: 'Waiting for return', tone: 'info' },
  checking_battery: { label: 'Checking battery', tone: 'info' }, collect_door_open: { label: 'Waiting for collection', tone: 'info' },
  complete: { label: 'Complete', tone: 'ok' }, failed: { label: 'Failed', tone: 'bad' },
};

export function Kpi({ label, value, hint, tone, onClick }: { label: string; value: ReactNode; hint?: ReactNode; tone?: Tone; onClick?: () => void }) {
  return (
    <button type="button" onClick={onClick} disabled={!onClick} className="card"
      style={{ padding: '1rem 1.1rem', textAlign: 'left', border: '1px solid var(--gray-200, #EAECF0)', background: 'var(--white, #fff)', cursor: onClick ? 'pointer' : 'default', minWidth: 0 }}>
      <div style={{ fontSize: 12, color: 'var(--gray-500)', fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 26, fontWeight: 700, letterSpacing: '-0.02em', marginTop: 2, color: tone ? TONES[tone].fg : 'var(--gray-900, #101828)', fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      {hint && <div style={{ fontSize: 12, color: 'var(--gray-500)', marginTop: 2 }}>{hint}</div>}
    </button>
  );
}

export function KpiRow({ children }: { children: ReactNode }) {
  return <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))', gap: 12, marginBottom: 20 }}>{children}</div>;
}

export function Panel({ title, sub, right, children, pad = true }: { title?: ReactNode; sub?: ReactNode; right?: ReactNode; children: ReactNode; pad?: boolean }) {
  return (
    <section className="card" style={{ border: '1px solid var(--gray-200, #EAECF0)', background: 'var(--white, #fff)', marginBottom: 20, overflow: 'hidden' }}>
      {(title || right) && (
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, padding: '14px 18px', borderBottom: '1px solid var(--gray-100, #F2F4F7)', flexWrap: 'wrap' }}>
          <div>
            {title && <h3 style={{ fontWeight: 650, fontSize: 15 }}>{title}</h3>}
            {sub && <p style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 2 }}>{sub}</p>}
          </div>
          {right}
        </header>
      )}
      <div style={pad ? { padding: '14px 18px' } : undefined}>{children}</div>
    </section>
  );
}

export function Filters<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: { id: T; label: string; count?: number }[] }) {
  return (
    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
      {options.map((o) => {
        const on = o.id === value;
        return (
          <button key={o.id} type="button" onClick={() => onChange(o.id)}
            style={{ padding: '6px 12px', borderRadius: 999, border: `1px solid ${on ? 'var(--gray-900, #101828)' : 'var(--gray-200, #EAECF0)'}`, background: on ? 'var(--gray-900, #101828)' : 'transparent', color: on ? '#fff' : 'var(--gray-700, #344054)', fontSize: 13, fontWeight: 500, cursor: 'pointer', transition: 'background .15s, color .15s' }}>
            {o.label}{o.count != null && <span style={{ opacity: 0.65, marginLeft: 6, fontVariantNumeric: 'tabular-nums' }}>{o.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

export function Empty({ title, body }: { title: string; body?: string }) {
  return (
    <div style={{ padding: '36px 16px', textAlign: 'center' }}>
      <div style={{ fontWeight: 600 }}>{title}</div>
      {body && <div style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 4, maxWidth: 420, marginInline: 'auto' }}>{body}</div>}
    </div>
  );
}

export function ErrorLine({ text }: { text: string }) {
  return text ? <div className="alert alert-danger" style={{ marginBottom: 16 }}>{text}</div> : null;
}

/** Right-hand drawer for details. */
export function Drawer({ open, onClose, title, sub, children, width = 560 }: { open: boolean; onClose: () => void; title: ReactNode; sub?: ReactNode; children: ReactNode; width?: number }) {
  useEffect(() => {
    if (!open) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 60 }}>
      <div onClick={onClose} style={{ position: 'absolute', inset: 0, background: 'rgba(16,24,40,0.35)', animation: 'opsFade .18s ease-out' }} />
      <aside role="dialog" aria-modal="true"
        style={{ position: 'absolute', top: 0, right: 0, bottom: 0, width: `min(${width}px, 100vw)`, background: 'var(--white, #fff)', boxShadow: '-12px 0 32px rgba(16,24,40,0.12)', display: 'flex', flexDirection: 'column', animation: 'opsSlide .22s cubic-bezier(.2,.7,.2,1)' }}>
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: '18px 20px', borderBottom: '1px solid var(--gray-100, #F2F4F7)' }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ fontWeight: 700, fontSize: 17 }}>{title}</h3>
            {sub && <div style={{ fontSize: 13, color: 'var(--gray-500)', marginTop: 2 }}>{sub}</div>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="btn btn-ghost btn-sm"><X size={18} /></button>
        </header>
        <div style={{ overflowY: 'auto', padding: '16px 20px 28px', flex: 1 }}>{children}</div>
      </aside>
      <style>{`@keyframes opsFade{from{opacity:0}to{opacity:1}}@keyframes opsSlide{from{transform:translateX(24px);opacity:.4}to{transform:none;opacity:1}}`}</style>
    </div>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '8px 0', borderBottom: '1px solid var(--gray-100, #F2F4F7)', fontSize: 14 }}>
      <span style={{ color: 'var(--gray-500)' }}>{label}</span>
      <span style={{ fontWeight: 500, textAlign: 'right', fontVariantNumeric: 'tabular-nums', minWidth: 0, overflowWrap: 'anywhere' }}>{children ?? '—'}</span>
    </div>
  );
}

export function SubHead({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', margin: '20px 0 6px' }}>
      <h4 style={{ fontSize: 12, fontWeight: 650, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--gray-500)' }}>{children}</h4>
      {right}
    </div>
  );
}

/** Asks for a reason before a sensitive action. Resolves with the reason, or null if cancelled. */
export function useReasonPrompt() {
  const [state, setState] = useState<{ title: string; body?: string; confirm: string; danger?: boolean; options?: string[]; resolve: (v: string | null) => void } | null>(null);
  const [text, setText] = useState('');
  const ask = (title: string, opts: { body?: string; confirm?: string; danger?: boolean; options?: string[] } = {}) =>
    new Promise<string | null>((resolve) => { setText(''); setState({ title, confirm: opts.confirm ?? 'Confirm', ...opts, resolve }); });
  const close = (v: string | null) => { state?.resolve(v); setState(null); };
  const node = state && (
    <div className="modal-overlay" style={{ zIndex: 80 }} onClick={() => close(null)}>
      <div className="modal-content" style={{ maxWidth: 460 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header"><h3 style={{ fontWeight: 700 }}>{state.title}</h3></div>
        <div className="modal-body">
          {state.body && <p style={{ fontSize: 14, color: 'var(--gray-600)', marginBottom: 12 }}>{state.body}</p>}
          {state.options && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              {state.options.map((o) => (
                <button key={o} type="button" className="btn btn-sm btn-outline" style={text === o ? { borderColor: 'var(--gray-900)', fontWeight: 600 } : undefined} onClick={() => setText(o)}>{o}</button>
              ))}
            </div>
          )}
          <label className="form-label" htmlFor="ops-reason">Reason (kept in the audit log)</label>
          <textarea id="ops-reason" className="form-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder="What happened, and who asked for it" />
        </div>
        <div className="modal-footer" style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-ghost" onClick={() => close(null)}>Cancel</button>
          <button type="button" className={`btn ${state.danger ? 'btn-danger' : 'btn-primary'}`} disabled={!text.trim()} onClick={() => close(text.trim())}>{state.confirm}</button>
        </div>
      </div>
    </div>
  );
  return { ask, node };
}

export function Toast({ msg, onDone }: { msg: { ok: boolean; text: string } | null; onDone: () => void }) {
  useEffect(() => {
    if (!msg) return;
    const t = setTimeout(onDone, 4500);
    return () => clearTimeout(t);
  }, [msg, onDone]);
  if (!msg) return null;
  return (
    <div role="status" style={{ position: 'fixed', bottom: 24, left: '50%', transform: 'translateX(-50%)', zIndex: 90, background: msg.ok ? 'var(--gray-900, #101828)' : 'var(--danger, #B42318)', color: '#fff', padding: '10px 16px', borderRadius: 10, fontSize: 14, boxShadow: '0 8px 24px rgba(16,24,40,.18)', maxWidth: '90vw' }}>
      {msg.text}
    </div>
  );
}

export function useToast() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const done = useCallback(() => setMsg(null), []);
  return { show: (text: string, ok = true) => setMsg({ ok, text }), node: <Toast msg={msg} onDone={done} /> };
}

/** Battery charge bar. */
export function Charge({ value, width = 64 }: { value: number | null | undefined; width?: number }) {
  if (value == null) return <span style={{ color: 'var(--gray-400)' }}>—</span>;
  const c = value < 20 ? 'var(--danger, #B42318)' : value < 50 ? 'var(--warning, #9A6400)' : 'var(--success, #1B7F4B)';
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
      <span style={{ width, height: 6, borderRadius: 999, background: 'var(--gray-100, #F2F4F7)', overflow: 'hidden' }}>
        <span style={{ display: 'block', height: '100%', width: `${Math.max(2, Math.min(100, value))}%`, background: c, transition: 'width .4s ease' }} />
      </span>
      <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13 }}>{value}%</span>
    </span>
  );
}

export const th: CSSProperties = { textAlign: 'left', fontSize: 12, fontWeight: 600, color: 'var(--gray-500)', padding: '10px 14px', whiteSpace: 'nowrap', borderBottom: '1px solid var(--gray-100, #F2F4F7)' };
export const td: CSSProperties = { padding: '11px 14px', fontSize: 14, borderBottom: '1px solid var(--gray-100, #F2F4F7)', verticalAlign: 'middle' };
export const rowHover = { cursor: 'pointer' } as const;
