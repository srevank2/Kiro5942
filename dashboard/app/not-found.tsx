/**
 * 404 Not Found page
 */

import Link from 'next/link';

export default function NotFound() {
  return (
    <main
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: '60vh',
        fontFamily: 'system-ui, sans-serif',
        gap: '1rem',
        textAlign: 'center',
        padding: '2rem',
      }}
    >
      <h1 style={{ fontSize: '3rem', fontWeight: 800, color: '#e5e7eb', margin: 0 }}>
        404
      </h1>
      <h2 style={{ fontSize: '1.25rem', fontWeight: 600, color: '#374151', margin: 0 }}>
        Page not found
      </h2>
      <p style={{ color: '#6b7280', margin: 0 }}>
        The page you&apos;re looking for doesn&apos;t exist.
      </p>
      <Link
        href="/"
        style={{
          marginTop: '0.5rem',
          color: '#2563eb',
          textDecoration: 'none',
          fontSize: '0.875rem',
        }}
      >
        ← Back to applications
      </Link>
    </main>
  );
}
