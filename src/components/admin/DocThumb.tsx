'use client';

import { useState } from 'react';
import { FileText, X } from 'lucide-react';

/** Kind of file from its (signed) link: the path ends in the file's extension. */
const kindOf = (url: string) => {
    const path = url.split('?')[0].toLowerCase();
    if (/\.(jpe?g|png|webp|gif)$/.test(path)) return 'image';
    if (/\.(mp4|mov)$/.test(path)) return 'video';
    return 'file';
};

/**
 * A customer's uploaded file shown in place: images as a thumbnail that opens full size,
 * videos and PDFs as a tile that opens them. Links are short-lived (signed).
 */
export default function DocThumb({ url, label, size = 92 }: { url: string; label: string; size?: number }) {
    const [open, setOpen] = useState(false);
    const [broken, setBroken] = useState(false);
    const kind = broken ? 'file' : kindOf(url);

    return (
        <>
            <button type="button" onClick={() => (kind === 'image' ? setOpen(true) : window.open(url, '_blank', 'noopener'))} title={label}
                style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: 4, padding: 0, border: 'none', background: 'none', cursor: 'pointer', width: size }}>
                <span style={{ width: size, height: size, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--gray-200)', background: 'var(--gray-50)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {kind === 'image'
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={url} alt={label} onError={() => setBroken(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', color: 'var(--primary)', fontSize: 'var(--text-xs)', fontWeight: 600 }}><FileText size={26} />{kind === 'video' ? 'Video' : 'Open'}</span>}
                </span>
                <span style={{ fontSize: 11, color: 'var(--gray-600)', lineHeight: 1.2, textAlign: 'center', maxWidth: size }}>{label}</span>
            </button>
            {open && (
                <div role="dialog" aria-modal="true" onClick={() => setOpen(false)}
                    style={{ position: 'fixed', inset: 0, zIndex: 90, background: 'rgba(10,10,20,0.85)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '2rem' }}>
                    <button type="button" aria-label="Close" onClick={() => setOpen(false)} style={{ position: 'absolute', top: 16, right: 16, background: 'rgba(255,255,255,0.15)', border: 'none', borderRadius: 999, padding: 8, color: '#fff', cursor: 'pointer' }}><X size={22} /></button>
                    <div onClick={(e) => e.stopPropagation()} style={{ textAlign: 'center' }}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={url} alt={label} style={{ maxWidth: '90vw', maxHeight: '80vh', borderRadius: 8, background: '#fff' }} />
                        <div style={{ color: '#fff', marginTop: 10, fontSize: 14 }}>{label} · <a href={url} target="_blank" rel="noreferrer" style={{ color: '#9ec5ff' }}>Open original</a></div>
                    </div>
                </div>
            )}
        </>
    );
}
