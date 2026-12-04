'use client';

import { useState } from 'react';
import { CheckCircle2, Clock, AlertTriangle, Upload } from 'lucide-react';

export type DocState = 'not_started' | 'pending' | 'verified' | 'rejected' | 'needs_info' | 'expired';

const STATE_TEXT: Record<DocState, string> = {
    not_started: '',
    pending: 'Uploaded — waiting for review',
    verified: 'Verified',
    rejected: 'Not accepted — please upload a new one',
    needs_info: 'Please upload a clearer one',
    expired: 'Expired — please upload a new one',
};

/**
 * Upload one KYC document to private storage via /api/kyc/documents/upload.
 */
export default function DocumentUpload({
    id, type, label, hint, accept, capture, state, disabled, onUploaded,
}: {
    id: string;
    type: string;
    label: string;
    hint: string;
    accept: string;
    capture?: 'user' | 'environment';
    state: DocState;
    disabled?: boolean;
    onUploaded: () => void;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const upload = async (file: File | undefined) => {
        if (!file) return;
        setBusy(true);
        setError('');
        const body = new FormData();
        body.set('type', type);
        body.set('file', file);
        try {
            const res = await fetch('/api/kyc/documents/upload', { method: 'POST', body, credentials: 'same-origin' });
            const d = await res.json().catch(() => ({}));
            if (!res.ok) setError(d.error || 'Upload failed. Please try again.');
            else onUploaded();
        } catch {
            setError('Could not reach DandoEv. Check your connection.');
        } finally {
            setBusy(false);
        }
    };

    const done = state === 'pending' || state === 'verified';
    const bad = state === 'rejected' || state === 'needs_info' || state === 'expired';
    const canUpload = !disabled && !busy && state !== 'verified';

    return (
        <div>
            <label htmlFor={id} style={{
                display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem',
                borderRadius: 'var(--radius-xl)', cursor: canUpload ? 'pointer' : 'default', opacity: disabled ? 0.5 : 1,
                border: done ? '2px solid var(--success)' : bad ? '2px solid var(--danger)' : '2px dashed var(--gray-300)',
                background: done ? 'var(--success-bg)' : bad ? 'var(--danger-bg)' : 'var(--gray-50)',
            }}>
                <span style={{ display: 'flex', color: done ? 'var(--success)' : bad ? 'var(--danger)' : 'var(--gray-400)' }}>
                    {state === 'verified' ? <CheckCircle2 size={28} /> : state === 'pending' ? <Clock size={28} /> : bad ? <AlertTriangle size={28} /> : <Upload size={28} />}
                </span>
                <span style={{ flex: 1, minWidth: 0 }}>
                    <span style={{ display: 'block', fontWeight: 600, fontSize: 'var(--text-sm)' }}>{label}</span>
                    <span style={{ display: 'block', fontSize: 'var(--text-xs)', color: 'var(--gray-500)' }}>
                        {busy ? 'Uploading…' : STATE_TEXT[state] || hint}
                    </span>
                </span>
                {done && state !== 'verified' && canUpload && <span style={{ fontSize: 'var(--text-xs)', color: 'var(--primary)', fontWeight: 600 }}>Replace</span>}
                <input id={id} type="file" accept={accept} capture={capture} disabled={!canUpload} style={{ display: 'none' }}
                    onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} />
            </label>
            {error && <div role="alert" style={{ marginTop: '0.4rem', fontSize: 'var(--text-sm)', color: 'var(--danger)' }}>{error}</div>}
        </div>
    );
}
