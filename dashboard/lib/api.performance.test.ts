/**
 * Integration Tests: Dashboard API Performance
 *
 * Task 17.3 — GET /api/applications response time SLA
 *   - 25-record page must respond within 2000ms (Requirement 7.3)
 *   - Filtered query (status + minScore) must respond within 1000ms (Requirement 7.4)
 *
 * Task 17.4 — PATCH /api/applications/[id] status persistence timing
 *   - Status update must be reflected in the DB within 2000ms (Requirement 8.2)
 *
 * These are integration tests that call the route handler functions directly
 * with mock NextRequest objects and a mocked Supabase client.  The Supabase
 * mock resolves immediately, so the measured time reflects only the handler's
 * own processing overhead — not real network latency.  The SLA limits are the
 * requirements from the spec; with a fast mock the tests will pass comfortably
 * and will catch any accidental blocking work introduced into the handlers.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { NextRequest } from 'next/server';

// ---------------------------------------------------------------------------
// Mock @supabase/ssr and next/headers before importing route handlers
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

// Mock @supabase/supabase-js createClient used by the route handlers
vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(),
}));

import { createServerClient } from '@supabase/ssr';
import { createClient } from '@supabase/supabase-js';
import type { User } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type ApplicationStatus = 'New' | 'Under Review' | 'Advanced' | 'On Hold' | 'Rejected';

interface DbApplicationRow {
  id: string;
  job_description_id: string;
  sender_email: string;
  file_name: string;
  file_storage_url: string;
  file_size_bytes: number;
  received_at: string;
  status: ApplicationStatus;
  parsed_resume: null;
  match_score: number | null;
  skill_gaps: null;
  recruiter_summary: null;
  processing_stage: string;
  processing_error: null;
  processed_at: null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Test data helpers
// ---------------------------------------------------------------------------

/** Builds a minimal DB application row for a given index. */
function makeApplicationRow(index: number): DbApplicationRow {
  return {
    id: `app-id-${index}`,
    job_description_id: 'jd-id-1',
    sender_email: `candidate${index}@example.com`,
    file_name: `resume-${index}.pdf`,
    file_storage_url: `https://storage.example.com/resumes/resume-${index}.pdf`,
    file_size_bytes: 102_400,
    received_at: new Date(Date.now() - index * 60_000).toISOString(),
    status: 'New',
    parsed_resume: null,
    match_score: 50 + (index % 50),
    skill_gaps: null,
    recruiter_summary: null,
    processing_stage: 'complete',
    processing_error: null,
    processed_at: null,
    created_at: new Date(Date.now() - index * 60_000).toISOString(),
    updated_at: new Date(Date.now() - index * 60_000).toISOString(),
  };
}

/** Generates an array of `count` application rows. */
function makeApplicationRows(count: number): DbApplicationRow[] {
  return Array.from({ length: count }, (_, i) => makeApplicationRow(i));
}

// ---------------------------------------------------------------------------
// Auth mock helpers
// ---------------------------------------------------------------------------

/** Mocks the SSR Supabase client (used by auth helpers) to return a recruiter. */
function mockAuthAsRecruiter(userId = 'user-recruiter-123') {
  const user: User = {
    id: userId,
    app_metadata: { role: 'recruiter' },
    user_metadata: {},
    aud: 'authenticated',
    created_at: new Date().toISOString(),
  } as unknown as User;

  const mockClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
    },
  };
  (createServerClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return { user };
}

// ---------------------------------------------------------------------------
// Supabase service client mock builders
// ---------------------------------------------------------------------------

/**
 * Mocks the service client for GET /api/applications.
 *
 * The route handler chains filter methods (eq, gte, lte, order, range) on the
 * same query object.  We build a single chainable proxy that returns itself for
 * every filter/sort method and only resolves when `.range()` is called.
 */
