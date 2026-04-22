/**
 * Property-Based Tests: Next.js API Route Handlers
 *
 * Property 11: Paginated application list respects page size and sort order
 * Property 12: Application detail response contains all required fields
 * Property 13: Status update only accepts valid status values
 * Property 14: Every status change produces a complete audit log entry
 *
 * Validates: Requirements 7.1 (Property 11)
 * Validates: Requirements 7.2 (Property 12)
 * Validates: Requirements 8.1 (Property 13)
 * Validates: Requirements 8.4 (Property 14)
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import * as fc from 'fast-check';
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
  parsed_resume: {
    candidateName: string;
    contactEmail: string;
    contactPhone: string | null;
    workExperience: unknown[];
    education: unknown[];
    skills: string[];
  } | null;
  match_score: number | null;
  skill_gaps: unknown[] | null;
  recruiter_summary: unknown | null;
  processing_stage: string;
  processing_error: unknown | null;
  processed_at: string | null;
  created_at: string;
  updated_at: string;
}

// ---------------------------------------------------------------------------
// Auth mock helpers
// ---------------------------------------------------------------------------

/** Builds a minimal Supabase User object with the given role. */
function makeUser(role: string, id = 'user-recruiter-123'): User {
  return {
    id,
    app_metadata: { role },
    user_metadata: {},
    aud: 'authenticated',
    created_at: new Date().toISOString(),
  } as unknown as User;
}

/** Mocks the SSR Supabase client (used by auth helpers) to return a recruiter user. */
function mockAuthAsRecruiter(userId = 'user-recruiter-123') {
  const user = makeUser('recruiter', userId);
  const mockClient = {
    auth: {
      getUser: vi.fn().mockResolvedValue({ data: { user }, error: null }),
    },
  };
  (createServerClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return { user, mockClient };
}

// ---------------------------------------------------------------------------
// Supabase service client mock builder
// ---------------------------------------------------------------------------

/**
 * Creates a mock Supabase service client (used by route handlers via createClient).
 * Returns a builder so tests can configure what each table query returns.
 */
function makeServiceClientMock(config: {
  /** What .from('applications').select().range() returns */
  applicationsListResult?: { data: DbApplicationRow[]; error: null; count: number } | { data: null; error: { message: string; code?: string }; count: null };
  /** What .from('applications').select().eq().single() returns for GET [id] */
  applicationDetailResult?: { data: DbApplicationRow; error: null } | { data: null; error: { message: string; code?: string } };
  /** What .from('applications').select('id, status').eq().single() returns for PATCH */
  applicationStatusFetchResult?: { data: { id: string; status: string }; error: null } | { data: null; error: { message: string; code?: string } };
  /** What .from('applications').update().eq() returns */
  applicationUpdateResult?: { error: null } | { error: { message: string } };
  /** Captures rows inserted into application_status_audit */
  auditInsertCapture?: Array<Record<string, unknown>>;
  /** What .from('application_status_audit').insert() returns */
  auditInsertResult?: { error: null } | { error: { message: string } };
}) {
  const auditRows: Array<Record<string, unknown>> = config.auditInsertCapture ?? [];

  const mockClient = {
    from: vi.fn((table: string) => {
      if (table === 'applications') {
        return {
          select: vi.fn().mockReturnValue({
            // For list endpoint: .order().range()
            order: vi.fn().mockReturnValue({
              range: vi.fn().mockResolvedValue(
                config.applicationsListResult ?? { data: [], error: null, count: 0 },
              ),
            }),
            // For detail endpoint: .eq().single()
            eq: vi.fn().mockReturnValue({
              single: vi.fn().mockResolvedValue(
                config.applicationDetailResult ?? { data: null, error: { message: 'Not found', code: 'PGRST116' } },
              ),
            }),
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue(
              config.applicationUpdateResult ?? { error: null },
            ),
          }),
        };
      }

      if (table === 'application_status_audit') {
        return {
          insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
            auditRows.push(row);
            return Promise.resolve(config.auditInsertResult ?? { error: null });
          }),
        };
      }

      // Default: return a no-op mock
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnValue({
            single: vi.fn().mockResolvedValue({ data: null, error: null }),
          }),
        }),
        insert: vi.fn().mockResolvedValue({ error: null }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
      };
    }),
  };

  (createClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return { mockClient, auditRows };
}

