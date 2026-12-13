'use client';

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { ExternalLink, ImagePlus, RotateCcw } from 'lucide-react';

type Placement = { x: number; y: number; width: number; rotate: number };
type Settings = {
    enabled: boolean; title: string; tagline: string; logoUrl: string; tintLogo: boolean; emblemOnly: boolean;
    showQr: boolean; qrUrl: string; qrCaption: string; color: 'white' | 'black' | 'brand';
    badgePng: string; placement: Placement; welcomeBikeId: string | null; updatedAt?: string;
};
type BikeRow = { id: string; name: string; brand: string; images: string[] };
type BikeBadge = { placement?: Placement; off?: boolean };

const COLORS: Record<Settings['color'], string> = { white: '#FFFFFF', black: '#111111', brand: '#2E3192' };
const card: React.CSSProperties = { padding: '1.5rem', marginBottom: '1rem' };
const label: React.CSSProperties = { display: 'flex', flexDirection: 'column', gap: 4, fontSize: 'var(--text-sm)' };
const DEFAULT_KEY = '__default__';

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        if (/^https?:/.test(src)) img.crossOrigin = 'anonymous';
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error('The logo could not be loaded.'));
        img.src = src;
    });
}

/**
 * Draws the badge like the battery print: logo, the name in bold with the tagline under it,
 * and the QR code with its caption running up its side. Returns a transparent PNG.
 */
