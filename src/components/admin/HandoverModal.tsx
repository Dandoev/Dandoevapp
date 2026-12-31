'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import DirectDebitStatus from './DirectDebitStatus';
import QRCode from 'qrcode';
import { inColourFirst, sameColour } from '@/lib/bike-colours';

type Details = {
    loanId: string; reference: string; bike: string; image: string | null; customer: string; phone: string | null;
    chassisNumber: string | null; bikeSerialNumber: string | null; batteryNumber1: string | null; batteryNumber2: string | null;
    chargerNumber: string | null; imeiNumber: string | null;
};
type Done = { staffName: string; confirmedAt: string; method: 'qr' | 'code' | 'staff'; location: { latitude: number; longitude: number } | null };
type Unit = { id: string; chassisNumber: string; motorNumber: string | null; batterySerial: string | null; color: string | null };
type PickupInfo = { at: string; place: string | null; note: string | null };
type Status = { details: Details; disbursedAt: string | null; bikeColor?: string | null; pickup?: PickupInfo | null; units?: Unit[]; open: { staffName: string; createdAt: string; expiresAt: string; renews?: boolean; qr?: string; code?: string } | null; done: Done | null };
type Made = { qr: string; code: string; expiresAt: string };
const qrPicture = (qr: string) => QRCode.toDataURL(qr, { width: 320, margin: 1, errorCorrectionLevel: 'M' });

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

function numbers(d: Details): [string, string | null][] {
    return [
        ['Chassis / frame number', d.chassisNumber], ['Bike serial number', d.bikeSerialNumber],
        ['Battery number', d.batteryNumber1], ['Second battery', d.batteryNumber2],
        ['Charger number', d.chargerNumber], ['Tracker IMEI', d.imeiNumber],
    ];
}

/**
 * Hand over a bike: shows the bike's numbers with a one-time QR code and 6-digit code.
 * The rider scans it (or types the code) in the app and confirms; the screen updates when they do.
 * The code renews itself every few minutes (the server does it; each check shows the latest).
 * Print gives a handover sheet with the same QR and signature lines.
 */
