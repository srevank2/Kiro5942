/**
 * Processing Service HTTP Server
 *
 * Exposes:
 *   POST /process  — Accepts a resume processing request, returns 202 immediately,
 *                    and runs the full pipeline asynchronously.
 *   GET  /metrics  — Returns operational metrics computed from the DB (cached 60s).
 */

import express, { type Request, type Response } from 'express';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { createLLMClient } from './llm/index.js';
import { TextExtractor } from './text-extractor.js';
import { ResumeParser } from './resume-parser.js';
import { generateEmbedding } from './embedding-generator.js';
import { SemanticMatcher, type SupabaseRPCClient } from './semantic-matcher.js';
import { Evaluator } from './evaluator.js';
import { DBWriter, type SupabaseDBClient } from './db-writer.js';
import { PipelineRunner } from './pipeline-runner.js';
import type { ApplicationRecord, ParseError, EvaluationError, InboxConfig } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Zod schema for POST /process request body
// ---------------------------------------------------------------------------

const ProcessRequestSchema = z.object({
  fileUrl: z.string().url(),
  fileName: z.string().min(1),
  fileSize: z.number().int().positive(),
  mimeType: z.enum([
    'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ]),
  inboxId: z.string().uuid(),
  senderEmail: z.string().email(),
  receivedAt: z.string().datetime(),
});

type ProcessRequest = z.infer<typeof ProcessRequestSchema>;

// ---------------------------------------------------------------------------
// Metrics cache
// ---------------------------------------------------------------------------

interface MetricsResult {
  totalProcessed: number;
  successRate: number;
  avgMatchScoreLatencyMs: number;
  schemaComplianceRate: number;
}

let metricsCache: { data: MetricsResult; cachedAt: number } | null = null;
const METRICS_CACHE_TTL_MS = 60_000;

// ---------------------------------------------------------------------------
// Supabase client factory
// ---------------------------------------------------------------------------

/**
 * Creates a Supabase client and casts it to the narrow interfaces expected by
 * DBWriter and SemanticMatcher. The Supabase JS client satisfies these
 * interfaces at runtime; the cast is needed because the generated types are
 * more specific than the minimal interfaces defined in those modules.
 */
function createSupabaseClient(): SupabaseDBClient & SupabaseRPCClient {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required');
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return createClient(url, key) as unknown as SupabaseDBClient & SupabaseRPCClient;
}

/**
 * Creates a raw Supabase client for use in queries that need the full API
 * (e.g., .select(), .in(), .eq() chains used in metrics computation).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function createRawSupabaseClient(): ReturnType<typeof createClient> {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required');
  }

  return createClient(url, key);
}

// ---------------------------------------------------------------------------
// Pipeline execution (async, does not block the HTTP response)
// ---------------------------------------------------------------------------

async function runPipeline(
  applicationId: string,
  request: ProcessRequest,
  jobDescriptionId: string,
): Promise<void> {
  const supabase = createSupabaseClient();
  const llmClient = createLLMClient();
  const dbWriter = new DBWriter(supabase);
  const runner = new PipelineRunner(dbWriter, applicationId);

  runner.start();

  try {
    // ── Step 1: Download file ──────────────────────────────────────────────
    await runner.transitionStage('extracting');

    let fileBuffer: Buffer;
    try {
      const response = await fetch(request.fileUrl);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status} ${response.statusText}`);
      }
      const arrayBuffer = await response.arrayBuffer();
      fileBuffer = Buffer.from(arrayBuffer);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      const parseError: ParseError = {
        fileName: request.fileName,
        errorType: 'EXTRACTION_FAILED',
        description: `Failed to download file from ${request.fileUrl}: ${description}`,
      };
      await runner.transitionStage('failed', parseError);
      return;
    }

    // ── Step 2: Extract text ───────────────────────────────────────────────
    const textExtractor = new TextExtractor();
    let extractedText;
    try {
      extractedText = await textExtractor.extract(fileBuffer, request.mimeType);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      const parseError: ParseError = {
        fileName: request.fileName,
        errorType: 'EXTRACTION_FAILED',
        description: `Text extraction failed: ${description}`,
      };
      await runner.transitionStage('failed', parseError);
      return;
    }

    // ── Step 3: Parse resume ───────────────────────────────────────────────
    await runner.transitionStage('parsing');

    const resumeParser = new ResumeParser(llmClient);
    const parseResult = await resumeParser.parse(extractedText);

    if ('errorType' in parseResult) {
      // ParseError — set fileName and fail
      const parseError: ParseError = { ...parseResult, fileName: request.fileName };
      await runner.transitionStage('failed', parseError);
      return;
    }

    const parsedResume = parseResult;

    // ── Step 4: Generate embedding ─────────────────────────────────────────
    await runner.transitionStage('evaluating');

    let resumeEmbedding: number[];
    try {
      resumeEmbedding = await generateEmbedding(resumeParser.print(parsedResume), llmClient);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      const evalError: EvaluationError = {
        applicationId,
        errorType: 'EMBEDDING_FAILURE',
        description: `Embedding generation failed: ${description}`,
        attemptCount: 3,
      };
      await runner.transitionStage('failed', evalError);
      return;
    }

    // ── Step 5: Semantic matching (pre-flight check) ───────────────────────
    const semanticMatcher = new SemanticMatcher(supabase);
    try {
      // Verify JD chunks are accessible before proceeding to full evaluation
      await semanticMatcher.findTopKChunks(resumeEmbedding, jobDescriptionId, 1);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      const evalError: EvaluationError = {
        applicationId,
        errorType: 'EMBEDDING_FAILURE',
        description: `Semantic matching failed: ${description}`,
        attemptCount: 1,
      };
      await runner.transitionStage('failed', evalError);
      return;
    }

    // ── Step 6: Evaluate ───────────────────────────────────────────────────
    const evaluator = new Evaluator(llmClient, semanticMatcher);
    const evalResult = await evaluator.evaluate(parsedResume, jobDescriptionId);

    if ('errorType' in evalResult) {
      await runner.transitionStage('failed', evalResult as EvaluationError);
      return;
    }

    // ── Step 7: Persist Application Record ────────────────────────────────
    const now = new Date().toISOString();
    const applicationRecord: ApplicationRecord = {
      id: applicationId,
      jobDescriptionId,
      senderEmail: request.senderEmail,
      fileName: request.fileName,
      fileStorageUrl: request.fileUrl,
      fileSizeBytes: request.fileSize,
      receivedAt: request.receivedAt,
      status: 'New',
      parsedResume,
      matchScore: evalResult.matchScore,
      skillGaps: evalResult.skillGaps,
      recruiterSummary: evalResult.recruiterSummary,
      processingStage: 'complete',
      processingError: null,
      processedAt: now,
      createdAt: now,
      updatedAt: now,
    };

    await dbWriter.insertApplication(applicationRecord);
    await runner.transitionStage('complete');
    await runner.checkLatency();
  } catch (err) {
    // Unexpected error — mark as failed
    const description = err instanceof Error ? err.message : String(err);
    console.error(`[Pipeline] Unexpected error for application ${applicationId}:`, err);

    const evalError: EvaluationError = {
      applicationId,
      errorType: 'SCHEMA_COMPLIANCE_FAILURE',
      description: `Unexpected pipeline error: ${description}`,
      attemptCount: 1,
    };

    try {
      await runner.transitionStage('failed', evalError);
    } catch (logErr) {
      console.error(`[Pipeline] Failed to record failure for application ${applicationId}:`, logErr);
    }
  }
}

// ---------------------------------------------------------------------------
// Metrics computation
// ---------------------------------------------------------------------------

async function computeMetrics(): Promise<MetricsResult> {
  const supabase = createRawSupabaseClient();

  // Total processed = all applications that have reached 'complete' or 'failed'
  const { data: totalData, error: totalError } = await supabase
    .from('applications')
    .select('processing_stage, match_score')
    .in('processing_stage', ['complete', 'failed']);

  if (totalError) {
    throw new Error(`Failed to query applications for metrics: ${totalError.message}`);
  }

  const rows = (totalData ?? []) as Array<{ processing_stage: string; match_score: number | null }>;
  const totalProcessed = rows.length;

  const successCount = rows.filter((r) => r.processing_stage === 'complete').length;
  const successRate = totalProcessed > 0 ? successCount / totalProcessed : 0;

  // Average match score latency: compute from pipeline_events
  // We look at the elapsed time between 'ingested' and 'complete' events per application
  const { data: eventsData, error: eventsError } = await supabase
    .from('pipeline_events')
    .select('application_id, stage, outcome, occurred_at')
    .in('stage', ['ingested', 'complete'])
    .eq('outcome', 'success');

  if (eventsError) {
    throw new Error(`Failed to query pipeline_events for metrics: ${eventsError.message}`);
  }

  const events = eventsData ?? [];

  // Group by application_id
  const byApp: Record<string, { ingested?: string; complete?: string }> = {};
  for (const event of events as Array<{ application_id: string; stage: string; occurred_at: string }>) {
    if (!byApp[event.application_id]) {
      byApp[event.application_id] = {};
    }
    if (event.stage === 'ingested') {
      byApp[event.application_id]!.ingested = event.occurred_at;
    } else if (event.stage === 'complete') {
      byApp[event.application_id]!.complete = event.occurred_at;
    }
  }

  const latencies: number[] = [];
  for (const appEvents of Object.values(byApp)) {
    if (appEvents.ingested && appEvents.complete) {
      const start = new Date(appEvents.ingested).getTime();
      const end = new Date(appEvents.complete).getTime();
      if (end > start) {
        latencies.push(end - start);
      }
    }
  }

  const avgMatchScoreLatencyMs =
    latencies.length > 0
      ? latencies.reduce((sum, l) => sum + l, 0) / latencies.length
      : 0;

  // Schema compliance rate: applications that completed without SCHEMA_COMPLIANCE_FAILURE
  const { data: failedData, error: failedError } = await supabase
    .from('applications')
    .select('processing_error')
    .eq('processing_stage', 'failed');

  if (failedError) {
    throw new Error(`Failed to query failed applications for metrics: ${failedError.message}`);
  }

  const failedRows = (failedData ?? []) as Array<{ processing_error: { errorType?: string } | null }>;
  const schemaFailures = failedRows.filter(
    (r) => r.processing_error?.errorType === 'SCHEMA_COMPLIANCE_FAILURE',
  ).length;

  const schemaComplianceRate =
    totalProcessed > 0 ? (totalProcessed - schemaFailures) / totalProcessed : 1;

  return {
    totalProcessed,
    successRate,
    avgMatchScoreLatencyMs,
    schemaComplianceRate,
  };
}

// ---------------------------------------------------------------------------
// Express app
// ---------------------------------------------------------------------------

export function createApp(): express.Application {
  const app = express();
  app.use(express.json());

  // ── POST /process ──────────────────────────────────────────────────────────
  app.post('/process', async (req: Request, res: Response): Promise<void> => {
    // Validate request body
    const parseResult = ProcessRequestSchema.safeParse(req.body);
    if (!parseResult.success) {
      res.status(400).json({
        error: 'Invalid request body',
        details: parseResult.error.flatten(),
      });
      return;
    }

    const request = parseResult.data;

    // Look up inbox config to get jobDescriptionId
    let jobDescriptionId: string;
    try {
      const supabase = createRawSupabaseClient();
      const { data, error } = await supabase
        .from('inbox_configs')
        .select('job_description_id, is_active')
        .eq('id', request.inboxId)
        .single();

      if (error || !data) {
        console.error(`[Server] Inbox config not found for inboxId=${request.inboxId}:`, error?.message);
        res.status(422).json({
          error: 'Inbox configuration not found',
          inboxId: request.inboxId,
        });
        return;
      }

      const inboxConfig = data as Pick<InboxConfig, 'job_description_id' | 'is_active'>;

      if (!inboxConfig.is_active) {
        res.status(422).json({
          error: 'Inbox is not active',
          inboxId: request.inboxId,
        });
        return;
      }

      jobDescriptionId = inboxConfig.job_description_id;
    } catch (err) {
      console.error('[Server] Failed to look up inbox config:', err);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    // Generate applicationId
    const applicationId = crypto.randomUUID();

    // Create initial Application Record stub in DB so stage updates have a target
    try {
      const supabase = createSupabaseClient();
      const dbWriter = new DBWriter(supabase);
      const now = new Date().toISOString();
      const initialRecord: ApplicationRecord = {
        id: applicationId,
        jobDescriptionId,
        senderEmail: request.senderEmail,
        fileName: request.fileName,
        fileStorageUrl: request.fileUrl,
        fileSizeBytes: request.fileSize,
        receivedAt: request.receivedAt,
        status: 'New',
        parsedResume: null,
        matchScore: null,
        skillGaps: null,
        recruiterSummary: null,
        processingStage: 'ingested',
        processingError: null,
        processedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await dbWriter.insertApplication(initialRecord);
    } catch (err) {
      console.error('[Server] Failed to create initial application record:', err);
      res.status(500).json({ error: 'Internal server error' });
      return;
    }

    // Return 202 immediately
    res.status(202).json({ applicationId, status: 'processing' });

    // Spawn async pipeline (fire-and-forget)
    runPipeline(applicationId, request, jobDescriptionId).catch((err) => {
      console.error(`[Server] Unhandled pipeline error for application ${applicationId}:`, err);
    });
  });

  // ── GET /metrics ───────────────────────────────────────────────────────────
  app.get('/metrics', async (_req: Request, res: Response): Promise<void> => {
    const now = Date.now();

    // Return cached result if still fresh
    if (metricsCache && now - metricsCache.cachedAt < METRICS_CACHE_TTL_MS) {
      res.json(metricsCache.data);
      return;
    }

    try {
      const metrics = await computeMetrics();
      metricsCache = { data: metrics, cachedAt: now };
      res.json(metrics);
    } catch (err) {
      console.error('[Server] Failed to compute metrics:', err);
      res.status(500).json({ error: 'Failed to compute metrics' });
    }
  });

  return app;
}

// ---------------------------------------------------------------------------
// Start server when run directly (not when imported by tests)
// ---------------------------------------------------------------------------

// Guard: only start listening when this file is the entry point, not when
// imported as a module by test files or other consumers.
const isMain =
  typeof process !== 'undefined' &&
  process.argv[1] !== undefined &&
  (process.argv[1].endsWith('server.js') || process.argv[1].endsWith('server.ts'));

const PORT = parseInt(process.env['PORT'] ?? '3001', 10);
const app = createApp();

if (isMain) {
  app.listen(PORT, () => {
    console.log(`[ProcessingService] Listening on port ${PORT}`);
  });
}

export default app;
