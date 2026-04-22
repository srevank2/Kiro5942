/**
 * Next.js App Router Route Handler
 *
 * GET  /api/admin/inbox-configs  — List all inbox configurations (admin only)
 * POST /api/admin/inbox-configs  — Create a new inbox configuration (admin only)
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
    console.error('[GET /api/admin/inbox-configs] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { data, error } = await supabase
    .from('inbox_configs')
    .select(
      'id, email_address, imap_host, imap_port, job_description_id, is_active, created_at',
    )
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[GET /api/admin/inbox-configs] Query error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ data: data ?? [] }, { status: 200 });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const authResult = await requireAdmin();
  if (isAuthError(authResult)) return authResult;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const {
    email_address,
    imap_host,
    imap_port,
    credentials_secret,
    job_description_id,
    is_active,
  } = body as Record<string, unknown>;

  if (
    typeof email_address !== 'string' ||
    typeof imap_host !== 'string' ||
    typeof credentials_secret !== 'string' ||
    typeof job_description_id !== 'string'
  ) {
    return NextResponse.json(
      {
        error:
          'Required fields: email_address (string), imap_host (string), credentials_secret (string), job_description_id (string)',
      },
      { status: 400 },
    );
  }

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[POST /api/admin/inbox-configs] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { data, error } = await supabase
    .from('inbox_configs')
    .insert({
      email_address,
      imap_host,
      imap_port: typeof imap_port === 'number' ? imap_port : 993,
      credentials_secret,
      job_description_id,
      is_active: typeof is_active === 'boolean' ? is_active : true,
    })
    .select()
    .single();

  if (error) {
    console.error('[POST /api/admin/inbox-configs] Insert error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  return NextResponse.json({ data }, { status: 201 });
}
