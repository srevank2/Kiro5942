/**
 * Property-Based Tests: Authentication and RBAC enforcement
 *
 * Property 15: Unauthenticated requests to protected routes are rejected
 * Property 16: Role-based access control is enforced on privileged operations
 *
 * Validates: Requirements 9.1, 9.2, 9.3
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { NextRequest, NextResponse } from 'next/server';

// ---------------------------------------------------------------------------
// Mock @supabase/ssr and next/headers before importing auth module
// ---------------------------------------------------------------------------

vi.mock('@supabase/ssr', () => ({
  createServerClient: vi.fn(),
}));

vi.mock('next/headers', () => ({
  cookies: vi.fn(() => ({
    getAll: () => [],
    set: vi.fn(),
  })),
}));

import { createServerClient } from '@supabase/ssr';
import {
  getRoleFromUser,
  requireAuth,
  requireAdmin,
  requireRecruiter,
  isAuthError,
} from './auth';
import type { User } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Creates a mock Supabase client that returns the given user (or null). */
function mockSupabaseWithUser(user: User | null) {
  const mockClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: 'Not authenticated' },
      }),
      signOut: vi.fn().mockResolvedValue({}),
    },
  };
  (createServerClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return mockClient;
}

/** Builds a minimal Supabase User object with the given role. */
function makeUser(role: string | null, id = 'user-123'): User {
  return {
    id,
    app_metadata: role ? { role } : {},
    user_metadata: {},
    aud: 'authenticated',
    created_at: new Date().toISOString(),
  } as unknown as User;
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/** Generates a protected route path (non-login, non-static). */
const arbitraryProtectedRoute = () =>
  fc.oneof(
    fc.constant('/'),
    fc.constant('/applications/some-id'),
    fc.constant('/admin'),
    fc.constant('/api/applications'),
    fc.constant('/api/applications/some-id'),
    fc.constant('/api/applications/some-id/download'),
  );

/** Generates an admin-only operation identifier. */
const arbitraryAdminOperation = () =>
  fc.oneof(
    fc.constant('delete-application'),
    fc.constant('access-admin-page'),
    fc.constant('manage-users'),
  );

/** Generates a non-admin role string. */
const arbitraryNonAdminRole = () =>
  fc.oneof(
    fc.constant('recruiter'),
    fc.constant('viewer'),
    fc.constant('guest'),
    fc.constant(''),
    fc.string({ minLength: 1, maxLength: 20 }).filter((s) => s !== 'admin'),
  );

// ---------------------------------------------------------------------------
// Property 15: Unauthenticated requests to protected routes are rejected
// ---------------------------------------------------------------------------

describe('Feature: ai-recruitment-platform', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Set required env vars
    process.env['NEXT_PUBLIC_SUPABASE_URL'] = 'https://test.supabase.co';
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] = 'test-anon-key';
    process.env['SUPABASE_URL'] = 'https://test.supabase.co';
    process.env['SUPABASE_SERVICE_ROLE_KEY'] = 'test-service-key';
  });

  /**
   * Property 15: Unauthenticated requests to protected routes are rejected
   *
   * For any protected route, a request with no session (user = null) SHALL
   * receive a 401 response — no application data SHALL be returned.
   *
   * Validates: Requirements 9.1, 9.2
   */
  it('Property 15: Unauthenticated requests to protected routes are rejected', async () => {
    // Feature: ai-recruitment-platform, Property 15: unauthenticated → 401
    await fc.assert(
      fc.asyncProperty(arbitraryProtectedRoute(), async (_route) => {
        // Simulate no authenticated session.
        mockSupabaseWithUser(null);

        // requireAuth() should return a 401 NextResponse.
        const result = await requireAuth();

        expect(isAuthError(result)).toBe(true);
        if (isAuthError(result)) {
          expect(result.status).toBe(401);
          const body = await result.json();
          expect(body).toHaveProperty('error');
          expect(typeof body.error).toBe('string');
          expect(body.error.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 100 },
    );
  });

  /**
   * Property 15 (variant): requireRecruiter rejects unauthenticated requests
   *
   * Validates: Requirements 9.1, 9.2
   */
  it('Property 15 (variant): requireRecruiter rejects unauthenticated requests', async () => {
    await fc.assert(
      fc.asyncProperty(arbitraryProtectedRoute(), async (_route) => {
        mockSupabaseWithUser(null);

        const result = await requireRecruiter();

        expect(isAuthError(result)).toBe(true);
        if (isAuthError(result)) {
          expect(result.status).toBe(401);
        }
      }),
      { numRuns: 100 },
    );
  });

  /**
   * Property 15 (variant): requireAdmin rejects unauthenticated requests
   *
   * Validates: Requirements 9.1, 9.2
   */
  it('Property 15 (variant): requireAdmin rejects unauthenticated requests', async () => {
    await fc.assert(
      fc.asyncProperty(arbitraryProtectedRoute(), async (_route) => {
        mockSupabaseWithUser(null);

        const result = await requireAdmin();

        expect(isAuthError(result)).toBe(true);
        if (isAuthError(result)) {
          expect(result.status).toBe(401);
        }
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // Property 16: Role-based access control is enforced on privileged operations
  // ---------------------------------------------------------------------------

  /**
   * Property 16: Role-based access control is enforced on privileged operations
   *
   * For any admin-only operation, a request authenticated with the "recruiter"
   * role SHALL receive a 403 response — the operation SHALL NOT be performed.
   *
   * Validates: Requirements 9.3
   */
  it('Property 16: Recruiter role is rejected for admin-only operations', async () => {
    // Feature: ai-recruitment-platform, Property 16: recruiter → 403 on admin ops
    await fc.assert(
      fc.asyncProperty(arbitraryAdminOperation(), async (_operation) => {
        // Simulate a recruiter-role session.
        const recruiterUser = makeUser('recruiter');
        mockSupabaseWithUser(recruiterUser);

        const result = await requireAdmin();

        expect(isAuthError(result)).toBe(true);
        if (isAuthError(result)) {
          expect(result.status).toBe(403);
          const body = await result.json();
          expect(body).toHaveProperty('error');
          expect(body.error).toMatch(/forbidden/i);
        }
      }),
      { numRuns: 100 },
    );
  });

  /**
   * Property 16 (variant): Any non-admin role is rejected for admin operations
   *
   * Validates: Requirements 9.3
   */
  it('Property 16 (variant): Any non-admin role is rejected for admin-only operations', async () => {
    await fc.assert(
      fc.asyncProperty(arbitraryNonAdminRole(), async (role) => {
        const user = makeUser(role || null);
        mockSupabaseWithUser(user);

        const result = await requireAdmin();

        expect(isAuthError(result)).toBe(true);
        if (isAuthError(result)) {
          // Should be 403 (authenticated but wrong role) or 401 (no role = treated as unauthenticated)
          expect([401, 403]).toContain(result.status);
        }
      }),
      { numRuns: 100 },
    );
  });

  /**
   * Property 16 (variant): Admin role is allowed for admin-only operations
   *
   * Validates: Requirements 9.3
   */
  it('Property 16 (variant): Admin role is allowed for admin-only operations', async () => {
    await fc.assert(
      fc.asyncProperty(arbitraryAdminOperation(), async (_operation) => {
        const adminUser = makeUser('admin');
        mockSupabaseWithUser(adminUser);

        const result = await requireAdmin();

        // Admin should NOT get an auth error.
        expect(isAuthError(result)).toBe(false);
        if (!isAuthError(result)) {
          expect(result.role).toBe('admin');
          expect(result.user.id).toBe('user-123');
        }
      }),
      { numRuns: 100 },
    );
  });

  // ---------------------------------------------------------------------------
  // getRoleFromUser unit tests
  // ---------------------------------------------------------------------------

  it('getRoleFromUser reads role from app_metadata', () => {
    const adminUser = makeUser('admin');
    expect(getRoleFromUser(adminUser)).toBe('admin');

    const recruiterUser = makeUser('recruiter');
    expect(getRoleFromUser(recruiterUser)).toBe('recruiter');
  });

  it('getRoleFromUser falls back to user_metadata', () => {
    const user = {
      id: 'u1',
      app_metadata: {},
      user_metadata: { role: 'recruiter' },
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    } as unknown as User;

    expect(getRoleFromUser(user)).toBe('recruiter');
  });

  it('getRoleFromUser returns null when no role is set', () => {
    const user = makeUser(null);
    expect(getRoleFromUser(user)).toBeNull();
  });

  it('getRoleFromUser returns null for unknown role values', () => {
    const user = {
      id: 'u1',
      app_metadata: { role: 'superuser' },
      user_metadata: {},
      aud: 'authenticated',
      created_at: new Date().toISOString(),
    } as unknown as User;

    expect(getRoleFromUser(user)).toBeNull();
  });
});
