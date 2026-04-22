/**
 * NavBar
 *
 * Server Component. Renders the top navigation bar with links to the
 * application list and admin page. The sign-out button is a Client Component
 * so it can call the Supabase browser client.
 */

import Link from 'next/link';
import { SignOutButton } from './SignOutButton';

export function NavBar() {
  return (
    <header
      style={{
        height: '56px',
        backgroundColor: '#1e293b',
        display: 'flex',
        alignItems: 'center',
        padding: '0 1.5rem',
        gap: '1.5rem',
        position: 'sticky',
        top: 0,
        zIndex: 100,
      }}
    >
      {/* Brand */}
      <Link
        href="/"
        style={{
          color: '#f8fafc',
          textDecoration: 'none',
          fontWeight: 700,
          fontSize: '1rem',
          letterSpacing: '-0.01em',
          marginRight: '0.5rem',
        }}
      >
        Recruitment
      </Link>

      {/* Nav links */}
      <nav aria-label="Main navigation" style={{ display: 'flex', gap: '1rem', flex: 1 }}>
        <Link
          href="/"
          style={{ color: '#94a3b8', textDecoration: 'none', fontSize: '0.875rem' }}
        >
          Applications
        </Link>
        <Link
          href="/admin"
          style={{ color: '#94a3b8', textDecoration: 'none', fontSize: '0.875rem' }}
        >
          Admin
        </Link>
      </nav>

      {/* Sign out */}
      <SignOutButton />
    </header>
  );
}
