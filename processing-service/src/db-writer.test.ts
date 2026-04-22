import { describe, it, expect, vi, beforeEach } from 'vitest';
import { DBWriter, type SupabaseDBClient, type PipelineEvent } from './db-writer.js';
import type { ApplicationRecord } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Mock helpers
// ---------------------------------------------------------------------------

function makeSuccessSupabase(): SupabaseDBClient & { insertCalls: number; updateCalls: number } {
  let insertCalls = 0;
  let updateCalls = 0;
  const client = {
    get insertCalls() { return insertCalls; },
    get updateCalls() { return updateCalls; },
    from: (_table: string) => ({
      insert: vi.fn().mockImplementation(() => {
        insertCalls++;
        return Promise.resolve({ error: null });
      }),
      update: vi.fn().mockReturnValue({
        eq: vi.fn().mockImplementation(() => {
          updateCalls++;
          return Promise.resolve({ error: null });
        }),
      }),
    }),
  };
  return client;
}

function makeFailingSupabase(errorMessage: string): SupabaseDBClient & { callCount: number } {
  let callCount = 0;
  return {
    get callCount() { return callCount; },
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
}

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const sampleRecord: ApplicationRecord = {
  id: 'app-123',
  jobDescriptionId: 'jd-456',
  senderEmail: 'candidate@example.com',
  fileName: 'resume.pdf',
  fileStorageUrl: 'https://storage.example.com/resume.pdf',
  fileSizeBytes: 102400,
  receivedAt: '2024-01-15T10:00:00Z',
  status: 'New',
  parsedResume: null,
  matchScore: null,
  skillGaps: null,
  recruiterSummary: null,
  processingStage: 'ingested',
  processingError: null,
  processedAt: null,
  createdAt: '2024-01-15T10:00:00Z',
  updatedAt: '2024-01-15T10:00:00Z',
};

const sampleEvent: PipelineEvent = {
  application_id: 'app-123',
  stage: 'extracting',
  outcome: 'success',
  occurred_at: '2024-01-15T10:00:01Z',
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DBWriter', () => {
  describe('insertApplication()', () => {
    it('inserts an application record successfully', async () => {
      const supabase = makeSuccessSupabase();
      const writer = new DBWriter(supabase);

      await expect(writer.insertApplication(sampleRecord)).resolves.toBeUndefined();
    });

    it('throws after 4 total attempts when DB always fails', async () => {
      // Use a custom mock that counts calls and always fails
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

      // Mock setTimeout to resolve immediately so backoff delays don't slow tests
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn: TimerHandler) => {
        if (typeof fn === 'function') fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      });

      const writer = new DBWriter(supabase);

      try {
        await expect(writer.insertApplication(sampleRecord)).rejects.toThrow(
          'Failed to insert Application Record after 4 attempts',
        );
        expect(callCount).toBe(4); // 1 initial + 3 retries
      } finally {
        vi.restoreAllMocks();
      }
    }, 10000);

    it('succeeds on retry after initial failure', async () => {
      let callCount = 0;
      const supabase: SupabaseDBClient = {
        from: (_table: string) => ({
          insert: vi.fn().mockImplementation(() => {
            callCount++;
            if (callCount < 2) {
              return Promise.resolve({ error: { message: 'Transient error' } });
            }
            return Promise.resolve({ error: null });
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        }),
      };

      // Mock setTimeout to resolve immediately so backoff delays don't slow tests
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((fn: TimerHandler) => {
        if (typeof fn === 'function') fn();
        return 0 as unknown as ReturnType<typeof setTimeout>;
      });

      const writer = new DBWriter(supabase);
      try {
        await expect(writer.insertApplication(sampleRecord)).resolves.toBeUndefined();
        expect(callCount).toBe(2);
      } finally {
        vi.restoreAllMocks();
      }
    }, 10000);
  });

  describe('updateApplicationStage()', () => {
    it('updates the processing stage successfully', async () => {
      const supabase = makeSuccessSupabase();
      const writer = new DBWriter(supabase);

      await expect(
        writer.updateApplicationStage('app-123', 'parsing'),
      ).resolves.toBeUndefined();
    });

    it('throws when DB update fails', async () => {
      const supabase = makeFailingSupabase('Update failed');
      const writer = new DBWriter(supabase);

      await expect(
        writer.updateApplicationStage('app-123', 'parsing'),
      ).rejects.toThrow('Update failed');
    });

    it('includes processed_at when stage is complete', async () => {
      let capturedValues: Record<string, unknown> = {};
      const supabase: SupabaseDBClient = {
        from: (_table: string) => ({
          insert: vi.fn().mockResolvedValue({ error: null }),
          update: vi.fn().mockImplementation((values: Record<string, unknown>) => {
            capturedValues = values;
            return {
              eq: vi.fn().mockResolvedValue({ error: null }),
            };
          }),
        }),
      };

      const writer = new DBWriter(supabase);
      await writer.updateApplicationStage('app-123', 'complete');

      expect(capturedValues['processing_stage']).toBe('complete');
      expect(capturedValues['processed_at']).toBeDefined();
    });
  });

  describe('insertPipelineEvent()', () => {
    it('inserts a pipeline event successfully', async () => {
      const supabase = makeSuccessSupabase();
      const writer = new DBWriter(supabase);

      await expect(writer.insertPipelineEvent(sampleEvent)).resolves.toBeUndefined();
    });

    it('throws when DB insert fails', async () => {
      const supabase = makeFailingSupabase('Event insert failed');
      const writer = new DBWriter(supabase);

      await expect(writer.insertPipelineEvent(sampleEvent)).rejects.toThrow('Event insert failed');
    });

    it('includes optional message and metadata when provided', async () => {
      let capturedRow: Record<string, unknown> = {};
      const supabase: SupabaseDBClient = {
        from: (_table: string) => ({
          insert: vi.fn().mockImplementation((row: Record<string, unknown>) => {
            capturedRow = row;
            return Promise.resolve({ error: null });
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockResolvedValue({ error: null }),
          }),
        }),
      };

      const writer = new DBWriter(supabase);
      const eventWithExtras: PipelineEvent = {
        ...sampleEvent,
        message: 'Processing started',
        metadata: { fileSize: 1024 },
      };

      await writer.insertPipelineEvent(eventWithExtras);

      expect(capturedRow['message']).toBe('Processing started');
      expect(capturedRow['metadata']).toEqual({ fileSize: 1024 });
    });
  });
});
