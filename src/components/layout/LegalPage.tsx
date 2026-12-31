import Link from 'next/link';

const heading: React.CSSProperties = {
  fontSize: 'var(--text-xl)', fontWeight: 800, color: 'var(--primary)', marginBottom: '1rem',
  borderBottom: '2px solid var(--gray-100)', paddingBottom: '0.5rem',
};

/** The frame of a public legal page, as on /terms. */
export function LegalPage({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div style={{ minHeight: '100vh', background: 'var(--white)' }}>
      <nav style={{ background: 'var(--white)', borderBottom: '1px solid var(--gray-200)', padding: '1rem 0' }}>
        <div className="container">
          <Link href="/" className="logo" style={{ fontSize: '1.5rem', fontWeight: 900, color: 'var(--primary)', letterSpacing: '-0.05em' }}>
            Dando<span>Ev</span>
          </Link>
        </div>
      </nav>
      <header style={{ padding: '3rem 0 2rem', textAlign: 'center' }}>
        <div className="container-sm">
          <h1 style={{ fontSize: 'var(--text-4xl)', fontWeight: 900, marginBottom: '0.75rem', letterSpacing: '-0.02em', color: 'var(--gray-900)' }}>{title}</h1>
          <p style={{ color: 'var(--gray-600)' }}>{subtitle}</p>
        </div>
      </header>
      <main className="container-sm" style={{ paddingBottom: '5rem', lineHeight: 1.7, color: 'var(--gray-700)' }}>{children}</main>
    </div>
  );
}

export function LegalSection({ id, title, children }: { id?: string; title: string; children: React.ReactNode }) {
  return (
    <section id={id} style={{ marginBottom: '2.5rem', display: 'grid', gap: '0.75rem' }}>
      <h2 style={heading}>{title}</h2>
      {children}
    </section>
  );
}

export function LegalList({ items }: { items: React.ReactNode[] }) {
  return (
    <ul style={{ paddingLeft: '1.25rem', listStyle: 'disc', display: 'grid', gap: '0.5rem' }}>
      {items.map((item, i) => <li key={i}>{item}</li>)}
    </ul>
  );
}