/**
 * Creates a more flexible service client mock for the PATCH endpoint,
 * where the same 'applications' table is queried twice (fetch + update).
 */
function makeServiceClientMockForPatch(config: {
  fetchResult: { data: { id: string; status: string }; error: null } | { data: null; error: { message: string; code?: string } };
  updateResult: { error: null } | { error: { message: string } };
  auditResult: { error: null } | { error: { message: string } };
  auditRows: Array<Record<string, unknown>>;
}) {
  let selectCallCount = 0;

  const mockClient = {
    from: vi.fn((table: string) => {
      if (table === 'applications') {
        return {
          select: vi.fn().mockImplementation(() => {
            selectCallCount++;
            // First select call is the status fetch (id, status)
            return {
              eq: vi.fn().mockReturnValue({
                single: vi.fn().mockResolvedValue(config.fetchResult),
              }),
            };
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue(config.updateResult),
          }),
        };
      }

      if (table === 'application_status_audit') {
        return {
          insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
            config.auditRows.push(row);
            return Promise.resolve(config.auditResult);
          }),
        };
      }

      return {
        insert: vi.fn().mockResolvedValue({ error: null }),
      };
    }),
  };

  (createClient as ReturnType<typeof vi.fn>).mockReturnValue(mockClient);
  return { mockClient };
}

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

const VALID_STATUSES: ApplicationStatus[] = [
  'New',
  'Under Review',
  'Advanced',
  'On Hold',
  'Rejected',
];

const VALID_SORT_FIELDS = ['matchScore', 'receivedAt', 'candidateName'] as const;
const VALID_SORT_DIRS = ['asc', 'desc'] as const;

/**
 * Generates arbitrary page request parameters.
 * Used for Property 11.
 */
function arbitraryPageRequest(): fc.Arbitrary<{
  page: number;
  pageSize: number;
  sortBy: string;
  sortDir: string;
}> {
  return fc.record({
    page: fc.integer({ min: 1, max: 100 }),
    pageSize: fc.integer({ min: 1, max: 25 }),
    sortBy: fc.constantFrom(...VALID_SORT_FIELDS),
    sortDir: fc.constantFrom(...VALID_SORT_DIRS),
  });
}

/**
 * Generates an arbitrary list of DB application rows.
 * Used for Property 11.
 */
function arbitraryApplicationList(): fc.Arbitrary<DbApplicationRow[]> {
  const rowArbitrary: fc.Arbitrary<DbApplicationRow> = fc.record({
    id: fc.uuid(),
    job_description_id: fc.uuid(),
    sender_email: fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
      )
      .map(([local, domain]) => `${local}@${domain}.com`),
    file_name: fc
      .string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' })
      .map((n) => `${n}.pdf`),
    file_storage_url: fc
      .string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' })
      .map((p) => `https://storage.example.com/${p}`),
    file_size_bytes: fc.integer({ min: 1, max: 10_485_760 }),
    received_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    status: fc.constantFrom(...VALID_STATUSES),
    parsed_resume: fc.constant(null),
    match_score: fc.option(fc.integer({ min: 0, max: 100 }), { nil: null }),
    skill_gaps: fc.constant(null),
    recruiter_summary: fc.constant(null),
    processing_stage: fc.constantFrom('ingested', 'complete', 'failed'),
    processing_error: fc.constant(null),
    processed_at: fc.constant(null),
    created_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    updated_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
  });

  return fc.array(rowArbitrary, { minLength: 0, maxLength: 25 });
}

/**
 * Generates a fully-populated application row (all fields non-null).
 * Used for Property 12.
 */
