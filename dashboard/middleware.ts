/**
 * Next.js App Router Middleware
 *
 * Runs on every request matching the configured `matcher`. Responsibilities:
 *
 * 1. Refresh the Supabase session token (subtask 13.1, 13.3)
 *    - Uses @supabase/ssr to read the session from cookies and refresh it if
 *      needed. This handles session expiry transparently (Requirement 9.4).
 *
 * 2. Protect all routes except `/login` (subtask 13.1)
 *    - Page routes: redirect unauthenticated users to `/login` (Req 9.2).
 *    - API routes: return 401 JSON for unauthenticated requests (Req 9.1).
 *
 * 3. Inject user context headers (subtask 13.2)
 *    - Sets `x-user-id` and `x-user-role` on the forwarded request so that
 *      route handlers can read them without re-querying Supabase (Req 9.3).
 *
 * 4. Session expiry handling (subtask 13.3)
 *    - If the JWT is expired and cannot be refreshed, the session is treated
 *      as absent and the user is redirected to `/login` (Req 9.4).
 *
 * Requirements: 9.1, 9.2, 9.3, 9.4
 */

import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseMiddlewareClient } from './lib/supabase/middleware';
import { getRoleFromUser } from './lib/auth';

// ---------------------------------------------------------------------------
// Public routes (no authentication required)
// ---------------------------------------------------------------------------

const PUBLIC_ROUTES = ['/login'];

function isPublicRoute(pathname: string): boolean {
  return PUBLIC_ROUTES.some(
    (route) => pathname === route || pathname.startsWith(`${route}/`),
  );
}

function isApiRoute(pathname: string): boolean {
  return pathname.startsWith('/api/');
}

// ---------------------------------------------------------------------------
// Middleware
// ---------------------------------------------------------------------------

export async function middleware(request: NextRequest): Promise<NextResponse> {
  const { pathname } = request.nextUrl;

  // Allow public routes through without auth checks.
  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  // Create a mutable response that will carry any refreshed session cookies.
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  // ── Refresh session via Supabase SSR ──────────────────────────────────────
  let supabase: ReturnType<typeof createSupabaseMiddlewareClient>['supabase'];

  try {
    const result = createSupabaseMiddlewareClient(request, response);
    supabase = result.supabase;
    response = result.response;
  } catch (err) {
    // If we can't create the Supabase client (missing env vars), fail safely.
    console.error('[middleware] Failed to create Supabase client:', err);
    if (isApiRoute(pathname)) {
      return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
    return NextResponse.redirect(new URL('/login', request.url));
  }

  // ── Validate session ───────────────────────────────────────────────────────
  // `getUser()` validates the JWT with Supabase Auth and refreshes it if
  // possible. If the token is expired and cannot be refreshed, `user` is null.
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  // ── Handle unauthenticated / expired session ───────────────────────────────
  if (authError || !user) {
    // Session is absent or the JWT has expired and could not be refreshed.
    // Invalidate any stale session cookies by signing out.
    await supabase.auth.signOut();

    if (isApiRoute(pathname)) {
      // API routes return 401 JSON (Requirement 9.1).
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // Page routes redirect to /login (Requirement 9.2).
    const loginUrl = new URL('/login', request.url);
    loginUrl.searchParams.set('redirectTo', pathname);
    return NextResponse.redirect(loginUrl);
  }

  // ── Inject user context headers for downstream route handlers ─────────────
  // Clone the request headers and add user context so route handlers can
  // read the user ID and role without re-querying Supabase (Requirement 9.3).
  const role = getRoleFromUser(user);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set('x-user-id', user.id);
  if (role) {
    requestHeaders.set('x-user-role', role);
  }

  // Return the response with refreshed cookies and injected headers.
  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}

// ---------------------------------------------------------------------------
// Matcher configuration
// ---------------------------------------------------------------------------

export const config = {
  matcher: [
    /*
     * Match all request paths EXCEPT:
     * - _next/static  (static files)
     * - _next/image   (image optimization)
     * - favicon.ico   (browser favicon)
     * - public assets (files in /public)
     */
    '/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
