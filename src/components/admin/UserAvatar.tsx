'use client';

import { useState } from 'react';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '•';

/**
 * The customer's profile photo (from private storage, via a short-lived link), or their
 * initials when they haven't added one. Click it to see the photo full size.
 */
export default function UserAvatar({ userId, name, size = 40 }: { userId: string | null | undefined; name: string; size?: number }) {
    const [failed, setFailed] = useState(!userId);
    const [open, setOpen] = useState(false);
    const [isPhoto, setIsPhoto] = useState(false); // false while it's the server's initials image (96×96)
    const src = userId ? `/api/admin/users/${userId}/photo` : '';
    const box: React.CSSProperties = {
        width: size, height: size, borderRadius: '50%', flexShrink: 0, overflow: 'hidden',
        display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--primary)', color: 'var(--white)',
        fontWeight: 700, fontSize: size * 0.36,
    };
    if (failed) return <div style={box} aria-label={name}>{initials(name)}</div>;
    return (
        <>
            <button type="button" onClick={(e) => { e.stopPropagation(); if (isPhoto) setOpen(true); }} title={isPhoto ? `${name}: view photo` : `${name}: no photo yet`} style={{ ...box, padding: 0, border: 'none', cursor: isPhoto ? 'zoom-in' : 'default' }}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={src} alt={name} loading="lazy" onError={() => setFailed(true)}
                    onLoad={(e) => { const i = e.currentTarget; setIsPhoto(!(i.naturalWidth === 96 && i.naturalHeight === 96)); }} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            </button>
            {open && (
                <div role="dialog" aria-modal="true" onClick={(e) => { e.stopPropagation(); setOpen(false); }}
                    style={{ position: 'fixed', inset: 0, background: 'rgba(15,15,30,0.7)', zIndex: 100, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'zoom-out' }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt={name} style={{ maxWidth: '90vw', maxHeight: '85vh', borderRadius: 16, background: 'var(--white)' }} />
                </div>
            )}
        </>
    );
}
