/**
 * AdminPage  —  /admin
 *
 * Server Component. Restricted to users with the `admin` role.
 * Displays:
 *   - Inbox configuration list (email address, IMAP host, linked JD, active status)
 *   - User management table (email, role, last sign-in)
 *
 * Requirements: 9.3
 */

import { redirect } from 'next/navigation';
import Link from 'next/link';
import { getAuthenticatedUser } from '../../lib/auth';
import type { InboxConfig } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface AdminUser {
  id: string;
  email: string | undefined;
  role: string | null;
  lastSignInAt: string | null;
  createdAt: string;
}

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

async function fetchInboxConfigs(): Promise<InboxConfig[]> {
  const baseUrl = process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';
  const res = await fetch(`${baseUrl}/api/admin/inbox-configs`, {
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const body = (await res.json()) as { data: InboxConfig[] };
  return body.data ?? [];
}

async function fetchUsers(): Promise<AdminUser[]> {
  const baseUrl = process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';
  const res = await fetch(`${baseUrl}/api/admin/users`, {
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const body = (await res.json()) as { data: AdminUser[] };
  return body.data ?? [];
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDateTime(iso: string | null): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ---------------------------------------------------------------------------
// Page Component
// ---------------------------------------------------------------------------

export default async function AdminPage() {
  // ── Role guard ─────────────────────────────────────────────────────────────
  const auth = await getAuthenticatedUser();

  if (!auth) {
    redirect('/login');
  }

  if (auth.role !== 'admin') {
    // Non-admin authenticated users see a 403 page.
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
        }}
      >
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, color: '#b91c1c' }}>
          Access denied
        </h1>
        <p style={{ color: '#6b7280' }}>
          You need the <strong>admin</strong> role to access this page.
        </p>
        <Link href="/" style={{ color: '#2563eb', textDecoration: 'none' }}>
          ← Back to applications
        </Link>
      </main>
    );
  }

  const [inboxConfigs, users] = await Promise.all([
    fetchInboxConfigs(),
    fetchUsers(),
  ]);

  return (
    <main
      style={{
        padding: '1.5rem',
        fontFamily: 'system-ui, sans-serif',
        maxWidth: '1100px',
        margin: '0 auto',
      }}
    >
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          marginBottom: '2rem',
        }}
      >
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>
          Admin
        </h1>
        <Link
          href="/"
          style={{ fontSize: '0.875rem', color: '#2563eb', textDecoration: 'none' }}
        >
          ← Back to applications
        </Link>
      </div>

      {/* ── Inbox configurations ────────────────────────────────────────────── */}
      <section style={{ marginBottom: '2.5rem' }}>
        <h2
          style={{
            fontSize: '1.125rem',
            fontWeight: 700,
            margin: '0 0 1rem',
            color: '#111827',
          }}
        >
          Inbox configurations
        </h2>

        {inboxConfigs.length === 0 ? (
          <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>
            No inbox configurations found.
          </p>
        ) : (
          <div
            style={{
              overflowX: 'auto',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
            }}
          >
            <table
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
              aria-label="Inbox configurations"
            >
              <thead>
                <tr
                  style={{
                    backgroundColor: '#f9fafb',
                    borderBottom: '1px solid #e5e7eb',
                  }}
                >
                  {['Email address', 'IMAP host', 'Port', 'Job description ID', 'Active'].map(
                    (h) => (
                      <th
                        key={h}
                        scope="col"
                        style={{
                          padding: '0.75rem 1rem',
                          textAlign: 'left',
                          fontWeight: 600,
                          color: '#374151',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {h}
                      </th>
                    ),
                  )}
                </tr>
              </thead>
              <tbody>
                {inboxConfigs.map((cfg, idx) => (
                  <tr
                    key={cfg.id}
                    style={{
                      borderBottom: '1px solid #f3f4f6',
                      backgroundColor: idx % 2 === 0 ? '#fff' : '#fafafa',
                    }}
                  >
                    <td style={tdStyle}>{cfg.email_address}</td>
                    <td style={tdStyle}>{cfg.imap_host}</td>
                    <td style={tdStyle}>{cfg.imap_port}</td>
                    <td
                      style={{
                        ...tdStyle,
                        fontFamily: 'monospace',
                        fontSize: '0.75rem',
                        color: '#6b7280',
                      }}
                    >
                      {cfg.job_description_id}
                    </td>
                    <td style={tdStyle}>
                      <span
                        style={{
                          display: 'inline-block',
                          padding: '0.2rem 0.5rem',
                          borderRadius: '9999px',
                          fontSize: '0.75rem',
                          fontWeight: 600,
                          backgroundColor: cfg.is_active ? '#dcfce7' : '#f3f4f6',
                          color: cfg.is_active ? '#15803d' : '#6b7280',
                        }}
                        aria-label={cfg.is_active ? 'Active' : 'Inactive'}
                      >
                        {cfg.is_active ? 'Active' : 'Inactive'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ── User management ─────────────────────────────────────────────────── */}
      <section>
        <h2
          style={{
            fontSize: '1.125rem',
            fontWeight: 700,
            margin: '0 0 1rem',
            color: '#111827',
          }}
        >
          Users
        </h2>

        {users.length === 0 ? (
          <p style={{ color: '#6b7280', fontSize: '0.875rem' }}>
            No users found.
          </p>
        ) : (
          <div
            style={{
              overflowX: 'auto',
              border: '1px solid #e5e7eb',
              borderRadius: '8px',
            }}
          >
            <table
              style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
              aria-label="User management"
            >
              <thead>
                <tr
                  style={{
                    backgroundColor: '#f9fafb',
                    borderBottom: '1px solid #e5e7eb',
                  }}
                >
                  {['Email', 'Role', 'Last sign-in', 'Created'].map((h) => (
                    <th
                      key={h}
                      scope="col"
                      style={{
                        padding: '0.75rem 1rem',
                        textAlign: 'left',
                        fontWeight: 600,
                        color: '#374151',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {users.map((user, idx) => (
                  <tr
                    key={user.id}
                    style={{
                      borderBottom: '1px solid #f3f4f6',
                      backgroundColor: idx % 2 === 0 ? '#fff' : '#fafafa',
                    }}
                  >
                    <td style={tdStyle}>{user.email ?? '—'}</td>
                    <td style={tdStyle}>
                      <RoleBadge role={user.role} />
                    </td>
                    <td style={{ ...tdStyle, color: '#6b7280' }}>
                      {formatDateTime(user.lastSignInAt)}
                    </td>
                    <td style={{ ...tdStyle, color: '#6b7280' }}>
                      {formatDateTime(user.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function RoleBadge({ role }: { role: string | null }) {
  if (!role) {
    return <span style={{ color: '#9ca3af', fontSize: '0.8125rem' }}>—</span>;
  }
  const isAdmin = role === 'admin';
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.2rem 0.5rem',
        borderRadius: '9999px',
        fontSize: '0.75rem',
        fontWeight: 600,
        backgroundColor: isAdmin ? '#ede9fe' : '#dbeafe',
        color: isAdmin ? '#6d28d9' : '#1d4ed8',
      }}
    >
      {role}
    </span>
  );
}

const tdStyle: React.CSSProperties = {
  padding: '0.75rem 1rem',
  color: '#111827',
};
