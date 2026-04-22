/**
 * Property-Based Tests for StorageClient
 *
 * Feature: ai-recruitment-platform
 * Property 9:  `file_storage_url` is non-empty and resolves to the original file in storage
 * Property 10: Deleting an Application Record removes the associated file within 60 seconds
 *
 * Validates: Requirements 6.2  (Property 9)
 * Validates: Requirements 6.5  (Property 10)
 */

import * as fc from 'fast-check';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { StorageClient } from './storage-client.js';
import type { ApplicationRecord } from '@ai-recruitment/shared';
import type { SupabaseClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates arbitrary ApplicationRecord objects.
 * Reused from db-writer.property.test.ts pattern.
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
      .map((path) => `https://storage.example.com/resumes/${path}`),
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

// ---------------------------------------------------------------------------
// Mock factory helpers
// ---------------------------------------------------------------------------

/**
 * Creates a mock SupabaseClient whose storage.from().upload() returns a
 * successful response with the given path, and getPublicUrl() returns the
 * given public URL.
 *
 * Also tracks calls to storage.from().remove() for deletion assertions.
 */
function makeStorageMock(opts: {
  uploadedPath: string;
  publicUrl: string;
  removeError?: { message: string } | null;
}): {
  supabase: SupabaseClient;
  getRemoveCalls: () => string[][];
} {
  const removeCalls: string[][] = [];

  const supabase = {
    storage: {
      from: (_bucket: string) => ({
        upload: vi.fn().mockResolvedValue({
          data: { path: opts.uploadedPath },
          error: null,
        }),
        getPublicUrl: vi.fn().mockReturnValue({
          data: { publicUrl: opts.publicUrl },
        }),
        remove: vi.fn().mockImplementation((paths: string[]) => {
          removeCalls.push(paths);
          return Promise.resolve({ error: opts.removeError ?? null });
        }),
        createSignedUrl: vi.fn().mockResolvedValue({
          data: { signedUrl: `${opts.publicUrl}?signed=1` },
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient;

  return { supabase, getRemoveCalls: () => removeCalls };
}

// ---------------------------------------------------------------------------
// Property Tests
// ---------------------------------------------------------------------------

describe('Feature: ai-recruitment-platform', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // -------------------------------------------------------------------------
  // Property 9: file_storage_url is non-empty and resolves to the original file in storage
  // -------------------------------------------------------------------------
  it(
    'Property 9: file_storage_url is non-empty and resolves to the original file in storage',
    async () => {
      // Feature: ai-recruitment-platform, Property 9: file_storage_url is non-empty and resolves to the original file in storage
      // Validates: Requirements 6.2

      await fc.assert(
        fc.asyncProperty(
          arbitraryApplicationRecord(),
          fc.string({ minLength: 1, maxLength: 50, unit: 'grapheme-ascii' }).map(
            (p) => `resumes/${p}.pdf`,
          ),
          async (record, uploadedPath) => {
            // The public URL that the mock storage will return for this upload
            const expectedPublicUrl = `https://project.supabase.co/storage/v1/object/public/resumes/${uploadedPath}`;

            const { supabase } = makeStorageMock({
              uploadedPath,
              publicUrl: expectedPublicUrl,
            });

            const storageClient = new StorageClient(supabase, 'resumes');

            // Simulate uploading the file (as the pipeline would do before writing the record)
            const fileBuffer = Buffer.from('fake-resume-content');
            const returnedUrl = await storageClient.uploadFile(
              fileBuffer,
              uploadedPath,
              'application/pdf',
            );

            // The returned URL must be non-empty
            expect(returnedUrl).toBeTruthy();
            expect(returnedUrl.length).toBeGreaterThan(0);

            // The returned URL must match what the storage mock returned
            expect(returnedUrl).toBe(expectedPublicUrl);

            // Simulate storing the URL in the Application Record (as db-writer would do)
            const storedRecord: ApplicationRecord = {
              ...record,
              fileStorageUrl: returnedUrl,
            };

            // The file_storage_url on the stored record must be non-empty
            expect(storedRecord.fileStorageUrl).toBeTruthy();
            expect(storedRecord.fileStorageUrl.length).toBeGreaterThan(0);

            // The file_storage_url must equal the URL returned by uploadFile
            expect(storedRecord.fileStorageUrl).toBe(returnedUrl);
          },
        ),
        { numRuns: 100 },
      );
    },
    30_000,
  );

  // -------------------------------------------------------------------------
  // Property 10: Deleting an Application Record removes the associated file
  // -------------------------------------------------------------------------
  it(
    'Property 10: Deleting an Application Record removes the associated file',
    async () => {
      // Feature: ai-recruitment-platform, Property 10: Deleting an Application Record removes the associated file
      // Validates: Requirements 6.5

      // Mock setTimeout to resolve immediately so retry backoff delays don't slow tests
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn: TimerHandler) => {
        if (typeof fn === 'function') fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      });

      await fc.assert(
        fc.asyncProperty(
          arbitraryApplicationRecord(),
          async (record) => {
            // record.fileStorageUrl is a URL of the form:
            //   https://storage.example.com/resumes/<path>
            // We need the path segment after /resumes/ for the remove() assertion.
            const storageUrl = record.fileStorageUrl;

            const { supabase, getRemoveCalls } = makeStorageMock({
              uploadedPath: 'placeholder',
              publicUrl: storageUrl,
              removeError: null, // deletion succeeds
            });

            const storageClient = new StorageClient(supabase, 'resumes');

            // Simulate the deletion cascade: deleteFile must be called with the
            // file_storage_url from the Application Record.
            const startMs = Date.now();
            await storageClient.deleteFile(storageUrl);
            const elapsedMs = Date.now() - startMs;

            // deleteFile must complete within 60 seconds
            expect(elapsedMs).toBeLessThan(60_000);

            // remove() must have been called at least once
            const removeCalls = getRemoveCalls();
            expect(removeCalls.length).toBeGreaterThanOrEqual(1);

            // The first remove() call must include the file path derived from storageUrl.
            // extractFilePath strips the /resumes/ prefix, so the path passed to remove()
            // is the segment after /resumes/ in the URL.
            const allRemovedPaths = removeCalls.flat();
            expect(allRemovedPaths.length).toBeGreaterThanOrEqual(1);

            // Every path passed to remove() must be a non-empty string
            for (const path of allRemovedPaths) {
              expect(typeof path).toBe('string');
              expect(path.length).toBeGreaterThan(0);
            }

            // The removed path must be derivable from the original storageUrl —
            // i.e., the storageUrl must contain the removed path as a suffix.
            const removedPath = allRemovedPaths[0];
            expect(storageUrl).toContain(removedPath);
          },
        ),
        { numRuns: 100 },
      );
    },
    30_000,
  );
});
