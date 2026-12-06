'use client';

import { useEffect, useState } from 'react';
import { DEFAULT_LOAN_TERMS, type LoanTerms } from './loan-terms';

let cached: LoanTerms | null = null;
let inflight: Promise<LoanTerms> | null = null;

function fetchTerms(): Promise<LoanTerms> {
    if (cached) return Promise.resolve(cached);
    inflight ??= fetch('/api/loan-settings')
        .then(r => (r.ok ? r.json() : null))
        .then(d => (cached = { ...DEFAULT_LOAN_TERMS, ...(d?.data ?? {}) }))
        .catch(() => DEFAULT_LOAN_TERMS)
        .finally(() => { inflight = null; });
    return inflight;
}

/** Current plan terms from Admin → Loan Settings (defaults until loaded). */
export function useLoanTerms(): { terms: LoanTerms; loaded: boolean } {
    const [terms, setTerms] = useState<LoanTerms>(cached ?? DEFAULT_LOAN_TERMS);
    const [loaded, setLoaded] = useState(!!cached);
    useEffect(() => {
        let alive = true;
        fetchTerms().then(t => { if (alive) { setTerms(t); setLoaded(true); } });
        return () => { alive = false; };
    }, []);
    return { terms, loaded };
}
