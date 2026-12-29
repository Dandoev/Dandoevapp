'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';

type Lists = { company?: { name: string; status: string } | null; workTypes: { name: string; hint: string }[]; areaOptions: string[]; haulRider: string; haulRiderHint: string; maxAreas: number };

/** The rider's kind of work and operational areas: loads what's saved and the lists to choose from. */
export function useWorkDetails() {
    const [lists, setLists] = useState<Lists | null>(null);
    const [failed, setFailed] = useState(false);
    const [workType, setWorkType] = useState('');
    const [areas, setAreas] = useState<string[]>([]);

    const load = () => {
        fetch('/api/user/work-details', { credentials: 'same-origin' })
            .then(r => (r.ok ? r.json() : Promise.reject()))
            .then(({ data }) => { setFailed(false); setLists(data); setWorkType(data.workType ?? ''); setAreas(data.areas); })
            .catch(() => setFailed(true));
    };
    useEffect(load, []);

    return { lists, failed, load, workType, setWorkType, areas, setAreas, complete: !!workType && areas.length > 0 };
}
type Work = ReturnType<typeof useWorkDetails>;

export function WorkTypeField({ work }: { work: Work }) {
    return (
        <div className="form-group">
            <label className="form-label" htmlFor="work-type">What describes your work?</label>
            <select id="work-type" className="form-input" value={work.workType} onChange={e => work.setWorkType(e.target.value)}>
                <option value="">Choose one</option>
                {work.lists?.workTypes.map(t => <option key={t.name} value={t.name}>{t.name}: {t.hint}</option>)}
            </select>
            {work.failed && (
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>
                    Could not load the choices. <button type="button" className="btn btn-ghost btn-sm" onClick={work.load}>Try again</button>
                </div>
            )}
        </div>
    );
}

/** A drop-down of areas to tick: one, several, or "Haul rider" for no particular area. */
export function WorkAreaField({ work }: { work: Work }) {
    const { lists, areas, setAreas } = work;
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const box = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!open) return;
        const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
        const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
        document.addEventListener('mousedown', outside);
        document.addEventListener('keydown', esc);
        return () => { document.removeEventListener('mousedown', outside); document.removeEventListener('keydown', esc); };
    }, [open]);

    const haulRider = lists?.haulRider ?? '';
    const typed = query.trim();
    const all = lists ? [haulRider, ...areas.filter(a => a !== haulRider && !lists.areaOptions.includes(a)), ...lists.areaOptions] : [];
    const shown = all.filter(a => a.toLowerCase().includes(typed.toLowerCase()));
    const full = !areas.includes(haulRider) && areas.length >= (lists?.maxAreas ?? 0);
    const toggle = (a: string) => setAreas(
        areas.includes(a) ? areas.filter(x => x !== a) : a === haulRider ? [a] : [...areas.filter(x => x !== haulRider), a]);

    return (
        <div className="form-group" ref={box} style={{ position: 'relative' }}>
            <span className="form-label" id="work-area-label">Operational area</span>
            <button type="button" className="form-input" disabled={!lists} aria-expanded={open} aria-labelledby="work-area-label work-area-value" onClick={() => setOpen(o => !o)}
                style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', textAlign: 'left', cursor: 'pointer' }}>
                <span id="work-area-value" style={{ flex: 1, color: areas.length ? undefined : 'var(--gray-400)' }}>{areas.join(', ') || 'Choose where you ride'}</span>
                <ChevronDown size={18} />
            </button>
            {open && (
                <div style={{ position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20, marginTop: 4, padding: '0.75rem', background: 'var(--white)', border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', boxShadow: '0 12px 32px rgba(0,0,0,0.14)' }}>
                    <input className="form-input" autoFocus aria-label="Search areas" placeholder="Search or type an area" maxLength={40} value={query} onChange={e => setQuery(e.target.value)} />
                    <div style={{ maxHeight: 240, overflowY: 'auto', margin: '0.5rem 0' }}>
                        {shown.map(a => (
                            <label key={a} style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', padding: '0.5rem 0.25rem', fontSize: 'var(--text-sm)', cursor: 'pointer' }}>
                                <input type="checkbox" checked={areas.includes(a)} disabled={full && !areas.includes(a) && a !== haulRider} onChange={() => toggle(a)} />
                                <span>{a}{a === haulRider && <span style={{ color: 'var(--gray-500)' }}> · {lists?.haulRiderHint}</span>}</span>
                            </label>
                        ))}
                        {typed.length >= 2 && !full && !all.some(a => a.toLowerCase() === typed.toLowerCase()) && (
                            <button type="button" className="btn btn-ghost btn-sm" onClick={() => { toggle(typed); setQuery(''); }}>+ Add &ldquo;{typed}&rdquo;</button>
                        )}
                    </div>
                    {full && <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginBottom: '0.5rem' }}>You can choose up to {lists?.maxAreas} areas, or {haulRider}.</div>}
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => setOpen(false)}>Done</button>
                </div>
            )}
        </div>
    );
}

/** For riders who already sent their work details: type of work, company (shown only), then areas. */
export function WorkDetailsCard({ work }: { work: Work }) {
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const save = async () => {
        setBusy(true);
        setMessage(null);
        try {
            const r = await fetch('/api/user/work-details', {
                method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ workType: work.workType, areas: work.areas }),
            });
            const j = await r.json().catch(() => ({}));
            if (r.ok) work.setAreas(j.data.areas);
            setMessage(r.ok ? { ok: true, text: 'Saved.' } : { ok: false, text: j.error || 'Could not save. Please try again.' });
        } catch {
            setMessage({ ok: false, text: 'Network error. Please try again.' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <div className="card flex flex-col gap-3" style={{ padding: '1rem 1.25rem', marginBottom: '1rem' }}>
            <WorkTypeField work={work} />
            {work.lists?.company && (
                <div className="form-group">
                    <label className="form-label" htmlFor="work-company">Company</label>
                    <input id="work-company" className="form-input" readOnly value={work.lists.company.name} aria-describedby="work-company-hint" />
                    <div id="work-company-hint" style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>To change it, tap &ldquo;Add another company&rdquo; above and send a new screenshot of your work dashboard.</div>
                </div>
            )}
            <WorkAreaField work={work} />
            {message && <div role="status" style={{ fontSize: 'var(--text-sm)', color: message.ok ? 'var(--success)' : 'var(--danger)' }}>{message.text}</div>}
            <button type="button" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }} disabled={busy || !work.complete} onClick={save}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
    );
}