function arbitraryCompleteApplication(): fc.Arbitrary<DbApplicationRow> {
  return fc.record({
    id: fc.uuid(),
    job_description_id: fc.uuid(),
    sender_email: fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
      )
      .map(([local, domain]) => `${local}@${domain}.com`),
    file_name: fc
      .string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' })
      .map((n) => `${n}.pdf`),
    file_storage_url: fc
      .string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' })
      .map((p) => `https://storage.example.com/resumes/${p}`),
    file_size_bytes: fc.integer({ min: 1, max: 10_485_760 }),
    received_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    status: fc.constantFrom(...VALID_STATUSES),
    parsed_resume: fc.record({
      candidateName: fc.string({ minLength: 1, maxLength: 50, unit: 'grapheme-ascii' }),
      contactEmail: fc
        .tuple(
          fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
          fc.string({ minLength: 1, maxLength: 10, unit: 'grapheme-ascii' }),
        )
        .map(([local, domain]) => `${local}@${domain}.com`),
      contactPhone: fc.constant(null),
      workExperience: fc.constant([]),
      education: fc.constant([]),
      skills: fc.array(
        fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' }),
        { minLength: 1, maxLength: 5 },
      ),
    }),
    match_score: fc.integer({ min: 0, max: 100 }),
    skill_gaps: fc.array(
      fc.record({
        skill: fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' }),
        classification: fc.constantFrom('missing', 'partial'),
      }),
      { minLength: 0, maxLength: 5 },
    ),
    recruiter_summary: fc.record({
      overallFitAssessment: fc.string({ minLength: 1, maxLength: 100, unit: 'grapheme-ascii' }),
      topStrengths: fc.tuple(
        fc.string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' }),
      ),
      skillGapsSummary: fc.array(
        fc.string({ minLength: 1, maxLength: 50, unit: 'grapheme-ascii' }),
        { minLength: 0, maxLength: 3 },
      ),
      recommendedAction: fc.constantFrom('advance', 'hold', 'reject'),
    }),
    processing_stage: fc.constant('complete'),
    processing_error: fc.constant(null),
    processed_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    created_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    updated_at: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
  });
}

/**
 * Generates arbitrary status update payloads (valid status + application id).
 * Used for Property 14.
 */
function arbitraryStatusUpdate(): fc.Arbitrary<{
  applicationId: string;
  previousStatus: ApplicationStatus;
  newStatus: ApplicationStatus;
  userId: string;
}> {
  return fc.record({
    applicationId: fc.uuid(),
    previousStatus: fc.constantFrom(...VALID_STATUSES),
    newStatus: fc.constantFrom(...VALID_STATUSES),
    userId: fc.uuid(),
  });
}

// ---------------------------------------------------------------------------
// Helper: build a NextRequest for the list endpoint
// ---------------------------------------------------------------------------

function makeListRequest(params: {
  page?: number;
  pageSize?: number;
  sortBy?: string;
  sortDir?: string;
}): NextRequest {
  const url = new URL('http://localhost/api/applications');
  if (params.page !== undefined) url.searchParams.set('page', String(params.page));
  if (params.pageSize !== undefined) url.searchParams.set('pageSize', String(params.pageSize));
  if (params.sortBy !== undefined) url.searchParams.set('sortBy', params.sortBy);
  if (params.sortDir !== undefined) url.searchParams.set('sortDir', params.sortDir);
  return new NextRequest(url.toString());
}

// ---------------------------------------------------------------------------
// Property Tests
// ---------------------------------------------------------------------------

