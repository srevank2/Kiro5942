/**
 * Property-Based Tests for DBWriter and PipelineRunner
 *
 * Feature: ai-recruitment-platform
 * Property 8:  Exactly 4 DB write attempts (1 initial + 3 retries) before permanent failure
 * Property 17: Every stage transition inserts a pipeline_events row with all required fields
 * Property 18: Slow runs (> 30s) always produce a pipeline_events warning entry
 *
 * Validates: Requirements 6.3  (Property 8)
 * Validates: Requirements 10.1 (Property 17)
 * Validates: Requirements 10.3 (Property 18)
 */

import * as fc from 'fast-check';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { DBWriter, type SupabaseDBClient, type PipelineStage } from './db-writer.js';
import { PipelineRunner } from './pipeline-runner.js';
import type { ApplicationRecord } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates arbitrary ApplicationRecord objects.
 * Used for Property 8 (DB retry count).
 */
function arbitraryApplicationRecord(): fc.Arbitrary<ApplicationRecord> {
  const processingStages: ApplicationRecord['processingStage'][] = [
    'ingested',
    'extracting',
    'parsing',
    'evaluating',
    'complete',
    'failed',
  ];
  const statuses: ApplicationRecord['status'][] = [
    'New',
    'Under Review',
    'Advanced',
    'On Hold',
    'Rejected',
  ];

  return fc.record({
    id: fc.uuid(),
    jobDescriptionId: fc.uuid(),
    senderEmail: fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 15, unit: 'grapheme-ascii' }),
        fc.constantFrom('com', 'org', 'net', 'io'),
      )
      .map(([local, domain, tld]) => `${local}@${domain}.${tld}`),
    fileName: fc
      .string({ minLength: 1, maxLength: 50, unit: 'grapheme-ascii' })
      .map((name) => `${name}.pdf`),
    fileStorageUrl: fc
      .string({ minLength: 1, maxLength: 50, unit: 'grapheme-ascii' })
      .map((path) => `https://storage.example.com/${path}`),
    fileSizeBytes: fc.integer({ min: 1, max: 10_485_760 }),
    receivedAt: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    status: fc.constantFrom(...statuses),
    parsedResume: fc.constant(null),
    matchScore: fc.constant(null),
    skillGaps: fc.constant(null),
    recruiterSummary: fc.constant(null),
    processingStage: fc.constantFrom(...processingStages),
    processingError: fc.constant(null),
    processedAt: fc.constant(null),
    createdAt: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
    updatedAt: fc
      .date({ min: new Date('2020-01-01'), max: new Date('2030-01-01') })
      .map((d) => d.toISOString()),
  });
}

/**
 * Generates arbitrary stage/outcome pairs for pipeline stage transitions.
 * Used for Property 17 (pipeline event logging).
 */
function arbitraryStageTransition(): fc.Arbitrary<{
  applicationId: string;
  stage: PipelineStage;
}> {
  const stages: PipelineStage[] = [
    'ingested',
    'extracting',
    'parsing',
    'evaluating',
    'complete',
    'failed',
  ];

  return fc.record({
    applicationId: fc.uuid(),
    stage: fc.constantFrom(...stages),
  });
}

/**
 * Generates arbitrary elapsed times that exceed the 30-second latency threshold.
 * Used for Property 18 (latency warning emission).
 */
function arbitrarySlowProcessingRun(): fc.Arbitrary<{
  applicationId: string;
  elapsedMs: number;
}> {
  return fc.record({
    applicationId: fc.uuid(),
    // Elapsed time strictly greater than 30 000 ms (30 seconds)
    elapsedMs: fc.integer({ min: 30_001, max: 300_000 }),
  });
}

// ---------------------------------------------------------------------------
// Mock factory helpers
// ---------------------------------------------------------------------------

/**
 * Creates a SupabaseDBClient mock where every insert/update always fails.
 * Tracks the total number of insert calls made.
 */
function makeAlwaysFailingSupabase(errorMessage: string): {
  supabase: SupabaseDBClient;
  getCallCount: () => number;
} {
  let callCount = 0;

  const supabase: SupabaseDBClient = {
    from: (_table: string) => ({
      insert: vi.fn().mockImplementation(() => {
        callCount++;
        return Promise.resolve({ error: { message: errorMessage } });
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockImplementation(() => {
          callCount++;
          return Promise.resolve({ error: { message: errorMessage } });
        }),
      }),
    }),
  };

  return { supabase, getCallCount: () => callCount };
}

/**
 * Creates a SupabaseDBClient mock that succeeds for all operations and
 * captures every row inserted into `pipeline_events`.
 */
function makeCapturingSupabase(): {
  supabase: SupabaseDBClient;
  getPipelineEventRows: () => Record<string, unknown>[];
} {
  const pipelineEventRows: Record<string, unknown>[] = [];

  const supabase: SupabaseDBClient = {
    from: (table: string) => ({
      insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
        if (table === 'pipeline_events') {
          pipelineEventRows.push(row);
        }
        return Promise.resolve({ error: null });
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockResolvedValue({ error: null }),
      }),
    }),
  };

  return { supabase, getPipelineEventRows: () => pipelineEventRows };
}

// ---------------------------------------------------------------------------
// Property Tests
// ---------------------------------------------------------------------------

