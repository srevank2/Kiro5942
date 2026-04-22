/**
 * POST /api/auth/check-lockout
 *
 * Checks whether the given email address is currently locked out due to
 * too many consecutive failed login attempts.
 *
 * Request body: { "email": string }
 *
 * Responses:
 *   200 OK    — { "isLocked": false }
 *   423 Locked — { "error": string, "lockedUntil": string }
 *   400 Bad Request — missing or invalid email
 *
 * Requirements: 9.5
 */

import { NextRequest, NextResponse } from 'next/server';
import { getLockoutStatus } from '../../../../lib/login-attempts';

export async function POST(request: NextRequest): Promise<NextResponse> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (
    typeof body !== 'object' ||
    body === null ||
    typeof (body as Record<string, unknown>)['email'] !== 'string'
  ) {
    return NextResponse.json({ error: '"email" field is required' }, { status: 400 });
  }

  const email = ((body as Record<string, unknown>)['email'] as string).toLowerCase().trim();

  if (!email) {
    return NextResponse.json({ error: '"email" must not be empty' }, { status: 400 });
  }

  try {
    const status = await getLockoutStatus(email);

    if (status.isLocked) {
      return NextResponse.json(
        {
          error: 'Account temporarily locked due to too many failed login attempts.',
          lockedUntil: status.lockedUntil,
          failureCount: status.failureCount,
        },
        { status: 423 },
      );
    }

    return NextResponse.json({ isLocked: false, failureCount: status.failureCount }, { status: 200 });
  } catch (err) {
    console.error('[POST /api/auth/check-lockout] Error:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