async function drawBadge(s: Settings): Promise<string> {
    const H = 260;
    const ink = COLORS[s.color];
    const font = '"Segoe UI", Inter, Helvetica, Arial, sans-serif';
    const c = document.createElement('canvas');
    const g = c.getContext('2d')!;

    // Measure first.
    g.font = `700 120px ${font}`;
    const titleW = s.title ? g.measureText(s.title).width : 0;
    g.font = `italic 400 44px ${font}`;
    const tagW = s.tagline ? g.measureText(s.tagline).width : 0;

    let logo: HTMLCanvasElement | null = null;
    if (s.logoUrl) {
        const img = await loadImage(s.logoUrl);
        const cropH = s.emblemOnly && s.logoUrl === '/logo.png' ? Math.round(img.naturalHeight * 0.78) : img.naturalHeight;
        const size = H - 40;
        const w = Math.round((img.naturalWidth / cropH) * size);
        logo = document.createElement('canvas');
        logo.width = w; logo.height = size;
        const lg = logo.getContext('2d')!;
        lg.drawImage(img, 0, 0, img.naturalWidth, cropH, 0, 0, w, size);
        if (s.tintLogo) { lg.globalCompositeOperation = 'source-in'; lg.fillStyle = ink; lg.fillRect(0, 0, w, size); }
    }

    let qr: HTMLCanvasElement | null = null;
    if (s.showQr && s.qrUrl) {
        qr = document.createElement('canvas');
        // Black on a white tile so every phone camera can read it.
        await QRCode.toCanvas(qr, s.qrUrl, { width: H - 40, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#FFFFFF' } });
    }

    const gap = 34;
    const textW = Math.max(titleW, tagW);
    const captionW = qr && s.qrCaption ? 40 : 0;
    const width = Math.ceil((logo ? logo.width + gap : 0) + textW + (qr ? gap * 2 + captionW + qr.width : 0)) + 8;
    c.width = Math.max(width, 40);
    c.height = H;

    let x = 4;
    if (logo) { g.drawImage(logo, x, 20); x += logo.width + gap; }
    g.fillStyle = ink;
    g.textBaseline = 'alphabetic';
    if (s.title) { g.font = `700 120px ${font}`; g.fillText(s.title, x, s.tagline ? 150 : 170); }
    if (s.tagline) { g.font = `italic 400 44px ${font}`; g.fillText(s.tagline, x + 6, s.title ? 214 : 150); }
    x += textW + gap * 2;
    if (qr) {
        if (s.qrCaption) {
            g.save();
            g.translate(x + 28, H - 20);
            g.rotate(-Math.PI / 2);
            g.font = `600 22px ${font}`;
            g.fillText(s.qrCaption, 0, 0, H - 40);
            g.restore();
            x += captionW;
        }
        g.drawImage(qr, x, 20);
    }
    return c.toDataURL('image/png');
}

/** Admin → Bikes → Photo badge: the DandoEv print on bike photos in the shop and app. */
export default function BikeBadgePanel() {
    const [s, setS] = useState<Settings | null>(null);
    const [bikes, setBikes] = useState<BikeRow[]>([]);
    const [perBike, setPerBike] = useState<Record<string, BikeBadge>>({});
    const [editing, setEditing] = useState<string>(DEFAULT_KEY);
    const [place, setPlace] = useState<Placement>({ x: 50, y: 55, width: 30, rotate: 0 });
    const [preview, setPreview] = useState('');
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
    const [open, setOpen] = useState(false);
    const boxRef = useRef<HTMLDivElement>(null);
    const dragging = useRef(false);

    useEffect(() => {
        if (!open || s) return;
        fetch('/api/admin/bike-badge', { credentials: 'same-origin' })
            .then((r) => r.json())
            .then((d) => {
                setS(d.data.settings); setBikes(d.data.bikes); setPerBike(d.data.perBike); setPlace(d.data.settings.placement);
            })
            .catch(() => setMessage({ ok: false, text: 'Could not load the badge settings.' }));
    }, [open, s]);

    // Redraw the badge whenever its design changes.
    const design = s ? JSON.stringify([s.title, s.tagline, s.logoUrl, s.tintLogo, s.emblemOnly, s.showQr, s.qrUrl, s.qrCaption, s.color]) : '';
    useEffect(() => {
        if (!s) return;
        let live = true;
        drawBadge(s).then((png) => { if (live) setPreview(png); }).catch((e) => setMessage({ ok: false, text: (e as Error).message }));
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [design]);

    const pick = (key: string) => {
        setEditing(key);
        setMessage(null);
        if (!s) return;
        setPlace(key === DEFAULT_KEY ? s.placement : perBike[key]?.placement ?? s.placement);
    };

    if (!open) {
        return (
            <div className="card" style={card}>
                <div className="flex items-center justify-between" style={{ gap: 12, flexWrap: 'wrap' }}>
                    <div>
                        <h3 style={{ margin: 0 }}>DandoEv badge on bike photos</h3>
                        <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>Put the logo, “the future is here” and the QR code on the bike photos customers see, in the same place as on the battery.</p>
                    </div>
                    <button className="btn btn-outline btn-sm" onClick={() => setOpen(true)}>Set up the badge</button>
                </div>
            </div>
        );
    }
    if (!s) return <div className="card" style={card}>{message?.text ?? 'Loading the badge…'}</div>;

    const set = (patch: Partial<Settings>) => { setS({ ...s, ...patch }); setMessage(null); };
    const bike = editing === DEFAULT_KEY ? bikes.find((b) => b.images.length) : bikes.find((b) => b.id === editing);
    const photo = bike?.images[0] ?? null;
    const bikeOff = editing !== DEFAULT_KEY && perBike[editing]?.off;

    const moveTo = (clientX: number, clientY: number) => {
        const r = boxRef.current?.getBoundingClientRect();
        if (!r) return;
        const clamp = (n: number) => Math.round(Math.min(100, Math.max(0, n)) * 10) / 10;
        setPlace((p) => ({ ...p, x: clamp(((clientX - r.left) / r.width) * 100), y: clamp(((clientY - r.top) / r.height) * 100) }));
    };

    const uploadLogo = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return setMessage({ ok: false, text: 'Use a PNG, JPG or WebP logo (PNG with a clear background looks best).' });
        if (file.size > 1024 * 1024) return setMessage({ ok: false, text: 'The logo must be 1 MB or smaller.' });
        const reader = new FileReader();
        reader.onload = () => set({ logoUrl: String(reader.result), emblemOnly: false });
        reader.readAsDataURL(file);
    };

    const call = async (url: string, body: unknown, done: string) => {
        setBusy(true);
        setMessage(null);
        try {
            const r = await fetch(url, { method: 'PUT', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
            const d = await r.json().catch(() => ({}));
            if (!r.ok) throw new Error(d.error || 'Could not save.');
            setMessage({ ok: true, text: done });
            return d;
        } catch (err) {
            setMessage({ ok: false, text: (err as Error).message });
            return null;
        } finally {
            setBusy(false);
        }
    };

    const saveDesign = async () => {
        const body = { ...s, badgePng: preview, placement: editing === DEFAULT_KEY ? place : s.placement };
        delete (body as Partial<Settings>).updatedAt;
        const d = await call('/api/admin/bike-badge', body, s.enabled ? 'Saved. The shop and app now show the badge on bike photos.' : 'Saved. The badge is switched off, so photos show as they are.');
        if (d) setS(d.data.settings);
    };
    const saveBike = async (value: BikeBadge) => {
        const d = await call(`/api/admin/bike-badge/${editing}`, value, value.off ? 'This bike’s photos show no badge.' : value.placement ? 'Saved this bike’s badge position.' : 'This bike uses the default position again.');
        if (d) {
            const next = { ...perBike };
            if (value.off || value.placement) next[editing] = value; else delete next[editing];
            setPerBike(next);
            if (!value.placement && !value.off) setPlace(s.placement);
        }
    };

    const num = (k: keyof Placement, min: number, max: number, step = 1, unit = '') => (
        <label style={label}>
            <span>{{ x: 'Across', y: 'Down', width: 'Size', rotate: 'Angle' }[k]}: <strong>{place[k]}{unit}</strong></span>
            <input type="range" min={min} max={max} step={step} value={place[k]} onChange={(e) => setPlace({ ...place, [k]: Number(e.target.value) })} />
        </label>
    );

    return (
        <div className="card" style={card}>
            <div className="flex items-center justify-between" style={{ gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>DandoEv badge on bike photos</h3>
                <label className="flex items-center gap-2" style={{ fontWeight: 600 }}>
                    <input type="checkbox" checked={s.enabled} onChange={(e) => set({ enabled: e.target.checked })} /> Show the badge in the shop and app
                </label>
            </div>
            <p style={{ margin: '0 0 16px', fontSize: 'var(--text-sm)', color: 'var(--gray-500)' }}>
                Your original photos are not changed. Customers see a copy with the badge on it; switch it off and they see the originals again.
            </p>

            <div style={{ display: 'grid', gridTemplateColumns: 'minmax(260px, 340px) 1fr', gap: 24, alignItems: 'start' }}>
                {/* ---- Design ---- */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <label style={label}>Name<input className="input" value={s.title} maxLength={40} onChange={(e) => set({ title: e.target.value })} /></label>
                    <label style={label}>Line under it<input className="input" value={s.tagline} maxLength={60} onChange={(e) => set({ tagline: e.target.value })} /></label>
                    <div style={label}>
                        <span>Logo</span>
                        <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                            <label className="btn btn-ghost btn-sm" style={{ cursor: 'pointer' }}><ImagePlus size={14} /> Upload<input type="file" accept="image/png,image/jpeg,image/webp" hidden onChange={uploadLogo} /></label>
                            <button className="btn btn-ghost btn-sm" onClick={() => set({ logoUrl: '/logo.png', emblemOnly: true })}><RotateCcw size={14} /> DandoEv logo</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => set({ logoUrl: '' })}>No logo</button>
                        </div>
                        <label className="flex items-center gap-2"><input type="checkbox" checked={s.tintLogo} onChange={(e) => set({ tintLogo: e.target.checked })} /> Logo in the same colour as the writing</label>
                        {s.logoUrl === '/logo.png' && <label className="flex items-center gap-2"><input type="checkbox" checked={s.emblemOnly} onChange={(e) => set({ emblemOnly: e.target.checked })} /> Round emblem only (no word under it)</label>}
                    </div>
                    <label style={label}>Colour
                        <select className="input" value={s.color} onChange={(e) => set({ color: e.target.value as Settings['color'] })}>
                            <option value="white">White (for dark batteries)</option>
                            <option value="black">Black (for light parts)</option>
                            <option value="brand">DandoEv blue</option>
                        </select>
                    </label>
                    <label className="flex items-center gap-2"><input type="checkbox" checked={s.showQr} onChange={(e) => set({ showQr: e.target.checked })} /> QR code</label>
                    {s.showQr && (
                        <>
                            <label style={label}>QR opens<input className="input" value={s.qrUrl} maxLength={300} onChange={(e) => set({ qrUrl: e.target.value })} placeholder="https://dandoev.com" /></label>
                            <label style={label}>Words beside the QR<input className="input" value={s.qrCaption} maxLength={40} onChange={(e) => set({ qrCaption: e.target.value })} /></label>
                        </>
                    )}
                    <label style={label}>Bike on the app’s welcome screen
                        <select className="input" value={s.welcomeBikeId ?? ''} onChange={(e) => set({ welcomeBikeId: e.target.value || null })}>
                            <option value="">Newest bike</option>
                            {bikes.filter((b) => b.images.length).map((b) => <option key={b.id} value={b.id}>{b.brand} {b.name}</option>)}
                        </select>
                    </label>
                    <div style={{ padding: 10, borderRadius: 8, background: s.color === 'white' ? '#1A1D3A' : '#F1F2F7' }}>
                        {preview ? <img src={preview} alt="Badge" style={{ width: '100%', display: 'block' }} /> : 'Drawing…'}
                    </div>
                </div>

                {/* ---- Position ---- */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, minWidth: 0 }}>
                    <label style={label}>Position for
                        <select className="input" value={editing} onChange={(e) => pick(e.target.value)}>
                            <option value={DEFAULT_KEY}>All bikes (default position)</option>
                            {bikes.map((b) => (
                                <option key={b.id} value={b.id} disabled={!b.images.length}>
                                    {b.brand} {b.name}{!b.images.length ? ' (no photo)' : perBike[b.id]?.off ? ' (no badge)' : perBike[b.id]?.placement ? ' (own position)' : ''}
                                </option>
                            ))}
                        </select>
                    </label>
                    {photo ? (
                        <div style={{ background: 'var(--gray-100)', borderRadius: 12, padding: 12, textAlign: 'center' }}>
                            <div ref={boxRef} style={{ position: 'relative', display: 'inline-block', maxWidth: '100%', touchAction: 'none', userSelect: 'none' }}
                                onPointerMove={(e) => dragging.current && moveTo(e.clientX, e.clientY)}
                                onPointerUp={() => { dragging.current = false; }}
                                onPointerLeave={() => { dragging.current = false; }}>
                                <img src={photo} alt={bike?.name} draggable={false} style={{ display: 'block', maxWidth: '100%', maxHeight: 440 }} />
                                {preview && !bikeOff && (
                                    <img src={preview} alt="" draggable={false}
                                        onPointerDown={(e) => { dragging.current = true; (e.target as HTMLElement).setPointerCapture?.(e.pointerId); }}
                                        onPointerMove={(e) => dragging.current && moveTo(e.clientX, e.clientY)}
                                        onPointerUp={() => { dragging.current = false; }}
                                        style={{ position: 'absolute', left: `${place.x}%`, top: `${place.y}%`, width: `${place.width}%`, transform: `translate(-50%, -50%) rotate(${place.rotate}deg)`, cursor: 'move', outline: '1px dashed rgba(46,49,146,.6)' }} />
                                )}
                            </div>
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: 6 }}>Drag the badge onto the battery, then set its size and angle.</div>
                        </div>
                    ) : (
                        <div style={{ color: 'var(--gray-500)' }}>Add a photo to a bike to place the badge.</div>
                    )}
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 12 }}>
                        {num('width', 5, 100, 1, '%')}
                        {num('rotate', -180, 180, 1, '°')}
                        {num('x', 0, 100, 0.5, '%')}
                        {num('y', 0, 100, 0.5, '%')}
                    </div>
                    <div className="flex items-center gap-2" style={{ flexWrap: 'wrap' }}>
                        {editing === DEFAULT_KEY ? (
                            <button className="btn btn-primary btn-sm" disabled={busy || !preview} onClick={saveDesign}>{busy ? 'Saving…' : 'Save badge and default position'}</button>
                        ) : (
                            <>
                                <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => saveBike({ placement: place })}>Save position for this bike</button>
                                <button className="btn btn-ghost btn-sm" disabled={busy || !perBike[editing]} onClick={() => saveBike({})}>Use the default</button>
                                <button className="btn btn-ghost btn-sm" disabled={busy || bikeOff} onClick={() => saveBike({ off: true })}>No badge on this bike</button>
                                <button className="btn btn-outline btn-sm" disabled={busy || !preview} onClick={saveDesign}>Save badge design</button>
                            </>
                        )}
                        {bike && s.enabled && s.updatedAt && (
                            <a className="btn btn-ghost btn-sm" href={`/api/bikes/${bike.id}/photo/0?v=${Date.now()}`} target="_blank" rel="noreferrer"><ExternalLink size={14} /> See the finished photo</a>
                        )}
                    </div>
                    {message && <div style={{ fontSize: 'var(--text-sm)', color: message.ok ? 'var(--success)' : 'var(--danger)' }}>{message.text}</div>}
                </div>
            </div>
        </div>
    );
}
