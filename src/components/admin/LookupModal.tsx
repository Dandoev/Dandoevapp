'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowLeft, Building2, Car, Download, Fingerprint, IdCard, Landmark, Plane, ReceiptText, ShieldAlert, User, X } from 'lucide-react';
import { CAC_KINDS, CAC_KIND_HINT, LOOKUP_ABOUT, LOOKUP_LABEL, LOOKUP_TYPES, type CacKind, type LookupDetail, type LookupStatus, type LookupType } from '@/lib/lookup-types';

const ICON: Record<LookupType, ReactNode> = {
    cac: <Building2 size={18} />, bvn: <Fingerprint size={18} />, account: <Landmark size={18} />, nin: <IdCard size={18} />,
    drivers_licence: <Car size={18} />, passport: <Plane size={18} />, tin: <ReceiptText size={18} />, watchlist: <ShieldAlert size={18} />,
};
const COUNTRIES: [string, string][] = [
    ['ng', 'Nigeria'], ['bj', 'Benin'], ['cm', 'Cameroon'], ['ca', 'Canada'], ['cn', 'China'], ['ci', "Côte d'Ivoire"], ['eg', 'Egypt'], ['fr', 'France'], ['de', 'Germany'], ['gh', 'Ghana'], ['in', 'India'],
    ['ke', 'Kenya'], ['lb', 'Lebanon'], ['ne', 'Niger'], ['ru', 'Russia'], ['sn', 'Senegal'], ['za', 'South Africa'], ['tg', 'Togo'], ['ae', 'United Arab Emirates'], ['gb', 'United Kingdom'], ['us', 'United States'],
];
const STATUS: Record<LookupStatus, [string, string]> = {
    successful: ['successful', 'success'], not_found: ['not found', 'warning'], failed: ['failed', 'danger'], processing: ['processing', 'info'],
    awaiting_code: ['waiting for code', 'info'], expired: ['code expired', 'default'], review: ['needs review', 'warning'],
};
export const StatusBadge = ({ status }: { status: LookupStatus }) => <span className={`badge badge-${STATUS[status][1]}`}>{STATUS[status][0]}</span>;

