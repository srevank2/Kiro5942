/**
 * Root Layout
 *
 * Wraps all pages with a shared navigation bar and global styles.
 * The nav bar shows links to the application list and admin page,
 * and a sign-out button.
 */

import type { Metadata } from 'next';
import { NavBar } from './components/NavBar';

export const metadata: Metadata = {
  title: 'AI Recruitment Dashboard',
  description: 'Review AI-evaluated candidate applications',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          padding: 0,
          fontFamily: 'system-ui, -apple-system, sans-serif',
          backgroundColor: '#f9fafb',
          minHeight: '100vh',
        }}
      >
        <NavBar />
        <div style={{ minHeight: 'calc(100vh - 56px)' }}>{children}</div>
      </body>
    </html>
  );
}
