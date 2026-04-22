import type { ApplicationRecord, ParseError, EvaluationError } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Supabase client interface (subset of the Supabase JS client API)
// ---------------------------------------------------------------------------

export interface SupabaseDBClient {
  from(table: string): {
    insert(row: Record<string, unknown>): Promise<{ error: { message: string } | null }>;
    update(values: Record<string, unknown>): {
      eq(column: string, value: string): Promise<{ error: { message: string } | null }>;
    };
  };
}

// ---------------------------------------------------------------------------
// Pipeline event types
// ---------------------------------------------------------------------------

export type PipelineStage =
  | 'ingested'
  | 'extracting'
  | 'parsing'
  | 'evaluating'
  | 'complete'
  | 'failed';

export type PipelineOutcome = 'success' | 'failure' | 'warning';

export interface PipelineEvent {
  application_id: string | null;
  stage: string;
  outcome: PipelineOutcome;
  message?: string;
  metadata?: Record<string, unknown>;
  occurred_at: string; // ISO 8601 timestamp
}

// ---------------------------------------------------------------------------
// Retry helpers
// ---------------------------------------------------------------------------

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 30_000;
const MAX_RETRIES = 3; // 1 initial + 3 retries = 4 total attempts

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Computes the exponential backoff delay for a given retry attempt (0-indexed).
 * delay = min(base * 2^attempt + jitter, maxDelay)
 */
function backoffDelay(attempt: number): number {
  const jitter = Math.random() * 500;
  return Math.min(BASE_DELAY_MS * Math.pow(2, attempt) + jitter, MAX_DELAY_MS);
}

// ---------------------------------------------------------------------------
// DBWriter
// ---------------------------------------------------------------------------

/**
 * DBWriter handles all database persistence for Application Records and
 * pipeline event logging.
 *
 * Retry policy for `insertApplication`:
 *   - Up to 3 retries (4 total attempts) with exponential backoff: 1s, 2s, 4s
 *
 * `insertPipelineEvent` does NOT retry — event logging failures are non-fatal
 * and should not block the main pipeline.
 */
export class DBWriter {
  private readonly supabase: SupabaseDBClient;

  constructor(supabase: SupabaseDBClient) {
    this.supabase = supabase;
  }

  /**
   * Inserts a fully processed Application Record into the `applications` table.
   * Retries up to 3 times with exponential backoff (1s, 2s, 4s) on failure.
   *
   * @throws after 4 total failed attempts
   */
  async insertApplication(record: ApplicationRecord): Promise<void> {
    const row = applicationRecordToRow(record);

    let lastError: Error | undefined;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      const { error } = await this.supabase.from('applications').insert(row);

      if (!error) {
        return; // success
      }

      lastError = new Error(error.message);

      if (attempt < MAX_RETRIES) {
        await sleep(backoffDelay(attempt));
      }
    }

    throw new Error(
      `Failed to insert Application Record after ${MAX_RETRIES + 1} attempts: ${lastError?.message ?? 'unknown error'}`,
    );
  }

  /**
   * Updates the `processing_stage` (and optionally `processing_error`) of an
   * existing Application Record. Used to track pipeline progress.
   *
   * This operation does NOT retry — callers should handle failures as needed.
   *
   * @throws if the database update fails
   */
  async updateApplicationStage(
    id: string,
    stage: PipelineStage,
    error?: ParseError | EvaluationError,
  ): Promise<void> {
    const values: Record<string, unknown> = {
      processing_stage: stage,
      updated_at: new Date().toISOString(),
    };

    if (stage === 'complete') {
      values['processed_at'] = new Date().toISOString();
    }

    if (error !== undefined) {
      values['processing_error'] = error;
    }

    const { error: dbError } = await this.supabase
      .from('applications')
      .update(values)
      .eq('id', id);

    if (dbError) {
      throw new Error(
        `Failed to update processing stage for application ${id}: ${dbError.message}`,
      );
    }
  }

  /**
   * Inserts a structured pipeline event into the `pipeline_events` table.
   *
   * This operation does NOT retry — event logging is best-effort and should
   * not block or fail the main processing pipeline.
   *
   * @throws if the database insert fails (callers should catch and log)
   */
  async insertPipelineEvent(event: PipelineEvent): Promise<void> {
    const row: Record<string, unknown> = {
      application_id: event.application_id,
      stage: event.stage,
      outcome: event.outcome,
      occurred_at: event.occurred_at,
    };

    if (event.message !== undefined) {
      row['message'] = event.message;
    }

    if (event.metadata !== undefined) {
      row['metadata'] = event.metadata;
    }

    const { error } = await this.supabase.from('pipeline_events').insert(row);

    if (error) {
      throw new Error(`Failed to insert pipeline event: ${error.message}`);
    }
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Maps an ApplicationRecord (camelCase) to the snake_case DB row shape.
 */
function applicationRecordToRow(record: ApplicationRecord): Record<string, unknown> {
  const row: Record<string, unknown> = {
    id: record.id,
    job_description_id: record.jobDescriptionId,
    sender_email: record.senderEmail,
    file_name: record.fileName,
    file_storage_url: record.fileStorageUrl,
    file_size_bytes: record.fileSizeBytes,
    received_at: record.receivedAt,
    status: record.status,
    processing_stage: record.processingStage,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };

  if (record.parsedResume !== null) {
    row['parsed_resume'] = record.parsedResume;
  }
  if (record.matchScore !== null) {
    row['match_score'] = record.matchScore;
  }
  if (record.skillGaps !== null) {
    row['skill_gaps'] = record.skillGaps;
  }
  if (record.recruiterSummary !== null) {
    row['recruiter_summary'] = record.recruiterSummary;
  }
  if (record.processingError !== null) {
    row['processing_error'] = record.processingError;
  }
  if (record.processedAt !== null) {
    row['processed_at'] = record.processedAt;
  }

  return row;
}
