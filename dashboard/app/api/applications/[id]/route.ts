/**
 * Next.js App Router Route Handlers
 *
 * GET    /api/applications/[id]  — Return full Application Record (Requirements: 7.2)
 * PATCH  /api/applications/[id]  — Update application status    (Requirements: 8.1, 8.2, 8.4)
 * DELETE /api/applications/[id]  — Delete record + storage file  (Requirements: 6.5, 9.3)
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireRecruiter, requireAdmin, isAuthError } from '../../../../lib/auth';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const VALID_STATUSES = ['New', 'Under Review', 'Advanced', 'On Hold', 'Rejected'] as const;
type ApplicationStatus = (typeof VALID_STATUSES)[number];

const DELETE_MAX_ATTEMPTS = 3;
const DELETE_BASE_DELAY_MS = 1_000; // 1s, 2s, 4s

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function createServiceClient(): ReturnType<typeof createClient> {
  const url = process.env['SUPABASE_URL'];
  const key = process.env['SUPABASE_SERVICE_ROLE_KEY'];

  if (!url || !key) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables are required',
    );
  }

  return createClient(url, key);
}

/**
 * Maps a DB row (snake_case) to the camelCase ApplicationRecord shape.
 */
function mapRowToRecord(row: Record<string, unknown>) {
  return {
    id: row['id'],
    jobDescriptionId: row['job_description_id'],
    senderEmail: row['sender_email'],
    fileName: row['file_name'],
    fileStorageUrl: row['file_storage_url'],
    fileSizeBytes: row['file_size_bytes'],
    receivedAt: row['received_at'],
    status: row['status'],
    parsedResume: row['parsed_resume'] ?? null,
    matchScore: row['match_score'] ?? null,
    skillGaps: row['skill_gaps'] ?? null,
    recruiterSummary: row['recruiter_summary'] ?? null,
    processingStage: row['processing_stage'],
    processingError: row['processing_error'] ?? null,
    processedAt: row['processed_at'] ?? null,
    createdAt: row['created_at'],
    updatedAt: row['updated_at'],
  };
}

/**
 * Extracts the file path from a Supabase Storage public URL.
 *
 * Supabase public URLs have the form:
 *   https://<project>.supabase.co/storage/v1/object/public/<bucket>/<path>
 */
function extractFilePath(storageUrl: string, bucket: string): string {
  const marker = `/public/${bucket}/`;
  const idx = storageUrl.indexOf(marker);
  if (idx !== -1) return storageUrl.slice(idx + marker.length);

  const altMarker = `/object/public/${bucket}/`;
  const altIdx = storageUrl.indexOf(altMarker);
  if (altIdx !== -1) return storageUrl.slice(altIdx + altMarker.length);

  const bucketMarker = `/${bucket}/`;
  const bucketIdx = storageUrl.lastIndexOf(bucketMarker);
  if (bucketIdx !== -1) return storageUrl.slice(bucketIdx + bucketMarker.length);

  throw new Error(
    `Cannot extract file path from storage URL "${storageUrl}" for bucket "${bucket}"`,
  );
}

/**
 * Attempts to delete a file from Supabase Storage with exponential backoff.
 * Returns null on success, or an Error after all attempts are exhausted.
 */
async function deleteFileWithRetry(
  supabase: ReturnType<typeof createClient>,
  storageUrl: string,
  bucket: string,
): Promise<Error | null> {
  let filePath: string;
  try {
    filePath = extractFilePath(storageUrl, bucket);
  } catch (err) {
    return err instanceof Error ? err : new Error(String(err));
  }

  let lastError: Error | undefined;

  for (let attempt = 0; attempt < DELETE_MAX_ATTEMPTS; attempt++) {
    if (attempt > 0) {
      await sleep(DELETE_BASE_DELAY_MS * Math.pow(2, attempt - 1));
    }

    const { error } = await supabase.storage.from(bucket).remove([filePath]);

    if (!error) return null;

    lastError = new Error(error.message);
  }

  return new Error(
    `Failed to delete file "${storageUrl}" from bucket "${bucket}" after ${DELETE_MAX_ATTEMPTS} attempts: ${lastError?.message ?? 'unknown error'}`,
  );
}