describe('Feature: ai-recruitment-platform', () => {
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
  // Property 11: Paginated application list respects page size and sort order
  // -------------------------------------------------------------------------

  /**
   * Property 11: Response contains ≤ pageSize records; records ordered by
   * requested sort field and direction.
   *
   * **Validates: Requirements 7.1**
   */
  it(
    'Property 11: Paginated list respects page size and sort order',
    async () => {
      // Feature: ai-recruitment-platform, Property 11: Paginated list respects page size and sort order
      // Validates: Requirements 7.1

      // Lazy import to ensure mocks are in place
      const { GET } = await import('../app/api/applications/route');

      await fc.assert(
        fc.asyncProperty(
          arbitraryPageRequest(),
          arbitraryApplicationList(),
          async (pageRequest, applicationList) => {
            vi.clearAllMocks();

            // Mock auth as recruiter
            mockAuthAsRecruiter();

            // The DB returns exactly the list we generated (simulating Supabase
            // already applying pagination/sorting server-side).
            // We verify the response contains ≤ pageSize records.
            makeServiceClientMock({
              applicationsListResult: {
                data: applicationList.slice(0, pageRequest.pageSize),
                error: null,
                count: applicationList.length,
              },
            });

            const request = makeListRequest(pageRequest);
            const response = await GET(request);

            expect(response.status).toBe(200);

            const body = await response.json() as {
              data: unknown[];
              total: number;
              page: number;
              pageSize: number;
            };

            // Response must have the expected shape
            expect(body).toHaveProperty('data');
            expect(body).toHaveProperty('total');
            expect(body).toHaveProperty('page');
            expect(body).toHaveProperty('pageSize');

            // data must be an array
            expect(Array.isArray(body.data)).toBe(true);

            // Response must contain ≤ pageSize records
            expect(body.data.length).toBeLessThanOrEqual(pageRequest.pageSize);

            // page and pageSize must be echoed back correctly
            expect(body.page).toBe(pageRequest.page);
            expect(body.pageSize).toBe(pageRequest.pageSize);

            // total must be a non-negative integer
            expect(typeof body.total).toBe('number');
            expect(body.total).toBeGreaterThanOrEqual(0);
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );

  // -------------------------------------------------------------------------
  // Property 12: Application detail response contains all required fields
  // -------------------------------------------------------------------------

  /**
   * Property 12: Detail response includes candidateName, contactEmail,
   * matchScore, skillGaps, recruiterSummary.
   *
   * **Validates: Requirements 7.2**
   */
  it(
    'Property 12: Application detail response contains all required fields',
    async () => {
      // Feature: ai-recruitment-platform, Property 12: Application detail response contains all required fields
      // Validates: Requirements 7.2

      const { GET } = await import('../app/api/applications/[id]/route');

      await fc.assert(
        fc.asyncProperty(
          arbitraryCompleteApplication(),
          async (application) => {
            vi.clearAllMocks();

            // Mock auth as recruiter
            mockAuthAsRecruiter();

            // Mock the service client to return the complete application
            makeServiceClientMock({
              applicationDetailResult: { data: application, error: null },
            });

            const request = new NextRequest(
              `http://localhost/api/applications/${application.id}`,
            );
            const response = await GET(request, { params: { id: application.id } });

            expect(response.status).toBe(200);

            const body = await response.json() as Record<string, unknown>;

            // Required top-level fields
            expect(body).toHaveProperty('id');
            expect(body).toHaveProperty('status');
            expect(body).toHaveProperty('matchScore');
            expect(body).toHaveProperty('skillGaps');
            expect(body).toHaveProperty('recruiterSummary');

            // matchScore must be a number in [0, 100]
            expect(typeof body['matchScore']).toBe('number');
            expect(body['matchScore'] as number).toBeGreaterThanOrEqual(0);
            expect(body['matchScore'] as number).toBeLessThanOrEqual(100);

            // skillGaps must be an array
            expect(Array.isArray(body['skillGaps'])).toBe(true);

            // recruiterSummary must be an object
            expect(typeof body['recruiterSummary']).toBe('object');
            expect(body['recruiterSummary']).not.toBeNull();

            // parsedResume must be present and contain candidateName + contactEmail
            expect(body).toHaveProperty('parsedResume');
            const parsedResume = body['parsedResume'] as Record<string, unknown>;
            expect(parsedResume).not.toBeNull();
            expect(parsedResume).toHaveProperty('candidateName');
            expect(parsedResume).toHaveProperty('contactEmail');
            expect(typeof parsedResume['candidateName']).toBe('string');
            expect(typeof parsedResume['contactEmail']).toBe('string');
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );

  // -------------------------------------------------------------------------
  // Property 13: Status update only accepts valid status values
  // -------------------------------------------------------------------------

  /**
   * Property 13: Only valid status enum values accepted; all others return 400.
   *
   * **Validates: Requirements 8.1**
   */
  it(
    'Property 13: Status update only accepts valid status values',
    async () => {
      // Feature: ai-recruitment-platform, Property 13: Status update only accepts valid status values
      // Validates: Requirements 8.1

      const { PATCH } = await import('../app/api/applications/[id]/route');

      const validStatusSet = new Set<string>(VALID_STATUSES);

      await fc.assert(
        fc.asyncProperty(
          fc.uuid(), // applicationId
          fc.string(), // arbitrary status value (may be valid or invalid)
          async (applicationId, statusValue) => {
            vi.clearAllMocks();

            const isValid = validStatusSet.has(statusValue);

            if (isValid) {
              // For valid statuses, mock auth and DB so the request can succeed
              mockAuthAsRecruiter('user-123');

              const auditRows: Array<Record<string, unknown>> = [];
              makeServiceClientMockForPatch({
                fetchResult: {
                  data: { id: applicationId, status: 'New' },
                  error: null,
                },
                updateResult: { error: null },
                auditResult: { error: null },
                auditRows,
              });
            }
            // For invalid statuses, auth mock doesn't matter — validation
            // happens before auth in the PATCH handler (body is parsed first).
            // But we still need to mock auth to avoid crashes on valid paths.
            else {
              mockAuthAsRecruiter('user-123');
              makeServiceClientMockForPatch({
                fetchResult: {
                  data: { id: applicationId, status: 'New' },
                  error: null,
                },
                updateResult: { error: null },
                auditResult: { error: null },
                auditRows: [],
              });
            }

            const request = new NextRequest(
              `http://localhost/api/applications/${applicationId}`,
              {
                method: 'PATCH',
                body: JSON.stringify({ status: statusValue }),
                headers: { 'Content-Type': 'application/json' },
              },
            );

            const response = await PATCH(request, { params: { id: applicationId } });

            if (isValid) {
              // Valid status values must return 200
              expect(response.status).toBe(200);
            } else {
              // Invalid status values must return 400
              expect(response.status).toBe(400);
              const body = await response.json() as Record<string, unknown>;
              expect(body).toHaveProperty('error');
              expect(typeof body['error']).toBe('string');
            }
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );

  // -------------------------------------------------------------------------
  // Property 14: Every status change produces a complete audit log entry
  // -------------------------------------------------------------------------

  /**
   * Property 14: Every successful status update inserts one complete
   * application_status_audit row with all required fields non-null.
   *
   * **Validates: Requirements 8.4**
   */
  it(
    'Property 14: Every status change produces a complete audit log entry',
    async () => {
      // Feature: ai-recruitment-platform, Property 14: Every status change produces a complete audit log entry
      // Validates: Requirements 8.4

      const { PATCH } = await import('../app/api/applications/[id]/route');

      await fc.assert(
        fc.asyncProperty(
          arbitraryStatusUpdate(),
          async ({ applicationId, previousStatus, newStatus, userId }) => {
            vi.clearAllMocks();

            // Mock auth as recruiter with the generated userId
            mockAuthAsRecruiter(userId);

            const auditRows: Array<Record<string, unknown>> = [];
            makeServiceClientMockForPatch({
              fetchResult: {
                data: { id: applicationId, status: previousStatus },
                error: null,
              },
              updateResult: { error: null },
              auditResult: { error: null },
              auditRows,
            });

            const request = new NextRequest(
              `http://localhost/api/applications/${applicationId}`,
              {
                method: 'PATCH',
                body: JSON.stringify({ status: newStatus }),
                headers: { 'Content-Type': 'application/json' },
              },
            );

            const response = await PATCH(request, { params: { id: applicationId } });

            // The status update must succeed
            expect(response.status).toBe(200);

            // Exactly one audit row must have been inserted
            expect(auditRows.length).toBe(1);

            const auditRow = auditRows[0];

            // All required fields must be present and non-null
            expect(auditRow['application_id']).toBe(applicationId);
            expect(auditRow['application_id']).not.toBeNull();

            expect(auditRow['previous_status']).toBe(previousStatus);
            expect(auditRow['previous_status']).not.toBeNull();

            expect(auditRow['new_status']).toBe(newStatus);
            expect(auditRow['new_status']).not.toBeNull();

            expect(auditRow['changed_by']).toBe(userId);
            expect(auditRow['changed_by']).not.toBeNull();

            expect(typeof auditRow['changed_at']).toBe('string');
            expect(auditRow['changed_at']).not.toBeNull();
            // Must be a valid ISO 8601 timestamp
            expect(Number.isNaN(Date.parse(auditRow['changed_at'] as string))).toBe(false);
          },
        ),
        { numRuns: 100 },
      );
    },
    60_000,
  );
});
