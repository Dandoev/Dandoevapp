'use client';

import { useState } from 'react';
import { Plus, X } from 'lucide-react';

/** Common bike colours, one tap to add. Anything else can be typed. */
const COMMON: [name: string, hex: string][] = [
    ['Black', '#111111'], ['White', '#FFFFFF'], ['Grey', '#8A8F98'], ['Silver', '#C5C9CF'], ['Red', '#D92D20'], ['Blue', '#1D4ED8'],
    ['Green', '#15803D'], ['Yellow', '#FACC15'], ['Orange', '#F97316'], ['Brown', '#7C4A21'],
];
/** As the server allows (createBikeSchema). */
const MAX = 20;
const MAX_LENGTH = 40;

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function Dot({ name }: { name: string }) {
    const hex = COMMON.find(([n]) => same(n, name))?.[1];
    if (!hex) return null;
    return <span aria-hidden style={{ width: 14, height: 14, borderRadius: 999, background: hex, border: '1px solid var(--gray-300)', flexShrink: 0 }} />;
}

/** The colours a bike comes in: a list staff add to and remove from. */
export default function ColourList({ value, onChange }: { value: string[]; onChange: (next: string[]) => void }) {
    const [typed, setTyped] = useState('');
    const full = value.length >= MAX;
    const add = (name: string) => {
        const clean = name.trim();
        if (!clean || full || value.some((v) => same(v, clean))) return;
        onChange([...value, clean]);
    };
    const addTyped = () => { add(typed); setTyped(''); };
    const chip = { display: 'inline-flex', alignItems: 'center', gap: 6, padding: '0.3rem 0.7rem', borderRadius: 999, fontSize: 'var(--text-sm)' } as const;

    return (
        <div className="form-group">
            <label className="form-label" htmlFor="bike-colour">Colours this bike comes in</label>
            {value.length > 0 && (
                <ul style={{ display: 'flex', flexWrap: 'wrap', gap: 8, listStyle: 'none', padding: 0, margin: '0 0 0.6rem' }}>
                    {value.map((v) => (
                        <li key={v} style={{ ...chip, background: 'var(--gray-100)', fontWeight: 600 }}>
                            <Dot name={v} /> {v}
                            <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(value.filter((x) => x !== v))}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', padding: 0, color: 'var(--gray-500)' }}><X size={14} /></button>
                        </li>
                    ))}
                </ul>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: '0.6rem' }}>
                {COMMON.filter(([n]) => !value.some((v) => same(v, n))).map(([n]) => (
                    <button key={n} type="button" disabled={full} onClick={() => add(n)}
                        style={{ ...chip, background: 'var(--white)', border: '1px dashed var(--gray-300)', cursor: 'pointer', color: 'var(--gray-600)' }}>
                        <Dot name={n} /> {n}
                    </button>
                ))}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
                <input id="bike-colour" className="form-input" style={{ flex: 1 }} maxLength={MAX_LENGTH} value={typed} disabled={full}
                    placeholder={full ? `At most ${MAX} colours` : 'Another colour, e.g. Matte blue'} onChange={(e) => setTyped(e.target.value)}
                    // Enter adds the colour instead of saving the whole bike.
                    onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }}
                    // Typed but not added: keep it, so pressing Save doesn't lose it.
                    onBlur={addTyped} />
                <button type="button" className="btn btn-outline" disabled={full || !typed.trim()} onClick={addTyped}><Plus size={16} /> Add</button>
            </div>
        </div>
    );
}
