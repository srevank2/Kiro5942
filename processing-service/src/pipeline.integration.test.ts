/**
 * Integration tests for the full processing pipeline.
 *
 * These tests wire together all internal components (TextExtractor, ResumeParser,
 * Evaluator, DBWriter, PipelineRunner) and mock only external I/O:
 *   - @supabase/supabase-js  (DB / RPC)
 *   - ./llm/index.js         (LLM API)
 *   - global fetch            (file download)
 *
 * Validates: Requirements 3.3, 3.4, 6.1
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Application } from 'express';
import { TextExtractor } from './text-extractor.js';
import { DBWriter } from './db-writer.js';
import { createApp } from './server.js';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------
// Module-level mocks (hoisted by Vitest)
// ---------------------------------------------------------------------------

// Track insert/update calls across tests
const insertMock = vi.fn().mockResolvedValue({ error: null });
const updateEqMock = vi.fn().mockResolvedValue({ error: null });
const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn((table: string) => {
      if (table === 'inbox_configs') {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { job_description_id: 'jd-test', is_active: true },
            error: null,
          }),
        };
      }
      // applications, pipeline_events
      return {
        insert: insertMock,
        update: updateMock,
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      };
    }),
    rpc: vi.fn().mockResolvedValue({
      data: [
        {
          id: 'c1',
          job_description_id: 'jd-test',
          chunk_index: 0,
          chunk_text: 'TypeScript required',
          similarity: 0.9,
        },
      ],
      error: null,
    }),
  })),
}));

const completeMock = vi.fn();
const embedMock = vi.fn().mockResolvedValue([0.1, 0.2, 0.3]);

vi.mock('./llm/index.js', () => ({
  createLLMClient: vi.fn(() => ({
    complete: completeMock,
    embed: embedMock,
  })),
}));

// ---------------------------------------------------------------------------
// Valid LLM response shapes
// ---------------------------------------------------------------------------

const VALID_PARSED_RESUME = {
  candidateName: 'John Doe',
  contactEmail: 'john@example.com',
  contactPhone: null,
  workExperience: [
    {
      employer: 'Acme Corp',
      title: 'Software Engineer',
      startDate: '2020-01',
      endDate: null,
      description: 'Built TypeScript services',
    },
  ],
  education: [
    {
      institution: 'MIT',
      degree: 'BS',
      fieldOfStudy: 'Computer Science',
      graduationYear: 2019,
    },
  ],
  skills: ['TypeScript', 'Node.js'],
};

const VALID_EVALUATION_RESULT = {
  matchScore: 85,
  skillGaps: [{ skill: 'Docker', classification: 'missing' }],
  recruiterSummary: {
    overallFitAssessment: 'Strong candidate',
    topStrengths: ['TypeScript', 'Node.js', 'Problem solving'],
    skillGapsSummary: ['Missing Docker experience'],
    recommendedAction: 'advance',
  },
  evaluatedAt: new Date().toISOString(),
};

// ---------------------------------------------------------------------------
// Helper: make an HTTP request to the Express app without supertest
// ---------------------------------------------------------------------------

async function makeRequest(
  app: Application,
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const http = await import('http');
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.listen(0, () => {
      const address = server.address() as { port: number };
      const port = address.port;
      const options = {
        hostname: 'localhost',
        port,
        path,
        method: method.toUpperCase(),
        headers: {
          'Content-Type': 'application/json',
        },
      };

      const req = http.request(options, (res) => {
        let data = '';
        res.on('data', (chunk: Buffer) => {
          data += chunk;
        });
        res.on('end', () => {
          server.close();
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: data });
          }
        });
      });

      req.on('error', (err: Error) => {
        server.close();
        reject(err);
      });

      if (body !== undefined) {
        req.write(JSON.stringify(body));
      }
      req.end();
    });
  });
}

// ---------------------------------------------------------------------------
// Helper: poll until a condition is true or timeout
// ---------------------------------------------------------------------------

async function waitFor(condition: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!condition()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timeout waiting for condition');
    }
    await new Promise((r) => setTimeout(r, 50));
  }
}

// ---------------------------------------------------------------------------
// Shared request body
// ---------------------------------------------------------------------------

const BASE_REQUEST = {
  fileUrl: 'https://storage.example.com/resume.pdf',
  fileName: 'resume.pdf',
  fileSize: 102400,
  mimeType: 'application/pdf' as const,
  inboxId: '550e8400-e29b-41d4-a716-446655440000',
  senderEmail: 'candidate@example.com',
  receivedAt: '2024-01-15T10:00:00.000Z',
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Pipeline Integration Tests', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.clearAllMocks();

    // Reset mocks to default success behaviour
    insertMock.mockResolvedValue({ error: null });
    updateEqMock.mockResolvedValue({ error: null });
    updateMock.mockReturnValue({ eq: updateEqMock });

    // Default LLM mocks: first call → ParsedResume, second call → EvaluationResult
    completeMock
      .mockResolvedValueOnce(VALID_PARSED_RESUME)
      .mockResolvedValueOnce(VALID_EVALUATION_RESULT);
    embedMock.mockResolvedValue([0.1, 0.2, 0.3]);

    process.env = {
      ...originalEnv,
      SUPABASE_URL: 'https://test.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'test-service-role-key',
      LLM_PROVIDER: 'openai',
      OPENAI_API_KEY: 'test-key',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
    vi.restoreAllMocks();
  });

  // ── Test 1: PDF upload → full pipeline success ─────────────────────────────

  it('Test 1: PDF upload → parse → evaluate → DB record created with all fields populated', async () => {
    // Spy on TextExtractor to return deterministic extracted text
    vi.spyOn(TextExtractor.prototype, 'extract').mockResolvedValue({
      rawText: 'John Doe\njohn@example.com\nSkills: TypeScript, Node.js',
      extractionMethod: 'pdf-parse',
    });

    // Mock global fetch to return a minimal PDF buffer
    const MINIMAL_PDF = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n' +
        '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n' +
        '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792]\n' +
        '/Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n' +
        '4 0 obj\n<< /Length 44 >>\nstream\nBT /F1 12 Tf 100 700 Td (John Doe Resume) Tj ET\nendstream\nendobj\n' +
        '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n' +
        'xref\n0 6\n0000000000 65535 f\n0000000009 00000 n\n0000000058 00000 n\n' +
        '0000000115 00000 n\n0000000266 00000 n\n0000000360 00000 n\n' +
        'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n441\n%%EOF',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => MINIMAL_PDF.buffer,
      }),
    );

    // Spy on DBWriter.insertApplication to capture calls
    const insertApplicationSpy = vi.spyOn(DBWriter.prototype, 'insertApplication');

    const app = createApp();

    const result = await makeRequest(app, 'POST', '/process', BASE_REQUEST);

    // Should return 202 immediately
    expect(result.status).toBe(202);
    const body = result.body as Record<string, unknown>;
    expect(body).toMatchObject({
      applicationId: expect.any(String),
      status: 'processing',
    });

    // Wait for the async pipeline to complete (insertApplication called twice:
    // once for the initial stub, once for the final complete record)
    await waitFor(() => insertApplicationSpy.mock.calls.length >= 2);

    // The second call should be the final complete record
    const finalCallArgs = insertApplicationSpy.mock.calls[1]?.[0];
    expect(finalCallArgs).toBeDefined();
    expect(finalCallArgs).toMatchObject({
      processingStage: 'complete',
      matchScore: expect.any(Number),
      skillGaps: expect.any(Array),
      recruiterSummary: expect.objectContaining({
        overallFitAssessment: expect.any(String),
        recommendedAction: expect.any(String),
      }),
      parsedResume: expect.objectContaining({
        candidateName: expect.any(String),
        contactEmail: expect.any(String),
      }),
    });
    expect(finalCallArgs?.matchScore).not.toBeNull();
    expect(finalCallArgs?.skillGaps).not.toBeNull();
    expect(finalCallArgs?.recruiterSummary).not.toBeNull();
    expect(finalCallArgs?.parsedResume).not.toBeNull();
  }, 10000);

  // ── Test 2: DOCX upload → full pipeline success ────────────────────────────

  it('Test 2: DOCX upload → parse → evaluate → DB record created', async () => {
    // Spy on TextExtractor to return deterministic extracted text for DOCX
    vi.spyOn(TextExtractor.prototype, 'extract').mockResolvedValue({
      rawText: 'John Doe\njohn@example.com\nSkills: TypeScript, Node.js',
      extractionMethod: 'mammoth',
    });

    // Mock global fetch to return a minimal DOCX-like buffer
    const MINIMAL_DOCX = Buffer.from('PK\x03\x04minimal-docx-content');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => MINIMAL_DOCX.buffer,
      }),
    );

    // Spy on DBWriter.insertApplication to capture calls
    const insertApplicationSpy = vi.spyOn(DBWriter.prototype, 'insertApplication');

    const app = createApp();

    const docxRequest = {
      ...BASE_REQUEST,
      fileUrl: 'https://storage.example.com/resume.docx',
      fileName: 'resume.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const,
    };

    const result = await makeRequest(app, 'POST', '/process', docxRequest);

    // Should return 202 immediately
    expect(result.status).toBe(202);
    const body = result.body as Record<string, unknown>;
    expect(body).toMatchObject({
      applicationId: expect.any(String),
      status: 'processing',
    });

    // Wait for the async pipeline to complete
    await waitFor(() => insertApplicationSpy.mock.calls.length >= 2);

    // The second call should be the final complete record
    const finalCallArgs = insertApplicationSpy.mock.calls[1]?.[0];
    expect(finalCallArgs).toBeDefined();
    expect(finalCallArgs).toMatchObject({
      processingStage: 'complete',
      matchScore: expect.any(Number),
      skillGaps: expect.any(Array),
      recruiterSummary: expect.objectContaining({
        overallFitAssessment: expect.any(String),
      }),
      parsedResume: expect.objectContaining({
        candidateName: expect.any(String),
      }),
    });
    expect(finalCallArgs?.matchScore).not.toBeNull();
    expect(finalCallArgs?.parsedResume).not.toBeNull();
  }, 10000);

  // ── Test 3: Malformed file → ParseError → no DB record inserted ────────────

  it('Test 3: Malformed file → ParseError → no DB record inserted', async () => {
    // Mock TextExtractor to throw an extraction error (simulating malformed file)
    vi.spyOn(TextExtractor.prototype, 'extract').mockRejectedValue(
      new Error('PDF extraction failed: invalid PDF'),
    );

    // Mock global fetch to return random bytes (not a valid PDF)
    const RANDOM_BYTES = Buffer.from(Array.from({ length: 100 }, () => Math.floor(Math.random() * 256)));

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: async () => RANDOM_BYTES.buffer,
      }),
    );

    // Spy on DBWriter methods
    const insertApplicationSpy = vi.spyOn(DBWriter.prototype, 'insertApplication');
    const updateApplicationStageSpy = vi.spyOn(DBWriter.prototype, 'updateApplicationStage');

    const app = createApp();

    const result = await makeRequest(app, 'POST', '/process', BASE_REQUEST);

    // Should return 202 immediately
    expect(result.status).toBe(202);

    // Wait for the pipeline to fail (updateApplicationStage called with 'failed')
    await waitFor(
      () =>
        updateApplicationStageSpy.mock.calls.some((call) => call[1] === 'failed'),
      5000,
    );

    // insertApplication should have been called ONLY ONCE (for the initial stub)
    // The final complete record should NOT be inserted
    expect(insertApplicationSpy.mock.calls.length).toBe(1);

    // The initial stub should have processingStage: 'ingested'
    const initialCallArgs = insertApplicationSpy.mock.calls[0]?.[0];
    expect(initialCallArgs?.processingStage).toBe('ingested');

    // updateApplicationStage should have been called with 'failed'
    const failedCall = updateApplicationStageSpy.mock.calls.find((call) => call[1] === 'failed');
    expect(failedCall).toBeDefined();
    expect(failedCall?.[1]).toBe('failed');
  }, 10000);

  // ── Test 4: Missing JD config → pipeline halted, file preserved ────────────

  it('Test 4: Missing JD config → pipeline halted, file preserved in storage', async () => {
    // Override the Supabase mock to return an error for inbox_configs lookup
    vi.mocked(createClient).mockReturnValue({
      from: vi.fn((table: string) => {
        if (table === 'inbox_configs') {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: null,
              error: { message: 'Not found' },
            }),
          };
        }
        return {
          insert: insertMock,
          update: updateMock,
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({ data: null, error: null }),
        };
      }),
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    } as unknown as ReturnType<typeof createClient>);

    // Mock global fetch — should NOT be called
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    // Spy on DBWriter.insertApplication — should NOT be called
    const insertApplicationSpy = vi.spyOn(DBWriter.prototype, 'insertApplication');

    const app = createApp();

    const result = await makeRequest(app, 'POST', '/process', BASE_REQUEST);

    // Should return 422 with error message
    expect(result.status).toBe(422);
    const body = result.body as Record<string, unknown>;
    expect(body).toMatchObject({
      error: 'Inbox configuration not found',
    });

    // DBWriter.insertApplication should NOT have been called at all
    expect(insertApplicationSpy).not.toHaveBeenCalled();

    // fetch should NOT have been called (file preserved in storage)
    expect(fetchMock).not.toHaveBeenCalled();
  }, 10000);
});
