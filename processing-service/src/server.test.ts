import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createApp } from './server.js';
import type { Application } from 'express';

// ---------------------------------------------------------------------------
// We test the Express app in isolation by mocking external dependencies.
// The server.ts module imports createClient from @supabase/supabase-js and
// createLLMClient from ./llm/index.js — we mock those at the module level.
// ---------------------------------------------------------------------------

vi.mock('@supabase/supabase-js', () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockResolvedValue({ error: null }),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({
        data: { job_description_id: 'jd-test-123', is_active: true },
        error: null,
      }),
    })),
    rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
  })),
}));

vi.mock('./llm/index.js', () => ({
  createLLMClient: vi.fn(() => ({
    complete: vi.fn().mockResolvedValue({}),
    embed: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
  })),
}));

vi.mock('./text-extractor.js', () => ({
  TextExtractor: vi.fn().mockImplementation(() => ({
    extract: vi.fn().mockResolvedValue({ rawText: 'Sample resume text', extractionMethod: 'pdf-parse' }),
  })),
}));

vi.mock('./resume-parser.js', () => ({
  ResumeParser: vi.fn().mockImplementation(() => ({
    parse: vi.fn().mockResolvedValue({
      candidateName: 'Jane Doe',
      contactEmail: 'jane@example.com',
      contactPhone: null,
      workExperience: [],
      education: [],
      skills: ['TypeScript'],
    }),
    print: vi.fn().mockReturnValue('Jane Doe TypeScript'),
  })),
}));

vi.mock('./embedding-generator.js', () => ({
  generateEmbedding: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
}));

vi.mock('./semantic-matcher.js', () => ({
  SemanticMatcher: vi.fn().mockImplementation(() => ({
    findTopKChunks: vi.fn().mockResolvedValue([]),
  })),
}));

vi.mock('./evaluator.js', () => ({
  Evaluator: vi.fn().mockImplementation(() => ({
    evaluate: vi.fn().mockResolvedValue({
      matchScore: 85,
      skillGaps: [],
      recruiterSummary: {
        overallFitAssessment: 'Strong candidate',
        topStrengths: ['TypeScript', 'Communication', 'Problem solving'],
        skillGapsSummary: [],
        recommendedAction: 'advance',
      },
      evaluatedAt: '2024-01-15T10:00:00.000Z',
    }),
  })),
}));

