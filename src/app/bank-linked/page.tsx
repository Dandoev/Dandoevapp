'use client';

import { useEffect } from 'react';

/**
 * Mono sends the customer here after they link their bank (redirect_url).
 * In the app, the in-app browser closes as soon as we hand over to dandoev://.
 */
export default function BankLinkedPage() {
  useEffect(() => {
    const ref = new URLSearchParams(window.location.search).get('ref') ?? '';
    window.location.href = `dandoev://bank-linked${ref ? `?ref=${encodeURIComponent(ref)}` : ''}`;
  }, []);

  return (
    <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24, background: '#F7F7FB' }}>
      <div style={{ maxWidth: 420, textAlign: 'center' }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, color: '#0E0F2A', margin: 0 }}>Bank account connected</h1>
        <p style={{ color: '#5B5D76', marginTop: 12, lineHeight: 1.5 }}>
          Thank you. You can go back to the DandoEV app now. We&apos;ll use this to review your application.
        </p>
      </div>
    </main>
  );
}