describe('Feature: ai-recruitment-platform', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Property 8: Database write failure triggers exactly four total write attempts
  // -------------------------------------------------------------------------
  it(
    'Property 8: Exactly 4 DB write attempts (1 initial + 3 retries) before permanent failure',
    async () => {
      // Feature: ai-recruitment-platform, Property 8: Exactly 4 DB write attempts before permanent failure
      // Validates: Requirements 6.3

      // Mock setTimeout to resolve immediately so backoff delays don't slow tests
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn: TimerHandler) => {
        if (typeof fn === 'function') fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      });

      await fc.assert(
        fc.asyncProperty(arbitraryApplicationRecord(), async (record) => {
          let callCount = 0;

          const supabase: SupabaseDBClient = {
            from: (_table: string) => ({
              insert: vi.fn().mockImplementation(() => {
                callCount++;
                return Promise.resolve({ error: { message: 'DB unavailable' } });
              }),
              update: vi.fn().mockReturnValue({
                eq: vi.fn().mockResolvedValue({ error: null }),
              }),
            }),
          };

          const writer = new DBWriter(supabase);

          // Reset call count for each iteration
          callCount = 0;

          // insertApplication must throw after exhausting all retries
          await expect(writer.insertApplication(record)).rejects.toThrow(
            /Failed to insert Application Record after 4 attempts/,
          );

          // Exactly 4 total calls: 1 initial + 3 retries
          expect(callCount).toBe(4);
        }),
        { numRuns: 100 },
      );
    },
    30_000,
  );

  // -------------------------------------------------------------------------
  // Property 17: Every pipeline stage transition produces a structured log entry
  // -------------------------------------------------------------------------
  it(
    'Property 17: Every stage transition inserts a pipeline_events row with all required fields',
    async () => {
      // Feature: ai-recruitment-platform, Property 17: Every stage transition inserts a pipeline_events row with all required fields
      // Validates: Requirements 10.1
      await fc.assert(
        fc.asyncProperty(
          arbitraryStageTransition(),
          async ({ applicationId, stage }) => {
            const { supabase, getPipelineEventRows } = makeCapturingSupabase();
            const writer = new DBWriter(supabase);
            const runner = new PipelineRunner(writer, applicationId);

            // Perform the stage transition
            await runner.transitionStage(stage);

            const rows = getPipelineEventRows();

            // Exactly one pipeline_events row must have been inserted
            expect(rows.length).toBeGreaterThanOrEqual(1);

            // The most recently inserted row corresponds to this transition
            const row = rows[rows.length - 1];

            // Required field: application_id
            expect(row['application_id']).toBe(applicationId);

            // Required field: stage
            expect(row['stage']).toBe(stage);

            // Required field: outcome — must be 'success' or 'failure'
            expect(['success', 'failure']).toContain(row['outcome']);

            // Required field: occurred_at — must be a non-empty ISO 8601 string
            expect(typeof row['occurred_at']).toBe('string');
            expect((row['occurred_at'] as string).length).toBeGreaterThan(0);
            // Validate it parses as a valid date
            expect(Number.isNaN(Date.parse(row['occurred_at'] as string))).toBe(false);
          },
        ),
        { numRuns: 100 },
      );
    },
    30_000,
  );

  // -------------------------------------------------------------------------
  // Property 18: Latency warning is emitted when processing exceeds 30 seconds
  // -------------------------------------------------------------------------
  it(
    "Property 18: Slow runs (> 30s) always produce a pipeline_events warning entry",
    async () => {
      // Feature: ai-recruitment-platform, Property 18: Slow runs (> 30s) always produce a pipeline_events warning entry
      // Validates: Requirements 10.3
      await fc.assert(
        fc.asyncProperty(
          arbitrarySlowProcessingRun(),
          async ({ applicationId, elapsedMs }) => {
            const { supabase, getPipelineEventRows } = makeCapturingSupabase();
            const writer = new DBWriter(supabase);
            const runner = new PipelineRunner(writer, applicationId);

            // Mock Date.now() to simulate a slow run:
            // - First call (start()): returns a fixed epoch
            // - Subsequent calls (checkLatency()): returns epoch + elapsedMs
            const startEpoch = 1_700_000_000_000;
            const dateNowSpy = vi
              .spyOn(Date, 'now')
              .mockReturnValueOnce(startEpoch)
              .mockReturnValue(startEpoch + elapsedMs);

            try {
              runner.start();
              await runner.checkLatency();
            } finally {
              dateNowSpy.mockRestore();
            }

            const rows = getPipelineEventRows();

            // At least one warning row must have been inserted
            const warningRows = rows.filter((r) => r['outcome'] === 'warning');
            expect(warningRows.length).toBeGreaterThanOrEqual(1);

            const warningRow = warningRows[0];

            // Required field: application_id
            expect(warningRow['application_id']).toBe(applicationId);

            // Required field: outcome = 'warning'
            expect(warningRow['outcome']).toBe('warning');

            // Required field: occurred_at — valid ISO 8601 timestamp
            expect(typeof warningRow['occurred_at']).toBe('string');
            expect(Number.isNaN(Date.parse(warningRow['occurred_at'] as string))).toBe(false);

            // Metadata must include elapsedMs
            const metadata = warningRow['metadata'] as Record<string, unknown> | undefined;
            expect(metadata).toBeDefined();
            expect(typeof metadata!['elapsedMs']).toBe('number');
            expect((metadata!['elapsedMs'] as number)).toBeGreaterThan(30_000);
          },
        ),
        { numRuns: 100 },
      );
    },
    30_000,
  );
});