// ---------------------------------------------------------------------------
// Helper: make a supertest-like request without supertest dependency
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
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          server.close();
          try {
            resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) });
          } catch {
            resolve({ status: res.statusCode ?? 0, body: data });
          }
        });
      });

      req.on('error', (err) => {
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
// Tests
// ---------------------------------------------------------------------------

describe('Processing Service HTTP endpoints', () => {
  const originalEnv = process.env;

  beforeEach(async () => {
    // Reset all mock implementations so each test starts with the default mock
    vi.resetAllMocks();

    // Re-establish the default createClient mock (chainable, returns inbox config)
    const { createClient } = await import('@supabase/supabase-js');
    vi.mocked(createClient).mockReturnValue({
      from: vi.fn(() => ({
        select: vi.fn().mockReturnThis(),
        insert: vi.fn().mockResolvedValue({ error: null }),
        update: vi.fn().mockReturnValue({
          eq: vi.fn().mockResolvedValue({ error: null }),
        }),
        eq: vi.fn().mockReturnThis(),
        in: vi.fn().mockReturnThis(),
        single: vi.fn().mockResolvedValue({
          data: { job_description_id: 'jd-test-123', is_active: true },
          error: null,
        }),
      })),
      rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
    } as unknown as ReturnType<typeof createClient>);

    // Re-establish pipeline dependency mocks
    const { TextExtractor } = await import('./text-extractor.js');
    vi.mocked(TextExtractor).mockImplementation(() => ({
      extract: vi.fn().mockResolvedValue({ rawText: 'Sample resume text', extractionMethod: 'pdf-parse' }),
    }));

    const { ResumeParser } = await import('./resume-parser.js');
    vi.mocked(ResumeParser).mockImplementation(() => ({
      parse: vi.fn().mockResolvedValue({
        candidateName: 'Jane Doe',
        contactEmail: 'jane@example.com',
        contactPhone: null,
        workExperience: [],
        education: [],
        skills: ['TypeScript'],
      }),
      print: vi.fn().mockReturnValue('Jane Doe TypeScript'),
    }));

    const { generateEmbedding } = await import('./embedding-generator.js');
    vi.mocked(generateEmbedding).mockResolvedValue([0.1, 0.2, 0.3]);

    const { SemanticMatcher } = await import('./semantic-matcher.js');
    vi.mocked(SemanticMatcher).mockImplementation(() => ({
      findTopKChunks: vi.fn().mockResolvedValue([]),
    }));

    const { Evaluator } = await import('./evaluator.js');
    vi.mocked(Evaluator).mockImplementation(() => ({
      evaluate: vi.fn().mockResolvedValue({
        matchScore: 85,
        skillGaps: [],
        recruiterSummary: {
          overallFitAssessment: 'Strong candidate',
          topStrengths: ['TypeScript', 'Communication', 'Problem solving'],
          skillGapsSummary: [],
          recommendedAction: 'advance',
        },
        evaluatedAt: '2024-01-15T10:00:00.000Z',
      }),
    }));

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
  });

  describe('POST /process', () => {
    const validBody = {
      fileUrl: 'https://storage.example.com/resume.pdf',
      fileName: 'resume.pdf',
      fileSize: 102400,
      mimeType: 'application/pdf',
      inboxId: '550e8400-e29b-41d4-a716-446655440000',
      senderEmail: 'candidate@example.com',
      receivedAt: '2024-01-15T10:00:00.000Z',
    };

    it('returns 400 for missing required fields', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', {});
      expect(result.status).toBe(400);
    });

    it('returns 400 for invalid mimeType', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', {
        ...validBody,
        mimeType: 'text/plain',
      });
      expect(result.status).toBe(400);
    });

    it('returns 400 for invalid email', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', {
        ...validBody,
        senderEmail: 'not-an-email',
      });
      expect(result.status).toBe(400);
    });

    it('returns 400 for invalid fileUrl', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', {
        ...validBody,
        fileUrl: 'not-a-url',
      });
      expect(result.status).toBe(400);
    });

    it('returns 400 for invalid inboxId (not a UUID)', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', {
        ...validBody,
        inboxId: 'not-a-uuid',
      });
      expect(result.status).toBe(400);
    });

    it('returns 202 with applicationId and status "processing" for valid request', async () => {
      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', validBody);
      expect(result.status).toBe(202);
      const body = result.body as Record<string, unknown>;
      expect(body).toHaveProperty('applicationId');
      expect(typeof body['applicationId']).toBe('string');
      expect(body['applicationId']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(body['status']).toBe('processing');
    });
  });

  describe('GET /metrics', () => {
    it('returns 200 with metrics fields when DB is available', async () => {
      // The computeMetrics function uses these chains:
      // 1. supabase.from('applications').select(...).in(...) → { data: [], error: null }
      // 2. supabase.from('pipeline_events').select(...).in(...).eq(...) → { data: [], error: null }
      // 3. supabase.from('applications').select(...).eq(...) → { data: [], error: null }
      //
      // We need a chainable mock where every method returns an object that:
      // - has all the same chainable methods
      // - is also a Promise (thenable) that resolves to { data: [], error: null }

      const { createClient } = await import('@supabase/supabase-js');

      const successResult = { data: [], error: null };

      // Create a proxy that returns itself for any method call, but is also thenable
      function makeChain(): Record<string, unknown> {
        const chain: Record<string, unknown> = {
          then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) =>
            Promise.resolve(successResult).then(resolve, reject),
          catch: (reject: (e: unknown) => unknown) =>
            Promise.resolve(successResult).catch(reject),
        };
        // All query builder methods return the same chain
        for (const method of ['select', 'insert', 'update', 'eq', 'in', 'single', 'order', 'limit', 'filter']) {
          chain[method] = vi.fn().mockReturnValue(chain);
        }
        return chain;
      }

      vi.mocked(createClient).mockReturnValue({
        from: vi.fn(() => makeChain()),
        rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as unknown as ReturnType<typeof createClient>);

      const app = createApp();
      const result = await makeRequest(app, 'GET', '/metrics');

      expect(result.status).toBe(200);
      const body = result.body as Record<string, unknown>;
      expect(body).toHaveProperty('totalProcessed');
      expect(body).toHaveProperty('successRate');
      expect(body).toHaveProperty('avgMatchScoreLatencyMs');
      expect(body).toHaveProperty('schemaComplianceRate');
    });

    it('returns cached result within 60 seconds without re-querying the DB', async () => {
      // Reset modules to get a fresh metricsCache (module-level variable)
      vi.resetModules();

      // Re-apply mocks after module reset
      vi.mock('@supabase/supabase-js', () => ({
        createClient: vi.fn(),
      }));

      const { createClient } = await import('@supabase/supabase-js');
      const { createApp: freshCreateApp } = await import('./server.js');

      const successResult = { data: [], error: null };
      let queryCount = 0;

      function makeChain(): Record<string, unknown> {
        const chain: Record<string, unknown> = {
          then: (resolve: (v: unknown) => unknown, reject?: (e: unknown) => unknown) => {
            queryCount++;
            return Promise.resolve(successResult).then(resolve, reject);
          },
          catch: (reject: (e: unknown) => unknown) =>
            Promise.resolve(successResult).catch(reject),
        };
        for (const method of ['select', 'insert', 'update', 'eq', 'in', 'single', 'order', 'limit', 'filter']) {
          chain[method] = vi.fn().mockReturnValue(chain);
        }
        return chain;
      }

      vi.mocked(createClient).mockReturnValue({
        from: vi.fn(() => makeChain()),
        rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as unknown as ReturnType<typeof createClient>);

      // Use the same app instance so the module-level cache is shared
      const app = freshCreateApp();

      // First request — populates the cache
      const first = await makeRequest(app, 'GET', '/metrics');
      expect(first.status).toBe(200);
      const queriesAfterFirst = queryCount;
      expect(queriesAfterFirst).toBeGreaterThan(0);

      // Second request immediately after — should hit the cache, no new DB queries
      const second = await makeRequest(app, 'GET', '/metrics');
      expect(second.status).toBe(200);
      expect(queryCount).toBe(queriesAfterFirst); // no additional queries

      // Both responses should have identical shape
      const firstBody = first.body as Record<string, unknown>;
      const secondBody = second.body as Record<string, unknown>;
      expect(secondBody['totalProcessed']).toBe(firstBody['totalProcessed']);
      expect(secondBody['successRate']).toBe(firstBody['successRate']);
      expect(secondBody['avgMatchScoreLatencyMs']).toBe(firstBody['avgMatchScoreLatencyMs']);
      expect(secondBody['schemaComplianceRate']).toBe(firstBody['schemaComplianceRate']);
    });
  });

  describe('Pipeline error propagation', () => {
    const validBody = {
      fileUrl: 'https://storage.example.com/resume.pdf',
      fileName: 'resume.pdf',
      fileSize: 102400,
      mimeType: 'application/pdf',
      inboxId: '550e8400-e29b-41d4-a716-446655440000',
      senderEmail: 'candidate@example.com',
      receivedAt: '2024-01-15T10:00:00.000Z',
    };

    it('sets processing_stage to "failed" when text extraction throws', async () => {
      const { createClient } = await import('@supabase/supabase-js');
      const { TextExtractor } = await import('./text-extractor.js');

      // Track update calls to verify 'failed' stage is written
      const updateEqMock = vi.fn().mockResolvedValue({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });
      const insertMock = vi.fn().mockResolvedValue({ error: null });

      vi.mocked(createClient).mockReturnValue({
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          insert: insertMock,
          update: updateMock,
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { job_description_id: 'jd-test-123', is_active: true },
            error: null,
          }),
        })),
        rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as unknown as ReturnType<typeof createClient>);

      // Make text extraction fail
      vi.mocked(TextExtractor).mockImplementation(() => ({
        extract: vi.fn().mockRejectedValue(new Error('PDF parse error')),
      }));

      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', validBody);

      // Server should still return 202 immediately
      expect(result.status).toBe(202);

      // Wait for the async pipeline to complete (it runs fire-and-forget)
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Verify that updateApplicationStage was called with 'failed'
      const failedCalls = updateMock.mock.calls.filter((call) => {
        const values = call[0] as Record<string, unknown>;
        return values['processing_stage'] === 'failed';
      });
      expect(failedCalls.length).toBeGreaterThan(0);
    });

    it('sets processing_stage to "failed" when resume parsing returns a ParseError', async () => {
      const { createClient } = await import('@supabase/supabase-js');
      const { ResumeParser } = await import('./resume-parser.js');

      const updateEqMock = vi.fn().mockResolvedValue({ error: null });
      const updateMock = vi.fn().mockReturnValue({ eq: updateEqMock });
      const insertMock = vi.fn().mockResolvedValue({ error: null });

      vi.mocked(createClient).mockReturnValue({
        from: vi.fn(() => ({
          select: vi.fn().mockReturnThis(),
          insert: insertMock,
          update: updateMock,
          eq: vi.fn().mockReturnThis(),
          in: vi.fn().mockReturnThis(),
          single: vi.fn().mockResolvedValue({
            data: { job_description_id: 'jd-test-123', is_active: true },
            error: null,
          }),
        })),
        rpc: vi.fn().mockResolvedValue({ data: [], error: null }),
      } as unknown as ReturnType<typeof createClient>);

      // Make resume parser return a ParseError (schema violation)
      vi.mocked(ResumeParser).mockImplementation(() => ({
        parse: vi.fn().mockResolvedValue({
          errorType: 'SCHEMA_VIOLATION',
          fileName: 'resume.pdf',
          description: 'Missing required fields',
        }),
        print: vi.fn().mockReturnValue(''),
      }));

      const app = createApp();
      const result = await makeRequest(app, 'POST', '/process', validBody);

      expect(result.status).toBe(202);

      // Wait for the async pipeline to complete
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Verify that updateApplicationStage was called with 'failed'
      const failedCalls = updateMock.mock.calls.filter((call) => {
        const values = call[0] as Record<string, unknown>;
        return values['processing_stage'] === 'failed';
      });
      expect(failedCalls.length).toBeGreaterThan(0);
    });
  });
});
