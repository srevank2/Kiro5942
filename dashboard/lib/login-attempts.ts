/**
 * Account lockout logic for the AI Recruitment Platform.
 *
 * Tracks failed login attempts in the `login_attempts` table and locks
 * accounts for 15 minutes after 3 consecutive failures.
 *
 * Requirements: 9.5
 */

import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Number of consecutive failures before an account is locked. */
export const MAX_FAILED_ATTEMPTS = 3;

/** Duration of the lockout window in milliseconds (15 minutes). */
export const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface LoginAttemptRecord {
  id: string;
  user_identifier: string; // email address or user ID
  attempted_at: string;    // ISO 8601 timestamp
  success: boolean;
  ip_address: string | null;
}

export interface LockoutStatus {
  isLocked: boolean;
  /** ISO 8601 timestamp when the lockout expires, or null if not locked. */
  lockedUntil: string | null;
  /** Number of consecutive failures in the current window. */
  failureCount: number;
}

// ---------------------------------------------------------------------------
// Service client
// ---------------------------------------------------------------------------

function createServiceClient() {
  const url = process.env['SUPABASE_URL'] ?? process.env['NEXT_PUBLIC_SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required',
    );
  }

  return createClient(url, key);
}

// ---------------------------------------------------------------------------
// Core functions
// ---------------------------------------------------------------------------

/**
 * Records a login attempt (success or failure) for the given user identifier.
 *
 * @param userIdentifier - The email address or user ID of the login attempt.
 * @param success        - Whether the login attempt succeeded.
 * @param ipAddress      - The IP address of the request (optional).
 */
export async function recordLoginAttempt(
  userIdentifier: string,
  success: boolean,
  ipAddress: string | null = null,
): Promise<void> {
  const supabase = createServiceClient();

  const { error } = await supabase.from('login_attempts').insert({
    user_identifier: userIdentifier,
    attempted_at: new Date().toISOString(),
    success,
    ip_address: ipAddress,
  });

  if (error) {
    // Log but don't throw — a logging failure should not block the auth flow.
    console.error('[recordLoginAttempt] Failed to record attempt:', error.message);
  }
}

/**
 * Checks whether the given user identifier is currently locked out.
 *
 * Counts consecutive failed attempts within the last 15 minutes.
 * If there are 3 or more consecutive failures, the account is considered
 * locked until 15 minutes after the most recent failure.
 *
 * @param userIdentifier - The email address or user ID to check.
 * @returns `LockoutStatus` describing the current lockout state.
 */
export async function getLockoutStatus(
  userIdentifier: string,
): Promise<LockoutStatus> {
  const supabase = createServiceClient();

  const windowStart = new Date(Date.now() - LOCKOUT_DURATION_MS).toISOString();

  // Fetch all attempts for this user within the lockout window, newest first.
  const { data, error } = await supabase
    .from('login_attempts')
    .select('attempted_at, success')
    .eq('user_identifier', userIdentifier)
    .gte('attempted_at', windowStart)
    .order('attempted_at', { ascending: false });

  if (error) {
    console.error('[getLockoutStatus] Failed to query login_attempts:', error.message);
    // Fail open — don't lock out users if we can't check the DB.
    return { isLocked: false, lockedUntil: null, failureCount: 0 };
  }

  const attempts = (data ?? []) as Array<{ attempted_at: string; success: boolean }>;

  // Count consecutive failures from the most recent attempt backwards.
  let consecutiveFailures = 0;
  for (const attempt of attempts) {
    if (attempt.success) break; // A success resets the consecutive failure count.
    consecutiveFailures++;
  }

  if (consecutiveFailures < MAX_FAILED_ATTEMPTS) {
    return { isLocked: false, lockedUntil: null, failureCount: consecutiveFailures };
  }

  // The account is locked. The lockout expires 15 minutes after the most
  // recent failure (which is attempts[0] since we ordered descending).
  const mostRecentFailureAt = new Date(attempts[0]!.attempted_at).getTime();
  const lockedUntilMs = mostRecentFailureAt + LOCKOUT_DURATION_MS;
  const lockedUntil = new Date(lockedUntilMs).toISOString();

  const isLocked = Date.now() < lockedUntilMs;

  return {
    isLocked,
    lockedUntil: isLocked ? lockedUntil : null,
    failureCount: consecutiveFailures,
  };
}

/**
 * Clears all login attempt records for the given user identifier.
 * Called after a successful login to reset the failure counter.
 *
 * @param userIdentifier - The email address or user ID to clear.
 */
export async function clearLoginAttempts(userIdentifier: string): Promise<void> {
  const supabase = createServiceClient();

  const { error } = await supabase
    .from('login_attempts')
    .delete()
    .eq('user_identifier', userIdentifier);

  if (error) {
    console.error('[clearLoginAttempts] Failed to clear attempts:', error.message);
  }
}
