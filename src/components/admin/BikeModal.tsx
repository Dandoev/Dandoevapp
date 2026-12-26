'use client';

import { useState, useEffect } from 'react';
import { X, Loader2, ImagePlus, Star, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';

interface BikeModalProps {
    bike?: any; // If present, we are editing
    onClose: () => void;
    onSave: () => void;
}

const MAX_IMAGES = 8;
const MAX_IMAGE_MB = 5;

const toStr = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const optNum = (v: string) => (v.trim() === '' ? undefined : Number(v));
const optInt = (v: string) => (v.trim() === '' ? undefined : parseInt(v, 10));

export default function BikeModal({ bike, onClose, onSave }: BikeModalProps) {
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    // A new bike already saved whose photos failed: saving again only retries the photos.
    const [createdId, setCreatedId] = useState<string | null>(null);
    const [form, setForm] = useState({
        name: '', brand: '', model: '', description: '', price: '', category: '',
        stockQuantity: '0', availability: 'in_stock', bnplEligible: true, bnplMinDownPayment: '0',
        motorPower: '', batteryCapacity: '', batteryVolts: '', tyres: '', brakes: '', dashboard: '', maxLoadKg: '', rangeKm: '', topSpeed: '', weight: '', chargingTime: '',
        warranty: '', colors: '', features: '',
    });

    // Photos: saved ones (editing) and ones picked for a new bike (uploaded after it is created).
    const [images, setImages] = useState<string[]>([]);
    const [pendingFiles, setPendingFiles] = useState<File[]>([]);
    const [pendingPreviews, setPendingPreviews] = useState<string[]>([]);
    const [imageBusy, setImageBusy] = useState(false);
    /** The photo shown full size (index), or null. */
    const [viewing, setViewing] = useState<number | null>(null);

    useEffect(() => {
        if (bike) {
            setForm({
                name: bike.name || '',
                brand: bike.brand || '',
                model: bike.model || '',
                description: bike.description || '',
                price: toStr(bike.price),
                category: bike.category || '',
                stockQuantity: toStr(bike.stockQuantity ?? 0),
                availability: bike.availability || 'in_stock',
                bnplEligible: bike.bnplEligible !== undefined ? bike.bnplEligible : true,
                bnplMinDownPayment: toStr(bike.bnplMinDownPayment ?? 0),
                motorPower: toStr(bike.motorPower),
                batteryCapacity: toStr(bike.batteryCapacity),
                batteryVolts: toStr(bike.batteryVolts),
                tyres: toStr(bike.tyres),
                brakes: toStr(bike.brakes),
                dashboard: toStr(bike.dashboard),
                maxLoadKg: toStr(bike.maxLoadKg),
                rangeKm: toStr(bike.rangeKm),
                topSpeed: toStr(bike.topSpeed),
                weight: toStr(bike.weight),
                chargingTime: toStr(bike.chargingTime),
                warranty: bike.warranty || '',
                colors: (bike.colors || []).join(', '),
                features: (bike.features || []).join('\n'),
            });
            setImages(Array.isArray(bike.images) ? bike.images : []);
        }
    }, [bike]);

    // Previews for photos picked before the bike exists.
    useEffect(() => {
        const urls = pendingFiles.map(f => URL.createObjectURL(f));
        setPendingPreviews(urls);
        return () => urls.forEach(u => URL.revokeObjectURL(u));
    }, [pendingFiles]);

    const u = (field: string, value: any) => setForm(prev => ({ ...prev, [field]: value }));

    const checkFiles = (files: File[], current: number): string | null => {
        if (current + files.length > MAX_IMAGES) return `A bike can have up to ${MAX_IMAGES} photos.`;
        const bad = files.find(f => !['image/jpeg', 'image/png', 'image/webp'].includes(f.type));
        if (bad) return `${bad.name}: please use JPG, PNG or WebP.`;
        const big = files.find(f => f.size > MAX_IMAGE_MB * 1024 * 1024);
        if (big) return `${big.name} is larger than ${MAX_IMAGE_MB} MB.`;
        return null;
    };

    const uploadImages = async (bikeId: string, files: File[]): Promise<string[] | null> => {
        const body = new FormData();
        files.forEach(f => body.append('files', f));
        let res: Response;
        try {
            res = await fetch(`/api/admin/bikes/${bikeId}/images`, { method: 'POST', body });
        } catch {
            setError('The photos could not be sent (network). Try again.');
            return null;
        }
        const d = await res.json().catch(() => ({}));
        if (!res.ok) {
            // e.g. too large for the server (413), unsupported format, storage not set up: say which.
            setError(d.error || (res.status === 413 ? 'The photos are too large. Use smaller images (under 5 MB each).' : `Could not upload the photos (HTTP ${res.status}).`));
            return null;
        }
        return d.data.images;
    };

    const onPickFiles = async (list: FileList | null) => {
        const files = Array.from(list || []);
        if (files.length === 0) return;
        setError('');
        const problem = checkFiles(files, bike ? images.length : pendingFiles.length);
        if (problem) { setError(problem); return; }

        if (!bike) { setPendingFiles(prev => [...prev, ...files]); return; }
        setImageBusy(true);
        try {
            const updated = await uploadImages(bike.id, files);
            if (updated) setImages(updated);
        } finally {
            setImageBusy(false);
        }
    };

    const removeImage = async (url: string) => {
        if (!bike || !confirm('Remove this photo?')) return;
        setImageBusy(true);
        try {
            const res = await fetch(`/api/admin/bikes/${bike.id}/images?url=${encodeURIComponent(url)}`, { method: 'DELETE' });
            const d = await res.json().catch(() => ({}));
            if (res.ok) setImages(d.data.images);
            else setError(d.error || 'Could not remove the photo.');
        } finally {
            setImageBusy(false);
        }
    };

    const makeMain = async (url: string) => {
        if (!bike) return;
        const order = [url, ...images.filter(i => i !== url)];
        setImageBusy(true);
        try {
            const res = await fetch(`/api/admin/bikes/${bike.id}/images`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ images: order }),
            });
            const d = await res.json().catch(() => ({}));
            if (res.ok) setImages(d.data.images);
            else setError(d.error || 'Could not reorder the photos.');
        } finally {
            setImageBusy(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoading(true);
        setError('');

        if (createdId) {
            try {
                const uploaded = await uploadImages(createdId, pendingFiles);
                if (uploaded) onSave();
                else setError((m) => `The bike is saved, but its photos still could not be uploaded: ${m || 'the upload failed'}.`);
            } finally {
                setLoading(false);
            }
            return;
        }

        const payload = {
            name: form.name,
            brand: form.brand,
            model: form.model || undefined,
            description: form.description || undefined,
            category: form.category || undefined,
            availability: form.availability,
            bnplEligible: form.bnplEligible,
            price: parseFloat(form.price),
            stockQuantity: parseInt(form.stockQuantity, 10),
            bnplMinDownPayment: parseInt(form.bnplMinDownPayment, 10),
            motorPower: optInt(form.motorPower),
            batteryCapacity: optInt(form.batteryCapacity),
            // null clears a box that was emptied
            batteryVolts: optInt(form.batteryVolts) ?? null,
            maxLoadKg: optInt(form.maxLoadKg) ?? null,
            tyres: form.tyres.trim() || null,
            brakes: form.brakes.trim() || null,
            dashboard: form.dashboard.trim() || null,
            rangeKm: optInt(form.rangeKm),
            topSpeed: optInt(form.topSpeed),
            weight: optNum(form.weight),
            chargingTime: optNum(form.chargingTime),
            warranty: form.warranty.trim() || undefined,
            colors: form.colors.split(',').map(s => s.trim()).filter(Boolean),
            features: form.features.split('\n').map(s => s.trim()).filter(Boolean),
        };

        try {
            const url = bike ? `/api/admin/bikes/${bike.id}` : '/api/admin/bikes';
            const res = await fetch(url, {
                method: bike ? 'PUT' : 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                setError(data.error === 'Validation failed' && Array.isArray(data.details)
                    ? data.details.map((d: any) => `${d.path || d.field || ''} ${d.message}`.trim()).join('; ')
                    : data.error || 'Failed to save bike details');
                return;
            }
            // A new bike: upload the photos picked before it existed.
            if (!bike && pendingFiles.length > 0 && data?.id) {
                setCreatedId(data.id);
                const uploaded = await uploadImages(data.id, pendingFiles);
                if (!uploaded) {
                    // Keep the dialog open so the reason is seen (it used to close straight away).
                    setError((e) => `The bike was saved, but its photos were not: ${e || 'the upload failed'}. Press Save to try the photos again, or close this and use Photos on the bike.`);
                    return;
                }
            }
            onSave();
        } catch (err) {
            setError('Network error. Please try again.');
        } finally {
            setLoading(false);
        }
    };

    const field = (key: keyof typeof form, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
        <div className="form-group">
            <label className="form-label" htmlFor={`bike-${key}`}>{label}</label>
            <input id={`bike-${key}`} className="form-input" value={form[key] as string} onChange={e => u(key, e.target.value)} {...props} />
        </div>
    );

    const photoCount = bike ? images.length : pendingFiles.length;

    const shown = bike ? images : pendingPreviews;
    const step = (d: number) => setViewing((v) => (v === null || !shown.length ? null : (v + d + shown.length) % shown.length));

    return (
        <>
        {viewing !== null && shown[viewing] && (
            <div role="dialog" aria-label="Photo" tabIndex={-1} ref={(el) => el?.focus()}
                onKeyDown={(e) => { if (e.key === 'Escape') setViewing(null); if (e.key === 'ArrowLeft') step(-1); if (e.key === 'ArrowRight') step(1); }}
                onClick={() => setViewing(null)}
                style={{ position: 'fixed', inset: 0, zIndex: 1100, background: 'rgba(10,12,30,0.92)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '3rem 4rem', outline: 'none' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={shown[viewing]} alt={`Photo ${viewing + 1}`} onClick={(e) => e.stopPropagation()}
                    style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: 12, background: '#fff' }} />
                <button type="button" aria-label="Close" onClick={() => setViewing(null)}
                    style={{ position: 'absolute', top: 16, right: 16, background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 999, padding: 8, cursor: 'pointer', color: '#fff', display: 'flex' }}><X size={22} /></button>
                {shown.length > 1 && (
                    <>
                        <button type="button" aria-label="Previous photo" onClick={(e) => { e.stopPropagation(); step(-1); }}
                            style={{ position: 'absolute', left: 16, top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 999, padding: 10, cursor: 'pointer', color: '#fff', display: 'flex' }}><ChevronLeft size={26} /></button>
                        <button type="button" aria-label="Next photo" onClick={(e) => { e.stopPropagation(); step(1); }}
                            style={{ position: 'absolute', right: 16, top: '50%', transform: 'translateY(-50%)', background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 999, padding: 10, cursor: 'pointer', color: '#fff', display: 'flex' }}><ChevronRight size={26} /></button>
                    </>
                )}
                <div style={{ position: 'absolute', bottom: 16, left: 0, right: 0, textAlign: 'center', color: 'rgba(255,255,255,0.8)', fontSize: 13 }}>
                    Photo {viewing + 1} of {shown.length}{viewing === 0 ? ' · Main' : ''}
                </div>
            </div>
        )}
        <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center',
            zIndex: 1000, padding: '1rem'
        }} onClick={onClose}>
            <div style={{
                background: 'var(--white)', padding: '2rem', borderRadius: 'var(--radius-2xl)',
                maxWidth: '680px', width: '100%', maxHeight: '90vh', overflowY: 'auto',
                position: 'relative', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)'
            }} onClick={e => e.stopPropagation()}>

                <button onClick={onClose} aria-label="Close" style={{
                    position: 'absolute', right: '1.5rem', top: '1.5rem',
                    background: 'none', border: 'none', cursor: 'pointer', color: 'var(--gray-400)'
                }}><X size={20} /></button>

                <h2 style={{ fontSize: 'var(--text-xl)', fontWeight: 800, marginBottom: '1.5rem' }}>
                    {bike ? 'Edit Bike' : 'Add New Bike'}
                </h2>

                {error && (
                    <div role="alert" style={{ padding: '0.75rem', background: '#FEE2E2', color: '#B91C1C', borderRadius: 'var(--radius-lg)', fontSize: 'var(--text-sm)', marginBottom: '1rem' }}>
                        {error}
                    </div>
                )}

                <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                    {/* ---- Photos ---- */}
                    <div>
                        <div className="flex justify-between items-center" style={{ marginBottom: '0.5rem' }}>
                            <span className="form-label" style={{ marginBottom: 0 }}>Photos ({photoCount}/{MAX_IMAGES})</span>
                            <span style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>First photo is the main one · JPG, PNG or WebP, up to {MAX_IMAGE_MB} MB</span>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: '0.5rem' }}>
                            {(bike ? images : pendingPreviews).map((src, i) => (
                                <div key={src} style={{ position: 'relative', aspectRatio: '1', borderRadius: 'var(--radius-lg)', overflow: 'hidden', border: i === 0 ? '2px solid var(--primary)' : '1px solid var(--gray-200)', background: 'var(--gray-50)' }}>
                                    <img src={src} alt={`Photo ${i + 1}`} title="Click to see the full photo" onClick={() => setViewing(i)}
                                        style={{ width: '100%', height: '100%', objectFit: 'contain', cursor: 'zoom-in' }} />
                                    {i === 0 && <span className="badge badge-primary" style={{ position: 'absolute', top: 4, left: 4, fontSize: 10 }}>Main</span>}
                                    <div style={{ position: 'absolute', bottom: 4, right: 4, display: 'flex', gap: 4 }}>
                                        {bike && i > 0 && (
                                            <button type="button" title="Make main photo" disabled={imageBusy} onClick={() => makeMain(src)}
                                                style={{ background: 'var(--white)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: 4, cursor: 'pointer', display: 'flex' }}>
                                                <Star size={14} />
                                            </button>
                                        )}
                                        <button type="button" title="Remove photo" disabled={imageBusy}
                                            onClick={() => (bike ? removeImage(src) : setPendingFiles(prev => prev.filter((_, j) => j !== i)))}
                                            style={{ background: 'var(--white)', border: '1px solid var(--gray-200)', borderRadius: 6, padding: 4, cursor: 'pointer', display: 'flex', color: 'var(--danger)' }}>
                                            <Trash2 size={14} />
                                        </button>
                                    </div>
                                </div>
                            ))}
                            {photoCount < MAX_IMAGES && (
                                <label htmlFor="bike-photos" style={{
                                    aspectRatio: '1', borderRadius: 'var(--radius-lg)', border: '2px dashed var(--gray-300)',
                                    display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4,
                                    cursor: imageBusy ? 'wait' : 'pointer', color: 'var(--gray-500)', fontSize: 'var(--text-xs)',
                                }}>
                                    {imageBusy ? <Loader2 className="animate-spin" size={20} /> : <ImagePlus size={20} />}
                                    {imageBusy ? 'Uploading…' : 'Add photos'}
                                    <input id="bike-photos" type="file" multiple accept="image/jpeg,image/png,image/webp" style={{ display: 'none' }}
                                        disabled={imageBusy} onChange={e => { onPickFiles(e.target.files); e.target.value = ''; }} />
                                </label>
                            )}
                        </div>
                        {!bike && pendingFiles.length > 0 && (
                            <div style={{ fontSize: 'var(--text-xs)', color: 'var(--gray-500)', marginTop: '0.25rem' }}>Photos upload when you save the bike.</div>
                        )}
                    </div>

                    {/* ---- Basics ---- */}
                    <div className="grid grid-2" style={{ gap: '1rem' }}>
                        {field('name', 'Name', { required: true, placeholder: 'e.g. Model X' })}
                        {field('brand', 'Brand', { required: true, placeholder: 'e.g. Dando' })}
                    </div>
                    <div className="grid grid-2" style={{ gap: '1rem' }}>
                        {field('model', 'Model (Optional)', { placeholder: 'e.g. 2026' })}
                        {field('category', 'Category', { placeholder: 'e.g. Delivery / Commuter' })}
                    </div>
                    <div className="grid grid-3" style={{ gap: '1rem' }}>
                        {field('price', 'Price (₦)', { type: 'number', required: true, min: 1, placeholder: '500000' })}
                        {field('stockQuantity', 'Stock Qty', { type: 'number', required: true, min: 0, placeholder: '10' })}
                        <div className="form-group">
                            <label className="form-label" htmlFor="bike-availability">Availability</label>
                            <select id="bike-availability" className="form-select" value={form.availability} onChange={e => u('availability', e.target.value)}>
                                <option value="in_stock">In Stock</option>
                                <option value="out_of_stock">Out of Stock</option>
                                <option value="pre_order">Pre Order</option>
                            </select>
                        </div>
                    </div>

                    <div className="form-group">
                        <label className="form-label" htmlFor="bike-description">Description</label>
                        <textarea id="bike-description" className="form-input" rows={3} value={form.description} onChange={e => u('description', e.target.value)} placeholder="Describe the bike..." style={{ resize: 'vertical' }} />
                    </div>

                    {/* ---- Specifications (shown on the bike page) ---- */}
                    <div>
                        <span className="form-label">Specifications</span>
                        <div className="grid grid-3" style={{ gap: '1rem' }}>
                            {field('motorPower', 'Motor (W)', { type: 'number', min: 0, placeholder: '1500' })}
                            {field('batteryVolts', 'Battery voltage (V)', { type: 'number', min: 0, max: 200, placeholder: '48' })}
                            {field('batteryCapacity', 'Battery size (Ah)', { type: 'number', min: 0, placeholder: '10' })}
                            {field('rangeKm', 'Range (km)', { type: 'number', min: 0, placeholder: '90' })}
                            {field('topSpeed', 'Top speed (km/h)', { type: 'number', min: 0, placeholder: '55' })}
                            {field('weight', 'Weight (kg)', { type: 'number', min: 0, step: '0.1', placeholder: '75' })}
                            {field('chargingTime', 'Charging (hours)', { type: 'number', min: 0, step: '0.5', placeholder: '5' })}
                            {field('maxLoadKg', 'Maximum load (kg)', { type: 'number', min: 0, placeholder: '150' })}
                            {field('tyres', 'Tyres', { maxLength: 120, placeholder: '29 inch all-terrain' })}
                            {field('brakes', 'Brakes', { maxLength: 120, placeholder: 'Front and rear disc' })}
                            {field('dashboard', 'Dashboard', { maxLength: 120, placeholder: 'Digital, with NFC card' })}
                        </div>
                    </div>
                    <div className="grid grid-2" style={{ gap: '1rem' }}>
                        {field('warranty', 'Warranty', { placeholder: 'e.g. 12 months' })}
                        {field('colors', 'Colours (comma-separated)', { placeholder: 'Black, Blue' })}
                    </div>
                    <div className="form-group">
                        <label className="form-label" htmlFor="bike-features">Features (one per line)</label>
                        <textarea id="bike-features" className="form-input" rows={3} value={form.features} onChange={e => u('features', e.target.value)} placeholder={'Hydraulic brakes\nLED headlight'} style={{ resize: 'vertical' }} />
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '2rem', padding: '1rem', background: 'var(--gray-50)', borderRadius: 'var(--radius-xl)' }}>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer', fontSize: 'var(--text-sm)' }}>
                            <input id="bike-bnpl" type="checkbox" checked={form.bnplEligible} onChange={e => u('bnplEligible', e.target.checked)} style={{ width: '16px', height: '16px', accentColor: 'var(--primary)' }} />
                            BNPL Eligible
                        </label>
                        {form.bnplEligible && (
                            <div className="form-group" style={{ marginBottom: 0, flex: 1 }}>
                                <label className="form-label" htmlFor="bike-bnplMinDownPayment" style={{ fontSize: '11px', marginBottom: '2px' }}>Min Downpayment (%)</label>
                                <input id="bike-bnplMinDownPayment" className="form-input" type="number" min={0} max={100} value={form.bnplMinDownPayment} onChange={e => u('bnplMinDownPayment', e.target.value)} style={{ padding: '0.375rem 0.75rem' }} />
                            </div>
                        )}
                    </div>

                    <div style={{ display: 'flex', gap: '1rem', marginTop: '1rem' }}>
                        <button type="button" onClick={onClose} className="btn btn-outline flex-1" disabled={loading}>Cancel</button>
                        <button type="submit" className="btn btn-primary flex-1 flex items-center justify-center gap-2" disabled={loading || imageBusy}>
                            {loading && <Loader2 className="animate-spin" size={16} />}
                            {loading ? 'Saving...' : 'Save Changes'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
        </>
    );
}
