/**
 * Unit tests for account lockout logic (login-attempts.ts)
 *
 * Requirements: 9.5
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  getLockoutStatus,
  recordLoginAttempt,
  clearLoginAttempts,
  MAX_FAILED_ATTEMPTS,
  LOCKOUT_DURATION_MS,
} from './login-attempts';

// ---------------------------------------------------------------------------
// Mock @supabase/supabase-js
// ---------------------------------------------------------------------------

const mockInsert = vi.fn();
const mockDelete = vi.fn();
const mockSelect = vi.fn();
const mockEq = vi.fn();
const mockGte = vi.fn();
const mockOrder = vi.fn();

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'login_attempts') {
        return {
          insert: mockInsert,
          delete: () => ({ eq: mockDelete }),
          select: () => ({
            eq: () => ({
              gte: () => ({
                order: mockOrder,
              }),
            }),
          }),
        };
      }
      return {};
    }),
  })),
}));

// ---------------------------------------------------------------------------
// Setup
// ---------------------------------------------------------------------------

beforeEach(() => {
  vi.clearAllMocks();
  process.env['SUPABASE_URL'] = 'https://test.supabase.co';
  process.env['SUPABASE_SERVICE_ROLE_KEY'] = 'test-service-key';
});

// ---------------------------------------------------------------------------
// getLockoutStatus
// ---------------------------------------------------------------------------

describe('getLockoutStatus', () => {
  it('returns isLocked=false when there are no attempts', async () => {
    mockOrder.mockResolvedValue({ data: [], error: null });

    const status = await getLockoutStatus('user@example.com');

    expect(status.isLocked).toBe(false);
    expect(status.lockedUntil).toBeNull();
    expect(status.failureCount).toBe(0);
  });

  it('returns isLocked=false when there are fewer than MAX_FAILED_ATTEMPTS failures', async () => {
    const now = Date.now();
    const attempts = Array.from({ length: MAX_FAILED_ATTEMPTS - 1 }, (_, i) => ({
      attempted_at: new Date(now - i * 1000).toISOString(),
      success: false,
    }));

    mockOrder.mockResolvedValue({ data: attempts, error: null });

    const status = await getLockoutStatus('user@example.com');

    expect(status.isLocked).toBe(false);
    expect(status.failureCount).toBe(MAX_FAILED_ATTEMPTS - 1);
  });

  it('returns isLocked=true when there are MAX_FAILED_ATTEMPTS consecutive failures', async () => {
    const now = Date.now();
    const attempts = Array.from({ length: MAX_FAILED_ATTEMPTS }, (_, i) => ({
      attempted_at: new Date(now - i * 1000).toISOString(),
      success: false,
    }));

    mockOrder.mockResolvedValue({ data: attempts, error: null });

    const status = await getLockoutStatus('user@example.com');

    expect(status.isLocked).toBe(true);
    expect(status.lockedUntil).not.toBeNull();
    expect(status.failureCount).toBe(MAX_FAILED_ATTEMPTS);
  });

  it('resets consecutive failure count after a successful attempt', async () => {
    const now = Date.now();
    // Most recent: 2 failures, then a success, then more failures
    const attempts = [
      { attempted_at: new Date(now - 1000).toISOString(), success: false },
      { attempted_at: new Date(now - 2000).toISOString(), success: false },
      { attempted_at: new Date(now - 3000).toISOString(), success: true }, // resets counter
      { attempted_at: new Date(now - 4000).toISOString(), success: false },
      { attempted_at: new Date(now - 5000).toISOString(), success: false },
    ];

    mockOrder.mockResolvedValue({ data: attempts, error: null });

    const status = await getLockoutStatus('user@example.com');

    // Only 2 consecutive failures after the success — not locked
    expect(status.isLocked).toBe(false);
    expect(status.failureCount).toBe(2);
  });

  it('returns isLocked=false when lockout window has expired', async () => {
    // Failures happened more than LOCKOUT_DURATION_MS ago
    const expiredTime = Date.now() - LOCKOUT_DURATION_MS - 60_000;
    const attempts = Array.from({ length: MAX_FAILED_ATTEMPTS }, (_, i) => ({
      attempted_at: new Date(expiredTime - i * 1000).toISOString(),
      success: false,
    }));

    mockOrder.mockResolvedValue({ data: attempts, error: null });

    const status = await getLockoutStatus('user@example.com');

    // The lockout window has passed — not locked
    expect(status.isLocked).toBe(false);
  });

  it('fails open (isLocked=false) when DB query fails', async () => {
    mockOrder.mockResolvedValue({ data: null, error: { message: 'DB error' } });

    const status = await getLockoutStatus('user@example.com');

    expect(status.isLocked).toBe(false);
    expect(status.failureCount).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// recordLoginAttempt
// ---------------------------------------------------------------------------

describe('recordLoginAttempt', () => {
  it('inserts a failure record', async () => {
    mockInsert.mockResolvedValue({ error: null });

    await recordLoginAttempt('user@example.com', false, '127.0.0.1');

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_identifier: 'user@example.com',
        success: false,
        ip_address: '127.0.0.1',
      }),
    );
  });

  it('inserts a success record', async () => {
    mockInsert.mockResolvedValue({ error: null });

    await recordLoginAttempt('user@example.com', true, null);

    expect(mockInsert).toHaveBeenCalledWith(
      expect.objectContaining({
        user_identifier: 'user@example.com',
        success: true,
        ip_address: null,
      }),
    );
  });

  it('does not throw when DB insert fails', async () => {
    mockInsert.mockResolvedValue({ error: { message: 'DB error' } });

    // Should not throw
    await expect(
      recordLoginAttempt('user@example.com', false),
    ).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// clearLoginAttempts
// ---------------------------------------------------------------------------

describe('clearLoginAttempts', () => {
  it('deletes all attempts for the given user', async () => {
    mockDelete.mockResolvedValue({ error: null });

    await clearLoginAttempts('user@example.com');

    expect(mockDelete).toHaveBeenCalledWith('user_identifier', 'user@example.com');
  });

  it('does not throw when DB delete fails', async () => {
    mockDelete.mockResolvedValue({ error: { message: 'DB error' } });

    await expect(clearLoginAttempts('user@example.com')).resolves.toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

describe('lockout constants', () => {
  it('MAX_FAILED_ATTEMPTS is 3', () => {
    expect(MAX_FAILED_ATTEMPTS).toBe(3);
  });

  it('LOCKOUT_DURATION_MS is 15 minutes', () => {
    expect(LOCKOUT_DURATION_MS).toBe(15 * 60 * 1000);
  });
});