function mockServiceClientForList(rows: DbApplicationRow[], total: number) {
  // Build a chainable query object: every method returns `chainable` itself,
  // except `.range()` which returns the resolved promise.
  const chainable: Record<string, unknown> = {};
  const filterMethods = ['eq', 'neq', 'gte', 'lte', 'gt', 'lt', 'like', 'ilike', 'in', 'order'];
  for (const method of filterMethods) {
    chainable[method] = vi.fn().mockReturnValue(chainable);
  }
  chainable['range'] = vi.fn().mockResolvedValue({ data: rows, error: null, count: total });

  const mockClient = {
    from: vi.fn(() => ({
      select: vi.fn().mockReturnValue(chainable),
    })),
  };
  (createClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return mockClient;
}

/**
 * Mocks the service client for PATCH /api/applications/[id].
 * Captures the audit row inserted and resolves immediately.
 */
function mockServiceClientForPatch(config: {
  applicationId: string;
  currentStatus: ApplicationStatus;
  auditRows: Array<Record<string, unknown>>;
}) {
  const mockClient = {
    from: vi.fn((table: string) => {
      if (table === 'applications') {
        return {
          select: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue({
                data: { id: config.applicationId, status: config.currentStatus },
                error: null,
              }),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        };
      }
      if (table === 'application_status_audit') {
        return {
          insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
            config.auditRows.push(row);
            return Promise.resolve({ error: null });
          }),
        };
      }
      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    }),
  };
  (createClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return mockClient;
}

// ---------------------------------------------------------------------------
// Request builders
// ---------------------------------------------------------------------------

function makeListRequest(params: Record<string, string> = {}): NextRequest {
  const url = new URL('http://localhost/api/applications');
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return new NextRequest(url.toString());
}