/**
 * Logs a storage cleanup failure to the `pipeline_events` table.
 * Best-effort — errors here are only logged to console.
 */
async function logStorageCleanupFailure(
  supabase: ReturnType<typeof createClient>,
  applicationId: string,
  storageUrl: string,
  message: string,
): Promise<void> {
  try {
    const { error } = await supabase.from('pipeline_events').insert({
      application_id: applicationId,
      stage: 'storage_cleanup',
      outcome: 'failure',
      message,
      metadata: { storageUrl, flaggedForManualCleanup: true },
      occurred_at: new Date().toISOString(),
    });

    if (error) {
      console.error(
        `[DELETE /api/applications/${applicationId}] Failed to log storage cleanup failure:`,
        error.message,
      );
    }
  } catch (err) {
    console.error(
      `[DELETE /api/applications/${applicationId}] Unexpected error logging to pipeline_events:`,
      err,
    );
  }
}

// ---------------------------------------------------------------------------
// GET /api/applications/[id]
// ---------------------------------------------------------------------------

/**
 * Returns the full Application Record for the given ID.
 *
 * Includes: parsedResume, matchScore, skillGaps, recruiterSummary.
 * Returns 404 if the record does not exist.
 *
 * Requirements: 7.2
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const { id } = params;

  if (!id) {
    return NextResponse.json({ error: 'Application ID is required' }, { status: 400 });
  }

  // ── Authentication & authorization ────────────────────────────────────────
  const authResult = await requireRecruiter();
  if (isAuthError(authResult)) return authResult;

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[GET /api/applications/[id]] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const { data, error } = await supabase
    .from('applications')
    .select(
      `id, job_description_id, sender_email, file_name, file_storage_url,
       file_size_bytes, received_at, status, parsed_resume, match_score,
       skill_gaps, recruiter_summary, processing_stage, processing_error,
       processed_at, created_at, updated_at`,
    )
    .eq('id', id)
    .single();

  if (error) {
    // PGRST116 = "no rows returned" (PostgREST not-found code)
    if (error.code === 'PGRST116') {
      return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    }
    console.error(`[GET /api/applications/${id}] Query error:`, error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  if (!data) {
    return NextResponse.json({ error: 'Application not found' }, { status: 404 });
  }

  return NextResponse.json(mapRowToRecord(data as Record<string, unknown>), { status: 200 });
}

// ---------------------------------------------------------------------------
// PATCH /api/applications/[id]  (status update)
// ---------------------------------------------------------------------------

/**
 * Updates the status of an Application Record.
 *
 * Request body: { "status": "New" | "Under Review" | "Advanced" | "On Hold" | "Rejected" }
 *
 * - Validates the new status value; returns 400 for invalid values.
 * - Updates applications.status.
 * - Inserts a row into application_status_audit with previous status, new status,
 *   changed_by (user ID from request context), and changed_at timestamp.
 *
 * Requirements: 8.1, 8.2, 8.4
 */
