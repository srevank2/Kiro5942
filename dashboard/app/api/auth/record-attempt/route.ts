/**
 * POST /api/auth/record-attempt
 *
 * Records a login attempt (success or failure) for the given email address.
 * Called by the login page after each Supabase Auth sign-in attempt.
 *
 * Request body: { "email": string, "success": boolean }
 *
 * Responses:
 *   200 OK    — { "recorded": true }
 *   400 Bad Request — missing or invalid fields
 *
 * Requirements: 9.5
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordLoginAttempt, clearLoginAttempts } from '../../../../lib/login-attempts';

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null) {
    return NextResponse.json({ error: 'Invalid request body' }, { status: 400 });
  }

  const { email, success } = body as Record<string, unknown>;

  if (typeof email !== 'string' || !email.trim()) {
    return NextResponse.json({ error: '"email" field is required' }, { status: 400 });
  }

  if (typeof success !== 'boolean') {
    return NextResponse.json({ error: '"success" field must be a boolean' }, { status: 400 });
  }

  const normalizedEmail = email.toLowerCase().trim();

  // Extract IP address from request headers (best-effort).
  const ipAddress =
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    request.headers.get('x-real-ip') ??
    null;

  try {
    await recordLoginAttempt(normalizedEmail, success, ipAddress);

    // On successful login, clear the failure history so the counter resets.
    if (success) {
      await clearLoginAttempts(normalizedEmail);
    }

    return NextResponse.json({ recorded: true }, { status: 200 });
  } catch (err) {
    console.error('[POST /api/auth/record-attempt] Error:', err);
    // Don't fail the login flow if recording fails.
    return NextResponse.json({ recorded: false }, { status: 200 });
  }
}
