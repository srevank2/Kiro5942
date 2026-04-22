/**
 * Next.js App Router Route Handler
 *
 * GET /api/admin/users  — List all users with their roles (admin only)
 *
 * Uses the Supabase Admin API (service role key) to list users from
 * auth.users and return their email, role, and last sign-in time.
 *
 * Requirements: 9.3
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireAdmin, isAuthError } from '../../../../lib/auth';

function createServiceClient(): ReturnType<typeof createClient> {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];
  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required',
    );
  }
  return createClient(url, key);
}

export async function GET(_request: NextRequest): Promise<NextResponse> {
  const authResult = await requireAdmin();
  if (isAuthError(authResult)) return authResult;

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[GET /api/admin/users] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { data, error } = await supabase.auth.admin.listUsers();

  if (error) {
    console.error('[GET /api/admin/users] List users error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const users = (data?.users ?? []).map((u) => ({
    id: u.id,
    email: u.email,
    role:
      (u.app_metadata as Record<string, unknown>)?.['role'] ??
      (u.user_metadata as Record<string, unknown>)?.['role'] ??
      null,
    lastSignInAt: u.last_sign_in_at ?? null,
    createdAt: u.created_at,
  }));

  return NextResponse.json({ data: users }, { status: 200 });
}
