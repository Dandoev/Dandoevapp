import { Smartphone } from 'lucide-react';

const ANDROID = process.env.NEXT_PUBLIC_ANDROID_APP_URL || 'https://play.google.com/store/apps/details?id=com.dandoev.mobile';
const IOS = process.env.NEXT_PUBLIC_IOS_APP_URL || '';

/** Where to get the DandoEv app (Android always; iPhone once NEXT_PUBLIC_IOS_APP_URL is set). */
export default function GetTheApp({ title = 'Get the DandoEv app', text = 'Apply for a plan, verify your identity, pick up your bike and pay, all from your phone. Sign in with the same account.' }: { title?: string; text?: string }) {
    return (
        <div className="card" style={{ padding: '1.5rem', borderRadius: 'var(--radius-2xl)', display: 'flex', gap: '1rem', alignItems: 'center', flexWrap: 'wrap', background: 'linear-gradient(135deg, #1A1D3A, #2E3192)', color: '#fff' }}>
            <span style={{ width: 48, height: 48, borderRadius: 14, background: 'rgba(255,255,255,0.12)', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}><Smartphone size={24} /></span>
            <div style={{ flex: 1, minWidth: 220 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--text-lg)' }}>{title}</div>
                <div style={{ opacity: 0.8, fontSize: 'var(--text-sm)' }}>{text}</div>
            </div>
            <div className="flex gap-2" style={{ flexWrap: 'wrap' }}>
                <a href={ANDROID} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ background: '#fff', color: '#1A1D3A', fontWeight: 700 }}>Get it on Android</a>
                {IOS && <a href={IOS} target="_blank" rel="noreferrer" className="btn btn-sm" style={{ background: '#fff', color: '#1A1D3A', fontWeight: 700 }}>Get it on iPhone</a>}
            </div>
        </div>
    );
}