async function call<T>(url: string, body?: object): Promise<T> {
    const r = await fetch(url, { credentials: 'same-origin', ...(body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(d.details?.[0]?.message || d.error || 'Something went wrong.');
    return d.data as T;
}

const WORDS: Record<string, string> = { rc_number: 'Registration number', nin: 'NIN', bvn: 'BVN', dob: 'Date of birth', birthdate: 'Date of birth', birth_date: 'Date of birth', firstin: 'FIRS TIN', jittin: 'JTB TIN', nrs_tin: 'NRS TIN', tin_type: 'TIN type', telephoneno: 'Phone number', firstname: 'First name', middlename: 'Middle name', surname: 'Surname', lga: 'LGA', state_ofIssue: 'State of issue', license_no: 'Licence number', id: 'Mono ID', maritalstatus: 'Marital status', educationallevel: 'Education', employmentstatus: 'Employment', birthlga: 'Birth LGA', birthstate: 'Birth state', birthcountry: 'Birth country', number: 'Number', kind: 'Kind', bankName: 'Bank', dateOfBirth: 'Date of birth', firstName: 'First name', lastName: 'Last name', channel: 'Searched with', subject: 'Screened as' };
const wordsFor = (k: string) => { const w = WORDS[k] ?? k.replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase(); return w[0].toUpperCase() + w.slice(1); };
const show = (v: unknown) => (typeof v === 'boolean' ? (v ? 'Yes' : 'No') : /^\d{4}-\d{2}-\d{2}T/.test(String(v)) ? String(v).slice(0, 10) : String(v));

/** Any Mono record as plain rows; lists (directors, shareholders, matches) as small cards. */
function Record_({ value }: { value: Record<string, unknown> }) {
    const plain = Object.entries(value).filter(([, v]) => typeof v !== 'object');
    const nested = Object.entries(value).filter(([, v]) => v && typeof v === 'object');
    return (
        <>
            <dl style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 2fr) 3fr', gap: '0.4rem 1rem', fontSize: 'var(--text-sm)' }}>
                {plain.map(([k, v]) => [<dt key={`${k}-t`} style={{ color: 'var(--gray-600)' }}>{wordsFor(k)}</dt>, <dd key={k} style={{ margin: 0, fontWeight: 600, overflowWrap: 'anywhere' }}>{show(v)}</dd>])}
            </dl>
            {nested.map(([k, v]) => (
                <section key={k} style={{ marginTop: '1rem' }}>
                    <h4 style={{ fontSize: 'var(--text-sm)', marginBottom: '0.5rem' }}>{wordsFor(k)}{Array.isArray(v) ? ` (${v.length})` : ''}</h4>
                    {Array.isArray(v) && v.every((x) => typeof x !== 'object')
                        ? <div style={{ fontSize: 'var(--text-sm)' }}>{v.map(show).join(', ') || 'None'}</div>
                        : (Array.isArray(v) ? v : [v]).map((x, i) => <div key={i} style={{ border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem', marginBottom: '0.5rem' }}>{typeof x === 'object' ? <Record_ value={x as Record<string, unknown>} /> : show(x)}</div>)}
                </section>
            ))}
        </>
    );
}

const label = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' } as const;
const hint = { fontSize: 'var(--text-xs)', color: 'var(--gray-600)' } as const;
const START: Record<string, string> = { kind: 'RC', channel: 'TIN', subject: 'person', country: 'ng' };

function Segments({ name, value, options, onChange }: { name: string; value: string; options: [string, string][]; onChange: (v: string) => void }) {
    return (
        <div role="group" aria-label={name} style={{ display: 'flex', background: 'var(--info-bg)', borderRadius: 'var(--radius-md)', padding: 3, marginBottom: '0.75rem' }}>
            {options.map(([v, l]) => (
                <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(v)} style={{
                    flex: 1, padding: '0.45rem 0.25rem', border: 'none', borderRadius: 'var(--radius-sm)', cursor: 'pointer', fontSize: 'var(--text-sm)',
                    background: value === v ? 'var(--white)' : 'transparent', fontWeight: value === v ? 700 : 500, boxShadow: value === v ? 'var(--shadow-md)' : 'none', color: 'var(--gray-900)',
                }}>{l}</button>
            ))}
        </div>
    );
}

/** Run a new lookup, or (openId) look at a past one. */
export default function LookupModal({ openId, onClose }: { openId?: string; onClose: () => void }) {
    const [type, setType] = useState<LookupType | null>(null);
    const [form, setForm] = useState<Record<string, string>>(START);
    const [touched, setTouched] = useState(false);
    const [discard, setDiscard] = useState(false);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [banks, setBanks] = useState<{ name: string; code: string }[] | null>(null);
    const [detail, setDetail] = useState<LookupDetail | null>(null);
    const [photo, setPhoto] = useState<string | null>(null);
    const [bvn, setBvn] = useState<{ id: string; methods: { method: string; hint: string }[]; method: string; sent: boolean } | null>(null);
    const box = useRef<HTMLDivElement>(null);

    const load = useCallback(async (id: string, fresh: boolean) => setDetail(await call<LookupDetail>(`/api/admin/lookups/${id}${fresh ? '?fresh=1' : ''}`)), []);
    useEffect(() => { if (openId) load(openId, false).catch((e) => setError(e.message)); }, [openId, load]);
    useEffect(() => {
        if (type !== 'account' || banks) return;
        call<{ name: string; code: string }[]>('/api/admin/lookups/banks').then(setBanks).catch((e) => setError(e.message));
    }, [type, banks]);
    // A watchlist screening takes a while at Mono: keep asking for two minutes.
    const waitingId = detail?.type === 'watchlist' && detail.status === 'processing' ? detail.id : null;
    useEffect(() => {
        if (!waitingId) return;
        let tries = 0;
        const t = setInterval(() => { if (++tries > 24) clearInterval(t); else load(waitingId, true).catch(() => {}); }, 5000);
        return () => clearInterval(t);
    }, [waitingId, load]);

    const close = useCallback(() => { if (busy) return; if ((touched || bvn) && !detail) setDiscard(true); else onClose(); }, [busy, touched, bvn, detail, onClose]);
    useEffect(() => {
        const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { if (discard) setDiscard(false); else close(); } };
        window.addEventListener('keydown', key);
        return () => window.removeEventListener('keydown', key);
    }, [close, discard]);
    useEffect(() => { box.current?.focus(); }, []);

    const set = (k: string, v: string) => { setForm((f) => ({ ...f, [k]: v })); setTouched(true); setError(null); };
    const choose = (t: LookupType | null) => { setType(t); setForm(START); setTouched(false); setError(null); };
    const work = async (fn: () => Promise<void>) => { setBusy(true); setError(null); try { await fn(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } };

    const run = (e: React.FormEvent) => {
        e.preventDefault();
        const pick = (...keys: string[]) => Object.fromEntries(['type', 'reason', ...keys].map((k) => [k, k === 'type' ? type : form[k] || undefined]));
        const body = type === 'cac' ? pick('kind', 'number') : type === 'account' ? { ...pick('number', 'bankCode'), bankName: banks?.find((b) => b.code === form.bankCode)?.name }
            : type === 'drivers_licence' ? pick('number', 'firstName', 'lastName', 'dateOfBirth') : type === 'passport' ? pick('number', 'lastName', 'dateOfBirth') : type === 'tin' ? pick('number', 'channel')
            : type === 'watchlist' ? (form.subject === 'person' ? pick('subject', 'name', 'dateOfBirth', 'gender', 'country', 'bvn') : pick('subject', 'name', 'address', 'country')) : pick('number');
        work(async () => {
            const r = await call<{ id: string; photo: string | null; methods?: { method: string; hint: string }[] }>('/api/admin/lookups', body);
            if (r.methods) { setBvn({ id: r.id, methods: r.methods, method: r.methods[0]?.method ?? 'phone', sent: false }); return; }
            setPhoto(r.photo);
            await load(r.id, true);
        });
    };
    const sendCode = () => work(async () => { await call(`/api/admin/lookups/${bvn!.id}/code`, { action: 'send', method: bvn!.method, phone: bvn!.method === 'alternate_phone' ? form.phone : undefined }); setBvn({ ...bvn!, sent: true }); });
    const confirmCode = () => work(async () => { const r = await call<{ photo: string | null }>(`/api/admin/lookups/${bvn!.id}/code`, { action: 'confirm', code: form.code ?? '' }); setPhoto(r.photo); await load(bvn!.id, true); });
    const report = () => work(async () => {
        const r = await fetch(`/api/admin/lookups/${detail!.id}/report`, { method: 'POST', credentials: 'same-origin' });
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'Could not get the report.');
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement('a');
        a.href = url; a.download = `${detail!.type}-report.pdf`; a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    });

    const field = (k: string, text: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}, note?: string) => (
        <label style={label}><span className="form-label">{text}</span><input className="form-input" value={form[k] ?? ''} onChange={(e) => set(k, e.target.value)} autoComplete="off" required {...props} />{note && <span style={hint}>{note}</span>}</label>
    );
    const countries = <label style={label}><span className="form-label">Country</span><select className="form-input" value={form.country} onChange={(e) => set('country', e.target.value)}>{COUNTRIES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</select></label>;
    const dob = field('dateOfBirth', 'Date of birth', { type: 'date', max: new Date().toISOString().slice(0, 10) });
    const shown = detail?.type ?? type;
    const face = shown === 'nin' || shown === 'drivers_licence' || shown === 'passport' || shown === 'bvn';

    return (
        <div className="modal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
            <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={detail ? 'Lookup result' : 'Initiate lookup'} className="modal-content" style={{ maxWidth: 560, outline: 'none' }}>
                <div className="flex items-center justify-between" style={{ padding: '1rem 1.25rem 0.5rem' }}>
                    <div className="flex items-center" style={{ gap: 8 }}>
                        {type && !detail && !bvn && <button className="btn btn-ghost btn-sm" onClick={() => choose(null)} disabled={busy} aria-label="Choose another lookup"><ArrowLeft size={18} /></button>}
                        <h2 style={{ fontSize: 'var(--text-lg)' }}>{detail ? 'Lookup result' : type ? 'Initiate lookup' : 'What do you want to check?'}</h2>
                    </div>
                    <button className="btn btn-ghost btn-sm" onClick={close} aria-label="Close"><X size={18} /></button>
                </div>
                <div style={{ padding: '0.5rem 1.25rem 1.25rem' }}>
                    {discard ? (
                        <div role="alertdialog" aria-label="Discard your changes?" style={{ textAlign: 'center', padding: '2rem 0' }}>
                            <h3 style={{ fontSize: 'var(--text-lg)', marginBottom: 6 }}>{bvn ? 'Stop this BVN lookup?' : 'Discard your changes?'}</h3>
                            <p style={{ color: 'var(--gray-600)', fontSize: 'var(--text-sm)', marginBottom: '1.25rem' }}>{bvn ? 'It can’t be continued later, and Mono may charge for it.' : 'The details you entered will not be saved.'}</p>
                            <div className="flex justify-center" style={{ gap: '0.75rem' }}><button className="btn btn-ghost" onClick={() => setDiscard(false)}>Keep editing</button><button className="btn btn-primary" onClick={onClose}>{bvn ? 'Stop' : 'Discard'}</button></div>
                        </div>
                    ) : (
                        <>
                            {!shown && !openId && (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: '0.6rem' }}>
                                    {LOOKUP_TYPES.map((t) => (
                                        <button key={t} onClick={() => choose(t)} className="flex" style={{ gap: 12, textAlign: 'left', padding: '0.85rem', border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', background: 'var(--white)', cursor: 'pointer' }}>
                                            <span style={{ color: 'var(--primary)', marginTop: 2 }}>{ICON[t]}</span>
                                            <span><strong style={{ display: 'block', fontSize: 'var(--text-sm)' }}>{LOOKUP_LABEL[t]}</strong><span style={hint}>{LOOKUP_ABOUT[t]}</span></span>
                                        </button>
                                    ))}
                                </div>
                            )}
                            {openId && !detail && !error && <div style={{ color: 'var(--gray-600)', padding: '1rem 0' }}>Loading…</div>}

                            {shown && (
                                <div className="flex justify-between" style={{ background: 'var(--primary-dark)', color: 'var(--white)', borderRadius: 'var(--radius-xl)', padding: '1.1rem 1.25rem', marginBottom: '1rem', gap: 16 }}>
                                    <div style={{ minWidth: 0 }}>
                                        <div className="flex items-center" style={{ gap: 10, fontWeight: 600 }}><span style={{ background: 'var(--white)', color: 'var(--primary-dark)', borderRadius: 'var(--radius-sm)', padding: 5, display: 'flex' }}>{ICON[shown]}</span>{LOOKUP_LABEL[shown]}</div>
                                        <div style={{ fontSize: 'var(--text-xl)', fontWeight: 700, margin: '0.9rem 0 0.25rem', overflowWrap: 'anywhere' }}>
                                            {detail ? detail.name || detail.number || LOOKUP_LABEL[shown] : shown === 'watchlist' ? form.name || (form.subject === 'person' ? 'Full name' : 'Company name') : `${shown === 'cac' ? `${form.kind} ` : ''}${form.number || '•••••••••'}`}
                                        </div>
                                        <div style={{ fontSize: 'var(--text-sm)', color: 'rgba(255,255,255,0.8)' }}>{detail ? detail.summary || LOOKUP_ABOUT[shown] : LOOKUP_ABOUT[shown]}</div>
                                    </div>
                                    {/* eslint-disable-next-line @next/next/no-img-element */}
                                    {photo ? <img src={photo} alt="Photo on the record" style={{ width: 84, height: 100, objectFit: 'cover', borderRadius: 'var(--radius-md)', flexShrink: 0 }} />
                                        : face && !detail && <span aria-hidden style={{ alignSelf: 'flex-end', background: 'rgba(255,255,255,0.12)', borderRadius: 'var(--radius-md)', padding: 14 }}><User size={30} /></span>}
                                </div>
                            )}

                            {detail ? (
                                <>
                                    <div className="flex items-center" style={{ gap: 10, flexWrap: 'wrap', marginBottom: '1rem', fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}><StatusBadge status={detail.status} /> {new Date(detail.createdAt).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short' })}{detail.by ? ` · ${detail.by}` : ''}</div>
                                    {detail.warning && <div className="alert alert-warning" style={{ marginBottom: '1rem' }}>{detail.warning}</div>}
                                    {detail.message && <div className={`alert alert-${detail.status === 'not_found' ? 'warning' : 'danger'}`} style={{ marginBottom: '1rem' }}>{detail.message}</div>}
                                    {detail.status === 'processing' && <div className="alert alert-info" style={{ marginBottom: '1rem' }}>{detail.type === 'watchlist' ? 'Mono is still screening. This updates by itself; you can also close it and open it later from the list.' : 'No answer was recorded for this lookup.'}</div>}
                                    {detail.result && <Record_ value={detail.result} />}
                                    <h3 style={{ fontSize: 'var(--text-sm)', margin: '1.25rem 0 0.5rem' }}>What was searched</h3>
                                    <Record_ value={Object.fromEntries([...Object.entries(detail.input).filter(([k]) => k !== 'type' && k !== 'bankCode'), ...(detail.reason ? [['reason', detail.reason]] : [])])} />
                                    {photo && <p style={{ ...hint, marginTop: '1rem' }}>The photo is shown only now; it isn&apos;t saved.</p>}
                                    {error && <div className="alert alert-danger" style={{ marginTop: '1rem' }}>{error}</div>}
                                    <div className="flex justify-end" style={{ gap: '0.75rem', marginTop: '1.25rem', flexWrap: 'wrap' }}>
                                        {detail.report && <button className="btn btn-outline" onClick={report} disabled={busy}><Download size={16} /> {busy ? 'Getting the PDF…' : `${detail.report} (PDF)`}</button>}
                                        <button className="btn btn-primary" onClick={onClose}>Done</button>
                                    </div>
                                </>
                            ) : bvn ? (
                                <form onSubmit={(e) => { e.preventDefault(); if (bvn.sent) confirmCode(); else sendCode(); }}>
                                    <p style={{ fontSize: 'var(--text-sm)', marginBottom: '0.75rem' }}>The BVN owner must agree: a code goes to them, and they read it out to you. You have 10 minutes.</p>
                                    <label style={label}><span className="form-label">Send the code to</span>
                                        <select className="form-input" value={bvn.method} onChange={(e) => setBvn({ ...bvn, method: e.target.value, sent: false })}>{bvn.methods.map((m) => <option key={m.method} value={m.method}>{m.method === 'alternate_phone' ? 'Another phone number' : m.hint || m.method}</option>)}</select>
                                    </label>
                                    {bvn.method === 'alternate_phone' && field('phone', 'Phone number', { type: 'tel', placeholder: '0803 123 4567' })}
                                    {bvn.sent && field('code', 'Code from the BVN owner', { inputMode: 'numeric', maxLength: 8, autoFocus: true })}
                                    {error && <div className="alert alert-danger" style={{ marginBottom: '0.75rem' }}>{error}</div>}
                                    <div className="flex justify-end" style={{ gap: '0.75rem' }}>
                                        {bvn.sent && <button type="button" className="btn btn-ghost" onClick={sendCode} disabled={busy}>Send again</button>}
                                        <button className="btn btn-primary" disabled={busy}>{busy ? 'Please wait…' : bvn.sent ? 'See the details' : 'Send code'}</button>
                                    </div>
                                </form>
                            ) : type && (
                                <form onSubmit={run}>
                                    {type === 'cac' && <><span className="form-label">Registration number</span><Segments name="Kind of registration" value={form.kind} options={CAC_KINDS.map((k) => [k, k])} onChange={(v) => set('kind', v)} />{field('number', `${form.kind} number`, { maxLength: 20 }, CAC_KIND_HINT[form.kind as CacKind])}</>}
                                    {type === 'bvn' && field('number', 'BVN', { inputMode: 'numeric', maxLength: 14 }, 'The owner gets a code and must read it out to you.')}
                                    {type === 'nin' && field('number', 'NIN or virtual NIN', { maxLength: 24 }, 'A NIN has 11 digits. A virtual NIN has 16 letters and numbers.')}
                                    {type === 'account' && <>
                                        <label style={label}><span className="form-label">Bank</span><select className="form-input" required value={form.bankCode ?? ''} onChange={(e) => set('bankCode', e.target.value)}><option value="">{banks ? 'Choose the bank…' : 'Loading banks…'}</option>{(banks ?? []).map((b) => <option key={b.code} value={b.code}>{b.name}</option>)}</select></label>
                                        {field('number', 'Account number', { inputMode: 'numeric', maxLength: 12 })}
                                    </>}
                                    {type === 'drivers_licence' && <>{field('number', 'Licence number', { maxLength: 30 })}<div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>{field('firstName', 'First name')}{field('lastName', 'Last name')}</div>{dob}</>}
                                    {type === 'passport' && <>{field('number', 'Passport number', { maxLength: 12 })}{field('lastName', 'Last name', {}, 'As written on the passport.')}{dob}</>}
                                    {type === 'tin' && <><span className="form-label">Search with</span><Segments name="Search with" value={form.channel} options={[['TIN', 'TIN'], ['CAC', 'CAC number']]} onChange={(v) => set('channel', v)} />{field('number', form.channel === 'TIN' ? 'TIN' : 'CAC number', { maxLength: 20 })}</>}
                                    {type === 'watchlist' && <><span className="form-label">Who to screen</span><Segments name="Who to screen" value={form.subject} options={[['person', 'Person'], ['company', 'Company']]} onChange={(v) => set('subject', v)} />
                                        {form.subject === 'person' ? <>{field('name', 'Full name')}{dob}
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}><label style={label}><span className="form-label">Gender</span><select className="form-input" required value={form.gender ?? ''} onChange={(e) => set('gender', e.target.value)}><option value="">Choose…</option><option value="male">Male</option><option value="female">Female</option></select></label>{countries}</div>
                                            {field('bvn', 'BVN (optional)', { required: false, inputMode: 'numeric', maxLength: 14 })}</> : <>{field('name', 'Company name')}{countries}{field('address', 'Address')}</>}</>}
                                    {field('reason', 'Reason (optional, kept in the audit log)', { required: false, maxLength: 300 })}
                                    {error && <div className="alert alert-danger" style={{ marginBottom: '0.75rem' }}>{error}</div>}
                                    <div className="flex items-center justify-between" style={{ gap: '0.75rem', flexWrap: 'wrap' }}><span style={hint}>{type === 'watchlist' ? 'Mono’s listed price is ₦1,000 per screening.' : 'Mono charges for this lookup.'}</span><button className="btn btn-primary" disabled={busy}>{busy ? 'Asking Mono…' : 'Initiate lookup'}</button></div>
                                </form>
                            )}
                            {error && !detail && !type && <div className="alert alert-danger">{error}</div>}
                        </>
                    )}
                </div>
            </div>
        </div>
    );
}
