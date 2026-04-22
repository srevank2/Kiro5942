/**
 * RBAC helper functions for the AI Recruitment Platform dashboard.
 *
 * User roles are stored in Supabase JWT claims under `app_metadata.role`.
 * Two roles are supported:
 *   - "recruiter" — read and status-update access
 *   - "admin"     — full access including deletion and configuration
 *
 * Requirements: 9.3
 */

import type { User } from '@supabase/supabase-js';
import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseServerClient } from './supabase/server';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type UserRole = 'recruiter' | 'admin';

// ---------------------------------------------------------------------------
// Role extraction
// ---------------------------------------------------------------------------

/**
 * Extracts the user's role from Supabase JWT claims.
 *
 * Checks `app_metadata.role` first (set by Supabase Auth admin API),
 * then falls back to `user_metadata.role` (set by the user on sign-up).
 * Returns `null` if no role claim is present.
 */
export function getRoleFromUser(user: User): UserRole | null {
  const appRole = (user.app_metadata as Record<string, unknown>)?.['role'];
  if (appRole === 'admin' || appRole === 'recruiter') return appRole;

  const userRole = (user.user_metadata as Record<string, unknown>)?.['role'];
  if (userRole === 'admin' || userRole === 'recruiter') return userRole;

  return null;
}

// ---------------------------------------------------------------------------
// Route handler auth helpers
// ---------------------------------------------------------------------------

/**
 * Retrieves the authenticated user and their role from the current request.
 *
 * Returns `{ user, role }` on success, or `null` if the session is missing
 * or expired. Intended for use inside Next.js Route Handlers.
 */
export async function getAuthenticatedUser(): Promise<{
  user: User;
  role: UserRole | null;
} | null> {
  try {
    const supabase = createSupabaseServerClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) return null;

    const role = getRoleFromUser(user);
    return { user, role };
  } catch {
    return null;
  }
}

/**
 * Asserts that the current request is authenticated.
 *
 * Returns `{ user, role }` on success, or a `NextResponse` with status 401
 * that the route handler should return immediately.
 */
export async function requireAuth(): Promise<
  { user: User; role: UserRole | null } | NextResponse
> {
  const auth = await getAuthenticatedUser();
  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return auth;
}

/**
 * Asserts that the current request is authenticated AND has the `admin` role.
 *
 * Returns `{ user, role }` on success, or a `NextResponse` with status 401
 * (unauthenticated) or 403 (insufficient role) that the route handler should
 * return immediately.
 */
export async function requireAdmin(): Promise<
  { user: User; role: UserRole } | NextResponse
> {
  const auth = await getAuthenticatedUser();

  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (auth.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: admin role required' },
      { status: 403 },
    );
  }

  return { user: auth.user, role: 'admin' };
}

/**
 * Asserts that the current request is authenticated AND has at least the
 * `recruiter` role (i.e., either `recruiter` or `admin`).
 *
 * Returns `{ user, role }` on success, or a `NextResponse` with status 401
 * or 403 that the route handler should return immediately.
 */
export async function requireRecruiter(): Promise<
  { user: User; role: UserRole } | NextResponse
> {
  const auth = await getAuthenticatedUser();

  if (!auth) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (auth.role !== 'recruiter' && auth.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: recruiter or admin role required' },
      { status: 403 },
    );
  }

  return { user: auth.user, role: auth.role };
}

/**
 * Type guard: returns true if `result` is a `NextResponse` (i.e., an auth
 * error response that should be returned immediately).
 */
export function isAuthError(
  result: { user: User; role: UserRole | null } | NextResponse,
): result is NextResponse {
  return result instanceof NextResponse;
}

/**
 * Injects the authenticated user's ID and role into the request headers so
 * that downstream route handlers can read them without re-querying Supabase.
 *
 * Used by the Next.js middleware after session validation.
 */
export function injectUserHeaders(
  request: NextRequest,
  userId: string,
  role: UserRole | null,
): void {
  request.headers.set('x-user-id', userId);
  if (role) {
    request.headers.set('x-user-role', role);
  }
}
