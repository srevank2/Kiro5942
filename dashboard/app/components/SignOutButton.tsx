/**
 * SignOutButton
 *
 * Client Component. Calls Supabase Auth signOut and redirects to /login.
 */

'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { createBrowserClient } from '@supabase/ssr';

export function SignOutButton() {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);

  async function handleSignOut() {
    setIsLoading(true);
    try {
      const supabase = createBrowserClient(
        process.env['NEXT_PUBLIC_SUPABASE_URL']!,
        process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY']!,
      );
      await supabase.auth.signOut();
      router.push('/login');
      router.refresh();
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <button
      onClick={handleSignOut}
      disabled={isLoading}
      style={{
        padding: '0.375rem 0.875rem',
        backgroundColor: 'transparent',
        color: '#94a3b8',
        border: '1px solid #334155',
        borderRadius: '4px',
        fontSize: '0.8125rem',
        cursor: isLoading ? 'not-allowed' : 'pointer',
        whiteSpace: 'nowrap',
      }}
      aria-label="Sign out"
    >
      {isLoading ? 'Signing out…' : 'Sign out'}
    </button>
  );
}