function makePatchRequest(applicationId: string, status: ApplicationStatus): NextRequest {
  return new NextRequest(`http://localhost/api/applications/${applicationId}`, {
    method: 'PATCH',
    body: JSON.stringify({ status }),
    headers: { 'Content-Type': 'application/json' },
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Dashboard API Performance Integration Tests', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env['NEXT_PUBLIC_SUPABASE_URL'] = 'https://test.supabase.co';
    process.env['NEXT_PUBLIC_SUPABASE_ANON_KEY'] = 'test-anon-key';
    process.env['SUPABASE_URL'] = 'https://test.supabase.co';
    process.env['SUPABASE_SERVICE_ROLE_KEY'] = 'test-service-key';
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Task 17.3 — GET /api/applications performance
  // -------------------------------------------------------------------------

  describe('Task 17.3: GET /api/applications response time', () => {
    /**
     * Requirement 7.3: The dashboard must load within 2 seconds for a
     * standard 25-record page.
     *
     * Validates: Requirements 7.3
     */
    it('returns a 25-record page within 2000ms', async () => {
      const { GET } = await import('../app/api/applications/route');

      const rows = makeApplicationRows(25);
      mockAuthAsRecruiter();
      mockServiceClientForList(rows, 25);

      const request = makeListRequest({ page: '1', pageSize: '25' });

      const start = performance.now();
      const response = await GET(request);
      const elapsed = performance.now() - start;

      expect(response.status).toBe(200);

      const body = await response.json() as {
        data: unknown[];
        total: number;
        page: number;
        pageSize: number;
      };

      expect(body.data).toHaveLength(25);
      expect(body.total).toBe(25);
      expect(body.page).toBe(1);
      expect(body.pageSize).toBe(25);

      // SLA: handler must complete within 2000ms (Requirement 7.3)
      expect(elapsed).toBeLessThan(2000);
    });

    /**
     * Requirement 7.4: Filtered queries (by status and/or score) must
     * complete within 1 second.
     *
     * Validates: Requirements 7.4
     */
    it('returns a filtered query (status + minScore) within 1000ms', async () => {
      const { GET } = await import('../app/api/applications/route');

      // Simulate a filtered result set — 10 records matching the filter
      const rows = makeApplicationRows(10);
      mockAuthAsRecruiter();

      // For filtered queries the mock still resolves immediately
      mockServiceClientForList(rows, 10);

      const request = makeListRequest({
        page: '1',
        pageSize: '25',
        status: 'Advanced',
        minScore: '70',
      });

      const start = performance.now();
      const response = await GET(request);
      const elapsed = performance.now() - start;

      expect(response.status).toBe(200);

      const body = await response.json() as {
        data: unknown[];
        total: number;
        page: number;
        pageSize: number;
      };

      expect(Array.isArray(body.data)).toBe(true);
      expect(typeof body.total).toBe('number');

      // SLA: filtered handler must complete within 1000ms (Requirement 7.4)
      expect(elapsed).toBeLessThan(1000);
    });
  });

  // -------------------------------------------------------------------------
  // Task 17.4 — PATCH /api/applications/[id] status persistence timing
  // -------------------------------------------------------------------------

  describe('Task 17.4: PATCH /api/applications/[id] status persistence timing', () => {
    /**
     * Requirement 8.2: Status updates must be reflected in the database
     * within 2 seconds of the recruiter's action.
     *
     * We measure the full round-trip of the PATCH handler (from request
     * dispatch to response received).  With a mocked DB the elapsed time
     * represents only handler overhead; the 2000ms limit is the SLA from
     * the spec.
     *
     * Validates: Requirements 8.2
     */
    it('completes the status update DB write within 2000ms', async () => {
      const { PATCH } = await import('../app/api/applications/[id]/route');

      const applicationId = 'app-id-perf-test';
      const auditRows: Array<Record<string, unknown>> = [];

      mockAuthAsRecruiter('user-recruiter-perf');
      mockServiceClientForPatch({
        applicationId,
        currentStatus: 'New',
        auditRows,
      });

      const request = makePatchRequest(applicationId, 'Under Review');

      const start = performance.now();
      const response = await PATCH(request, { params: { id: applicationId } });
      const elapsed = performance.now() - start;

      expect(response.status).toBe(200);

      const body = await response.json() as {
        id: string;
        status: string;
        previousStatus: string;
        updatedAt: string;
      };

      // Verify the update was applied correctly
      expect(body.id).toBe(applicationId);
      expect(body.status).toBe('Under Review');
      expect(body.previousStatus).toBe('New');
      expect(typeof body.updatedAt).toBe('string');
      expect(Number.isNaN(Date.parse(body.updatedAt))).toBe(false);

      // Verify the audit row was written
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]!['application_id']).toBe(applicationId);
      expect(auditRows[0]!['new_status']).toBe('Under Review');
      expect(auditRows[0]!['previous_status']).toBe('New');

      // SLA: DB write (as measured by handler completion) must be within 2000ms
      // (Requirement 8.2)
      expect(elapsed).toBeLessThan(2000);
    });

    /**
     * Additional timing check: verify the SLA holds for all five valid
     * status values, ensuring no particular status triggers unexpected delay.
     *
     * Validates: Requirements 8.2
     */
    it.each([
      ['New', 'Under Review'],
      ['Under Review', 'Advanced'],
      ['Advanced', 'On Hold'],
      ['On Hold', 'Rejected'],
      ['Rejected', 'New'],
    ] as [ApplicationStatus, ApplicationStatus][])(
      'status transition %s → %s completes within 2000ms',
      async (fromStatus, toStatus) => {
        const { PATCH } = await import('../app/api/applications/[id]/route');

        const applicationId = `app-id-${fromStatus.replace(/\s/g, '-').toLowerCase()}`;
        const auditRows: Array<Record<string, unknown>> = [];

        vi.clearAllMocks();
        mockAuthAsRecruiter();
        mockServiceClientForPatch({
          applicationId,
          currentStatus: fromStatus,
          auditRows,
        });

        const request = makePatchRequest(applicationId, toStatus);

        const start = performance.now();
        const response = await PATCH(request, { params: { id: applicationId } });
        const elapsed = performance.now() - start;

        expect(response.status).toBe(200);

        const body = await response.json() as { status: string; previousStatus: string };
        expect(body.status).toBe(toStatus);
        expect(body.previousStatus).toBe(fromStatus);

        // SLA: each transition must complete within 2000ms (Requirement 8.2)
        expect(elapsed).toBeLessThan(2000);
      },
    );
  });
});
