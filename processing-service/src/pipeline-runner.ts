import type { ParseError, EvaluationError } from '@ai-recruitment/shared';
import type { DBWriter, PipelineStage } from './db-writer.js';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Processing runs exceeding this threshold trigger a latency warning event. */
const LATENCY_WARNING_THRESHOLD_MS = 30_000;

// ---------------------------------------------------------------------------
// PipelineRunner
// ---------------------------------------------------------------------------

/**
 * PipelineRunner wraps a DBWriter to provide:
 *
 * 1. **Stage transition logging** — every call to `transitionStage()` updates
 *    the Application Record's `processing_stage` in the DB *and* inserts a
 *    structured `pipeline_events` row with `application_id`, `stage`,
 *    `outcome`, and `occurred_at`.
 *
 * 2. **Latency warning emission** — `checkLatency()` compares elapsed time
 *    against the 30-second threshold and inserts a `pipeline_events` warning
 *    row when exceeded.
 *
 * Usage:
 * ```ts
 * const runner = new PipelineRunner(dbWriter, applicationId);
 * await runner.start();                          // records start time
 * await runner.transitionStage('extracting');    // ingested → extracting
 * await runner.transitionStage('parsing');       // extracting → parsing
 * await runner.transitionStage('evaluating');    // parsing → evaluating
 * await runner.transitionStage('complete');      // evaluating → complete
 * await runner.checkLatency();                   // emits warning if > 30s
 * ```
 */
export class PipelineRunner {
  private readonly dbWriter: DBWriter;
  private readonly applicationId: string;
  private startTime: number | null = null;

  constructor(dbWriter: DBWriter, applicationId: string) {
    this.dbWriter = dbWriter;
    this.applicationId = applicationId;
  }

  /**
   * Records the pipeline start time. Must be called before `checkLatency()`.
   */
  start(): void {
    this.startTime = Date.now();
  }

  /**
   * Transitions the Application Record to a new processing stage and logs the
   * event to `pipeline_events`.
   *
   * For failure transitions, pass the error object so it is persisted on the
   * Application Record.
   *
   * @param stage - The new processing stage
   * @param error - Optional error to persist (for `'failed'` transitions)
   */
  async transitionStage(
    stage: PipelineStage,
    error?: ParseError | EvaluationError,
  ): Promise<void> {
    const occurredAt = new Date().toISOString();
    const outcome = stage === 'failed' ? 'failure' : 'success';

    // Update the Application Record's processing_stage (and error if provided)
    await this.dbWriter.updateApplicationStage(this.applicationId, stage, error);

    // Insert a structured pipeline event for this transition
    const event = {
      application_id: this.applicationId,
      stage,
      outcome: outcome as 'success' | 'failure',
      occurred_at: occurredAt,
      ...(error !== undefined && {
        message: 'description' in error ? error.description : undefined,
        metadata: { error },
      }),
    };

    try {
      await this.dbWriter.insertPipelineEvent(event);
    } catch (logErr) {
      // Event logging is best-effort — do not propagate failures
      console.error(
        `[PipelineRunner] Failed to log stage transition event for application ${this.applicationId}:`,
        logErr,
      );
    }
  }

  /**
   * Checks whether the elapsed processing time exceeds the 30-second threshold.
   * If so, inserts a `pipeline_events` warning row with the elapsed time in
   * the metadata.
   *
   * Must call `start()` before calling this method.
   */
  async checkLatency(): Promise<void> {
    if (this.startTime === null) {
      console.warn(
        `[PipelineRunner] checkLatency() called before start() for application ${this.applicationId}`,
      );
      return;
    }

    const elapsedMs = Date.now() - this.startTime;

    if (elapsedMs <= LATENCY_WARNING_THRESHOLD_MS) {
      return; // Within acceptable range — no warning needed
    }

    try {
      await this.dbWriter.insertPipelineEvent({
        application_id: this.applicationId,
        stage: 'complete',
        outcome: 'warning',
        message: `Processing exceeded ${LATENCY_WARNING_THRESHOLD_MS / 1000}s threshold`,
        metadata: {
          elapsedMs,
          thresholdMs: LATENCY_WARNING_THRESHOLD_MS,
        },
        occurred_at: new Date().toISOString(),
      });
    } catch (logErr) {
      // Latency warning logging is best-effort — do not propagate failures
      console.error(
        `[PipelineRunner] Failed to emit latency warning for application ${this.applicationId}:`,
        logErr,
      );
    }
  }

  /** Returns elapsed milliseconds since `start()` was called, or null if not started. */
  getElapsedMs(): number | null {
    if (this.startTime === null) return null;
    return Date.now() - this.startTime;
  }
}
