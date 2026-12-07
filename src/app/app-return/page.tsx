'use client';

import { useEffect } from 'react';

/** Only these app links can be opened from here. */
const ALLOWED = ['kyc-selfie-done', 'bank-linked', 'kyc-address-done', 'direct-debit-done', 'payment-done'];

/**
 * Mono Prove, Mono Connect or Paystack (payments started in the app) sends the customer here when they finish.
 * The in-app browser closes as soon as we hand over to dandoev://.
 */
export default function AppReturnPage() {
  useEffect(() => {
    const to = new URLSearchParams(window.location.search).get('to') ?? '';
    if (ALLOWED.includes(to)) window.location.href = `dandoev://${to}`;
  }, []);

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#F7F7FB' }}>
      <div style={{ maxWidth: 420, textAlign: 'center' }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, color: '#1C1C1F', margin: 0 }}>All done</h1>
        <p style={{ color: '#5B5D76', marginTop: 12, lineHeight: 1.5 }}>
          You can go back to the DandoEV app now.
        </p>
      </div>
    </main>
  );
}