export async function PATCH(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const { id } = params;

  if (!id) {
    return NextResponse.json({ error: 'Application ID is required' }, { status: 400 });
  }

  // ── Parse and validate request body ───────────────────────────────────────
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  if (typeof body !== 'object' || body === null || !('status' in body)) {
    return NextResponse.json({ error: '"status" field is required' }, { status: 400 });
  }

  const newStatus = (body as Record<string, unknown>)['status'];

  if (
    typeof newStatus !== 'string' ||
    !(VALID_STATUSES as readonly string[]).includes(newStatus)
  ) {
    return NextResponse.json(
      {
        error: `Invalid status value. Must be one of: ${VALID_STATUSES.join(', ')}`,
      },
      { status: 400 },
    );
  }

  const validatedStatus = newStatus as ApplicationStatus;

  // ── Get user context from auth ─────────────────────────────────────────────
  const authResult = await requireRecruiter();
  if (isAuthError(authResult)) return authResult;
  const userId = authResult.user.id;

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[PATCH /api/applications/[id]] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Fetch current status for audit log ────────────────────────────────────
  const { data: existing, error: fetchError } = await supabase
    .from('applications')
    .select('id, status')
    .eq('id', id)
    .single();

  if (fetchError || !existing) {
    if (fetchError?.code === 'PGRST116' || !existing) {
      return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    }
    console.error(`[PATCH /api/applications/${id}] Fetch error:`, (fetchError as { message?: string } | null)?.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const previousStatus = (existing as { id: string; status: string }).status;

  // ── Update application status ──────────────────────────────────────────────
  const now = new Date().toISOString();

  const { error: updateError } = await supabase
    .from('applications')
    .update({ status: validatedStatus, updated_at: now })
    .eq('id', id);

  if (updateError) {
    console.error(`[PATCH /api/applications/${id}] Update error:`, updateError.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Insert audit log entry ─────────────────────────────────────────────────
  const { error: auditError } = await supabase.from('application_status_audit').insert({
    application_id: id,
    previous_status: previousStatus,
    new_status: validatedStatus,
    changed_by: userId,
    changed_at: now,
  });

  if (auditError) {
    // Log but don't fail the request — the status update already succeeded
    console.error(
      `[PATCH /api/applications/${id}] Failed to insert audit log entry:`,
      auditError.message,
    );
  }

  return NextResponse.json(
    {
      id,
      status: validatedStatus,
      previousStatus,
      updatedAt: now,
    },
    { status: 200 },
  );
}

// ---------------------------------------------------------------------------
// DELETE /api/applications/[id]
// ---------------------------------------------------------------------------

/**
 * Deletes an Application Record from the database and removes the associated
 * resume file from Supabase Storage.
 *
 * - Restricted to users with the `admin` role (enforced via x-user-role header
 *   set by auth middleware); returns 403 for `recruiter` role.
 * - After DB deletion, attempts to delete the file from storage with retry.
 * - If storage deletion permanently fails, logs to `pipeline_events` and flags
 *   for manual cleanup.
 *
 * Requirements: 6.5, 9.3
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } },
): Promise<NextResponse> {
  const { id } = params;

  if (!id) {
    return NextResponse.json({ error: 'Application ID is required' }, { status: 400 });
  }

  // ── Role check: admin only ─────────────────────────────────────────────────
  const authResult = await requireAdmin();
  if (isAuthError(authResult)) return authResult;

  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[DELETE /api/applications/[id]] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Fetch the application record to get the storage URL ───────────────────
  const { data: application, error: fetchError } = await supabase
    .from('applications')
    .select('id, file_storage_url')
    .eq('id', id)
    .single();

  if (fetchError || !application) {
    if (fetchError?.code === 'PGRST116' || !application) {
      return NextResponse.json({ error: 'Application not found' }, { status: 404 });
    }
    console.error(`[DELETE /api/applications/${id}] Failed to fetch application:`, (fetchError as { message?: string } | null)?.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const fileStorageUrl = (application as { id: string; file_storage_url: string }).file_storage_url;

  // ── Delete the DB record ───────────────────────────────────────────────────
  const { error: deleteError } = await supabase.from('applications').delete().eq('id', id);

  if (deleteError) {
    console.error(`[DELETE /api/applications/${id}] Failed to delete DB record:`, deleteError.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Delete the file from storage (with retry) ──────────────────────────────
  const bucket = process.env['STORAGE_BUCKET'] ?? 'resumes';
  const storageError = await deleteFileWithRetry(supabase, fileStorageUrl, bucket);

  if (storageError) {
    const failureMessage = `Storage file deletion failed after ${DELETE_MAX_ATTEMPTS} attempts for application ${id}: ${storageError.message}`;
    console.error(`[DELETE /api/applications/${id}]`, failureMessage);
    await logStorageCleanupFailure(supabase, id, fileStorageUrl, failureMessage);

    // Return 200 — the DB record was deleted. Storage cleanup failure is logged.
    return NextResponse.json(
      {
        success: true,
        warning:
          'Application record deleted but storage file cleanup failed. Flagged for manual cleanup.',
      },
      { status: 200 },
    );
  }

  return NextResponse.json({ success: true }, { status: 200 });
}