export default function HandoverModal({ loanId, onClose, onDone }: { loanId: string; onClose: () => void; onDone: () => void }) {
    const [status, setStatus] = useState<Status | null>(null);
    const [qrPic, setQrPic] = useState<{ qr: string; image: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const doneSeen = useRef(false);
    const [editing, setEditing] = useState<Record<string, string> | null>(null);
    // Always the code the server has open now, so the screen never shows one that stopped working.
    const open = status?.open;
    const made: Made | null = open?.qr && open.code && !status?.done ? { qr: open.qr, code: open.code, expiresAt: open.expiresAt } : null;
    const madeQr = made?.qr;
    const qrImage = qrPic && qrPic.qr === madeQr ? qrPic.image : null;

    // Move the pickup appointment (the rider is told).
    const [moving, setMoving] = useState<{ date: string; time: string; place: string } | null>(null);
    const startMove = (p: PickupInfo | null | undefined) => {
        const base = p ? new Date(Date.parse(p.at) + 3600_000).toISOString() : new Date(Date.now() + 3600_000 + 24 * 3600_000).toISOString();
        setMoving({ date: base.slice(0, 10), time: p ? base.slice(11, 16) : '10:00', place: p?.place ?? '' });
    };
    const saveMove = async () => {
        if (!moving) return;
        setBusy(true); setError(null);
        const res = await fetch(`/api/admin/loans/${loanId}/pickup`, {
            method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ at: new Date(`${moving.date}T${moving.time}:00+01:00`).toISOString(), place: moving.place.trim() || undefined }),
        });
        const body = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) { setError(body.error || 'Could not change the date.'); return; }
        setMoving(null);
        load();
    };
    const pickUnit = (unitId: string) => {
        const u = status?.units?.find(x => x.id === unitId);
        if (!u || !editing) return;
        setEditing({ ...editing, chassisNumber: u.chassisNumber, bikeSerialNumber: u.motorNumber || editing.bikeSerialNumber, batteryNumber1: u.batterySerial || editing.batteryNumber1 });
    };

    const startEdit = (d: Details) => setEditing({
        chassisNumber: d.chassisNumber ?? '', bikeSerialNumber: d.bikeSerialNumber ?? '', batteryNumber1: d.batteryNumber1 ?? '',
        batteryNumber2: d.batteryNumber2 ?? '', chargerNumber: d.chargerNumber ?? '', imeiNumber: d.imeiNumber ?? '',
    });

    const saveNumbers = async () => {
        if (!editing) return;
        setBusy(true); setError(null);
        const res = await fetch(`/api/admin/loans/${loanId}/handover`, {
            method: 'PATCH', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(editing),
        });
        const body = await res.json().catch(() => ({}));
        setBusy(false);
        if (!res.ok) { setError(body.error || 'Could not save the numbers.'); return; }
        setEditing(null);
        load();
    };

    const loadedOnce = useRef(false);
    const latest = useRef(0);
    const load = useCallback(async () => {
        const turn = ++latest.current;
        const res = await fetch(`/api/admin/loans/${loanId}/handover`, { credentials: 'same-origin' }).catch(() => null);
        const body = res ? await res.json().catch(() => ({})) : {};
        // A newer check has started (e.g. after saving numbers): this answer may be out of date.
        if (turn !== latest.current) return;
        // A failed check while waiting for the rider (slow network, a restart) is not shown:
        // the next check, 4 seconds later, picks up where it left off.
        if (!res || !res.ok) { if (!loadedOnce.current) setError(body.error || 'Could not load the handover.'); return; }
        loadedOnce.current = true;
        setError(null);
        setStatus(body);
        if (body.done && !doneSeen.current) { doneSeen.current = true; onDone(); }
    }, [loanId, onDone]);

    useEffect(() => {
        let live = true;
        const turn = ++latest.current;
        fetch(`/api/admin/loans/${loanId}/handover`, { credentials: 'same-origin' })
            .then(async r => ({ ok: r.ok, body: await r.json().catch(() => ({})) }))
            .then(({ ok, body }) => {
                if (!live || turn !== latest.current) return;
                if (!ok) { setError(body.error || 'Could not load the handover.'); return; }
                loadedOnce.current = true;
                setError(null);
                setStatus(body);
            })
            .catch(() => {});
        return () => { live = false; };
    }, [loanId]);

    // The picture of the open QR code, drawn again when the code is renewed.
    useEffect(() => {
        if (!madeQr) return;
        let live = true;
        qrPicture(madeQr).then(image => { if (live) setQrPic({ qr: madeQr, image }); }).catch(() => {});
        return () => { live = false; };
    }, [madeQr]);

    // While a code is showing, check every few seconds whether the rider has confirmed (and for a renewed code).
    const waiting = !!made;
    useEffect(() => {
        if (!waiting) return;
        const t = setInterval(load, 4000);
        return () => clearInterval(t);
    }, [waiting, load]);

    const makeCode = async () => {
        if (status?.open && !confirm('A code is already open for this bike. Make a new one? The old QR and code stop working.')) return;
        setBusy(true); setError(null);
        const res = await fetch(`/api/admin/loans/${loanId}/handover`, { method: 'POST', credentials: 'same-origin' });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) { setBusy(false); setError(body.error || 'Could not make a code.'); return; }
        await load();
        setBusy(false);
    };

    const cancelCode = async () => {
        if (!confirm('Cancel this code? The rider will not be able to use it.')) return;
        await fetch(`/api/admin/loans/${loanId}/handover`, { method: 'DELETE', credentials: 'same-origin' });
        load();
    };

    const printSheet = async () => {
        if (!status || !made) return;
        const d = status.details;
        const rows = numbers(d).filter(([, v]) => v).map(([k, v]) => `<tr><td>${esc(k)}</td><td><b>${esc(v!)}</b></td></tr>`).join('');
        const w = window.open('', '_blank', 'width=800,height=1000');
        if (!w) { alert('Allow pop-ups to print the handover sheet.'); return; }
        // The code on paper must not renew itself: the server keeps this one and says which it is.
        setError(null);
        let sheet: Made, sheetImage: string;
        try {
            const res = await fetch(`/api/admin/loans/${loanId}/handover?print=1`, { method: 'POST', credentials: 'same-origin' });
            const body = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(body.error);
            sheet = body;
            sheetImage = await qrPicture(sheet.qr);
        } catch (e) {
            w.close();
            setError((e as Error).message || 'Could not print the handover sheet.');
            return;
        }
        load();
        w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>Bike handover ${esc(d.reference)}</title>
<style>body{font-family:Segoe UI,Helvetica,Arial,sans-serif;color:#1A1D3A;max-width:720px;margin:24px auto;padding:0 16px}
h1{font-size:22px;margin:0 0 4px;color:#2E3192}table{width:100%;border-collapse:collapse;margin:12px 0}td{padding:7px 4px;border-bottom:1px solid #E1E3EF;font-size:14px}
.qr{text-align:center;margin:18px 0;padding:16px;border:2px dashed #2E3192;border-radius:12px}.code{font-size:34px;letter-spacing:.3em;font-weight:800}
.sig{display:flex;gap:24px;margin-top:40px}.sig div{flex:1;border-top:1px solid #1A1D3A;padding-top:6px;font-size:13px}small{color:#5B6078}
@media print{button{display:none}}</style></head><body>
<button onclick="window.print()" style="float:right;padding:8px 14px">Print</button>
<h1>DandoEv bike handover</h1><small>Plan ref. ${esc(d.reference)} · made ${esc(when(new Date().toISOString()))}</small>
<table><tr><td>Rider</td><td><b>${esc(d.customer)}</b>${d.phone ? ` · ${esc(d.phone)}` : ''}</td></tr><tr><td>Bike</td><td><b>${esc(d.bike)}</b></td></tr>${rows}</table>
<div class="qr"><div style="font-weight:700;margin-bottom:8px">Rider: open the DandoEv app → “I’ve picked up my bike” → scan this code</div>
<img src="${sheetImage}" width="240" height="240" alt="Handover QR code"><div style="margin-top:8px">or enter the code</div><div class="code">${esc(sheet.code)}</div>
<small>Works once, only in ${esc(d.customer)}’s account. Valid until ${esc(when(sheet.expiresAt))}.</small></div>
<p style="font-size:13px">By confirming in the app, the rider agrees they have received the bike with the numbers above in good condition. Payments start on the day of confirmation.</p>
<div class="sig"><div>Handed over by (staff name &amp; signature)</div><div>Received by (rider signature)</div><div>Date</div></div>
</body></html>`);
        w.document.close();
    };

    const d = status?.details;
    const done = status?.done;

    return (
        <div role="dialog" aria-modal="true" onClick={onClose} style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.45)', zIndex: 70, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
            <div className="card" onClick={e => e.stopPropagation()} style={{ width: 'min(760px, 100%)', maxHeight: '92vh', overflowY: 'auto', padding: '1.5rem' }}>
                <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
                    <h3 style={{ fontWeight: 700, fontSize: 'var(--text-lg)' }}>Assign bike &amp; hand over</h3>
                    <button className="btn btn-sm btn-ghost" onClick={onClose}>Close</button>
                </div>

                {error && <div className="alert alert-error" style={{ marginBottom: '1rem', fontSize: 'var(--text-sm)' }}>{error}</div>}
                {!d ? <div style={{ color: 'var(--gray-500)' }}>Loading…</div> : (
                    <>
                        <div style={{ fontSize: 'var(--text-sm)', marginBottom: '0.75rem' }}>
                            <strong>{d.customer}</strong>{d.phone ? ` · ${d.phone}` : ''} · {d.bike} · ref. {d.reference}
                        </div>

                        {!done && !status?.disbursedAt && <DirectDebitStatus loanId={loanId} />}

                        {/* 1. Pickup appointment */}
                        {!done && !status?.disbursedAt && (
                            <div style={{ border: '1px solid var(--gray-200)', borderRadius: 'var(--radius-lg)', padding: '0.75rem 0.875rem', marginBottom: '0.75rem', fontSize: 'var(--text-sm)' }}>
                                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', marginBottom: 4 }}>1 · PICKUP APPOINTMENT</div>
                                {moving ? (
                                    <div className="flex gap-2" style={{ flexWrap: 'wrap', alignItems: 'flex-end' }}>
                                        <input className="form-input" type="date" value={moving.date} onChange={e => setMoving({ ...moving, date: e.target.value })} style={{ width: 160 }} />
                                        <input className="form-input" type="time" step={900} value={moving.time} onChange={e => setMoving({ ...moving, time: e.target.value })} style={{ width: 120 }} />
                                        <input className="form-input" value={moving.place} placeholder="Where (optional)" onChange={e => setMoving({ ...moving, place: e.target.value })} style={{ flex: 1, minWidth: 180 }} />
                                        <button className="btn btn-sm btn-primary" disabled={busy || !moving.date || !moving.time} onClick={saveMove}>Save &amp; tell the rider</button>
                                        <button className="btn btn-sm btn-ghost" onClick={() => setMoving(null)}>Cancel</button>
                                    </div>
                                ) : (
                                    <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                                        <span style={{ flex: 1 }}>
                                            {status?.pickup ? <>Rider told to come on <strong>{when(status.pickup.at)}</strong>{status.pickup.place ? <> at {status.pickup.place}</> : null}.</> : 'No pickup date set yet.'}
                                        </span>
                                        <button className="btn btn-sm btn-outline" onClick={() => startMove(status?.pickup)}>{status?.pickup ? 'Change date' : 'Set pickup date'}</button>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* 2. Assign the bike (on the day, in front of the rider) */}
                        {!done && !status?.disbursedAt && <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', margin: '0.25rem 0 4px' }}>2 · ASSIGN THE BIKE (UNBOX IT WITH THE RIDER, THEN ENTER ITS NUMBERS)</div>}
                        {editing ? (
                            <div style={{ background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', padding: '0.875rem', marginBottom: '1rem' }}>
                                {status?.bikeColor && <div style={{ fontSize: 'var(--text-sm)', marginBottom: '0.5rem' }}>The rider chose <strong>{status.bikeColor}</strong>.</div>}
                                {(status?.units?.length ?? 0) > 0 && (
                                    <label style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: '0.75rem' }}>
                                        <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' }}>Pick from the stock register ({status!.units!.length} in stock) or type below</span>
                                        <select className="form-input" defaultValue="" onChange={e => pickUnit(e.target.value)}>
                                            <option value="">Choose a bike…</option>
                                            {inColourFirst(status!.units!, status!.bikeColor).map(u => <option key={u.id} value={u.id}>{u.chassisNumber}{u.color ? ` · ${u.color}` : ''}{sameColour(u.color, status!.bikeColor) ? ' ✓' : ''}</option>)}
                                        </select>
                                    </label>
                                )}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem' }}>
                                    {([
                                        ['chassisNumber', 'Chassis / frame number *', 'e.g. 459505FKKO'], ['batteryNumber1', 'Battery number *', 'e.g. BATT-48V20AH-0192'],
                                        ['chargerNumber', 'Charger number *', 'e.g. CHG 594030'], ['batteryNumber2', 'Second battery', 'only if there is one'],
                                        ['bikeSerialNumber', 'Bike serial number', 'e.g. DAN 2026-001'], ['imeiNumber', 'Tracker IMEI', '15 digits'],
                                    ] as const).map(([k, label, ph]) => (
                                        <label key={k} style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                                            <span style={{ fontSize: 'var(--text-xs)', fontWeight: 600, color: 'var(--gray-600)' }}>{label}</span>
                                            <input className="form-input" value={editing[k]} placeholder={ph}
                                                inputMode={k === 'imeiNumber' ? 'numeric' : undefined}
                                                onChange={e => setEditing({ ...editing, [k]: k === 'imeiNumber' ? e.target.value.replace(/[^0-9]/g, '').slice(0, 15) : e.target.value })} />
                                        </label>
                                    ))}
                                </div>
                                <div className="flex gap-2" style={{ marginTop: '0.75rem' }}>
                                    <button className="btn btn-sm btn-primary" disabled={busy || !editing.chassisNumber.trim() || !editing.batteryNumber1.trim() || !editing.chargerNumber.trim() || (editing.imeiNumber !== '' && editing.imeiNumber.length !== 15)} onClick={saveNumbers}>
                                        {busy ? 'Saving…' : editing.imeiNumber !== '' && editing.imeiNumber.length !== 15 ? 'The IMEI is 15 digits' : 'Assign this bike'}
                                    </button>
                                    <button className="btn btn-sm btn-ghost" disabled={busy} onClick={() => setEditing(null)}>Cancel</button>
                                </div>
                            </div>
                        ) : (
                            <div style={{ background: 'var(--gray-50)', borderRadius: 'var(--radius-lg)', padding: '0.875rem', marginBottom: '1rem' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.5rem 1rem' }}>
                                    {numbers(d).map(([k, v]) => (
                                        <div key={k}><div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>{k}</div><div style={{ fontWeight: 700, fontFamily: 'monospace' }}>{v || '—'}</div></div>
                                    ))}
                                </div>
                                {!done && !status?.disbursedAt && (
                                    <button className="btn btn-sm btn-outline" style={{ marginTop: '0.75rem' }} onClick={() => startEdit(d)}>
                                        {d.chassisNumber ? '✎ Correct or add numbers (IMEI, batteries…)' : '🚲 Assign bike'}
                                    </button>
                                )}
                            </div>
                        )}

                        {done ? (
                            <div className="alert alert-success" style={{ fontSize: 'var(--text-sm)' }}>
                                <strong>✓ Handed over.</strong>{' '}
                                {done.method === 'staff'
                                    ? <>Marked received by {done.staffName} on {when(done.confirmedAt)} (not confirmed by the rider in the app).</>
                                    : <>The rider confirmed pickup on {when(done.confirmedAt)} by {done.method === 'qr' ? 'scanning the QR code' : 'entering the code'}{done.location ? ', location recorded' : ''}. Handed over by {done.staffName}. Payments started that day.</>}
                            </div>
                        ) : !d.chassisNumber ? (
                            <div className="alert alert-warning" style={{ fontSize: 'var(--text-sm)' }}><strong>3 · Rider confirms pickup</strong>: assign the bike above first. The rider checks its numbers in the app when they scan the QR code.</div>
                        ) : made && qrImage ? (
                            <div style={{ display: 'flex', gap: '1.5rem', flexWrap: 'wrap', alignItems: 'center' }}>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                <img src={qrImage} alt="Handover QR code" width={220} height={220} style={{ border: '1px solid var(--gray-200)', borderRadius: 12 }} />
                                <div style={{ flex: 1, minWidth: 220 }}>
                                    <div style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)' }}>Ask the rider to open the DandoEv app, tap <strong>I&apos;ve picked up my bike</strong> and scan this code, or enter:</div>
                                    <div style={{ fontSize: 36, fontWeight: 800, letterSpacing: '0.3em', margin: '0.5rem 0', color: 'var(--primary)' }}>{made.code}</div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>Works once, only in {d.customer}&apos;s account. {open?.renews ? 'A new code appears here by itself every few minutes.' : <>Valid until {when(made.expiresAt)}.</>}</div>
                                    <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: 4 }}>Changed the numbers above? The rider scans again to see the new ones.{open?.renews ? '' : ' Print the sheet again if you gave them one.'}</div>
                                    <div className="flex items-center gap-2" style={{ marginTop: '0.75rem', color: 'var(--gray-600)', fontSize: 'var(--text-sm)' }}>
                                        <span className="spinner" style={{ width: 14, height: 14 }} /> Waiting for the rider to confirm…
                                    </div>
                                    <div className="flex gap-2" style={{ marginTop: '0.75rem', flexWrap: 'wrap' }}>
                                        <button className="btn btn-sm btn-primary" onClick={printSheet}>🖨 Print handover sheet</button>
                                        <button className="btn btn-sm btn-outline" disabled={busy} onClick={makeCode}>New code</button>
                                        <button className="btn btn-sm btn-ghost" onClick={cancelCode}>Cancel code</button>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div>
                                <div style={{ fontSize: 'var(--text-xs)', fontWeight: 700, color: 'var(--gray-500)', marginBottom: 4 }}>3 · RIDER CONFIRMS PICKUP</div>
                                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--gray-600)', marginBottom: '0.75rem' }}>
                                    Check the bike&apos;s numbers above against the bike, then make a code. The rider scans it in their app and confirms: that records who handed it over and when, and starts their payments today.
                                    {status?.open && <> A code made by {status.open.staffName} is open until {when(status.open.expiresAt)}; making a new one cancels it.</>}
                                </p>
                                <button className="btn btn-primary" disabled={busy} onClick={makeCode}>{busy ? 'Making code…' : 'Show QR code'}</button>
                            </div>
                        )}
                    </>
                )}
            </div>
        </div>
    );
}
