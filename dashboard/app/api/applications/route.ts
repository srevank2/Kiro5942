/**
 * Next.js App Router Route Handler
 *
 * GET /api/applications
 *
 * Returns a paginated, sortable, filterable list of Application Records.
 *
 * Query parameters:
 *   - page        (number, default 1)
 *   - pageSize    (number, default 25)
 *   - sortBy      ("matchScore" | "receivedAt" | "candidateName", default "receivedAt")
 *   - sortDir     ("asc" | "desc", default "desc")
 *   - status      ("New" | "Under Review" | "Advanced" | "On Hold" | "Rejected")
 *   - minScore    (number 0–100)
 *   - maxScore    (number 0–100)
 *   - dateFrom    (ISO 8601 date string)
 *   - dateTo      (ISO 8601 date string)
 *
 * Returns:
 *   { data: ApplicationRecord[], total: number, page: number, pageSize: number }
 *
 * Requirements: 7.1, 7.4
 */

import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import { requireRecruiter, isAuthError } from '../../../lib/auth';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_PAGE = 1;
const DEFAULT_PAGE_SIZE = 25;
const MAX_PAGE_SIZE = 100;

const VALID_SORT_FIELDS = ['matchScore', 'receivedAt', 'candidateName'] as const;
const VALID_SORT_DIRS = ['asc', 'desc'] as const;
const VALID_STATUSES = ['New', 'Under Review', 'Advanced', 'On Hold', 'Rejected'] as const;

type SortField = (typeof VALID_SORT_FIELDS)[number];
type SortDir = (typeof VALID_SORT_DIRS)[number];

// Map camelCase sortBy values to DB column names
const SORT_FIELD_MAP: Record<SortField, string> = {
  matchScore: 'match_score',
  receivedAt: 'received_at',
  candidateName: 'parsed_resume->candidateName',
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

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

function parseIntParam(value: string | null, defaultValue: number): number {
  if (value === null) return defaultValue;
  const parsed = parseInt(value, 10);
  return isNaN(parsed) ? defaultValue : parsed;
}

function parseFloatParam(value: string | null): number | null {
  if (value === null) return null;
  const parsed = parseFloat(value);
  return isNaN(parsed) ? null : parsed;
}

// ---------------------------------------------------------------------------
// Route Handler
// ---------------------------------------------------------------------------

export async function GET(request: NextRequest): Promise<NextResponse> {
  // ── Authentication & authorization ────────────────────────────────────────
  const authResult = await requireRecruiter();
  if (isAuthError(authResult)) return authResult;

  const { searchParams } = request.nextUrl;

  // ── Parse and validate query parameters ───────────────────────────────────
  const page = Math.max(1, parseIntParam(searchParams.get('page'), DEFAULT_PAGE));
  const pageSize = Math.min(
    MAX_PAGE_SIZE,
    Math.max(1, parseIntParam(searchParams.get('pageSize'), DEFAULT_PAGE_SIZE)),
  );

  const sortByRaw = searchParams.get('sortBy') ?? 'receivedAt';
  const sortBy: SortField = (VALID_SORT_FIELDS as readonly string[]).includes(sortByRaw)
    ? (sortByRaw as SortField)
    : 'receivedAt';

  const sortDirRaw = searchParams.get('sortDir') ?? 'desc';
  const sortDir: SortDir = (VALID_SORT_DIRS as readonly string[]).includes(sortDirRaw)
    ? (sortDirRaw as SortDir)
    : 'desc';

  const statusFilter = searchParams.get('status');
  const validStatus =
    statusFilter && (VALID_STATUSES as readonly string[]).includes(statusFilter)
      ? statusFilter
      : null;

  const minScore = parseFloatParam(searchParams.get('minScore'));
  const maxScore = parseFloatParam(searchParams.get('maxScore'));
  const dateFrom = searchParams.get('dateFrom');
  const dateTo = searchParams.get('dateTo');

  // ── Build Supabase query ───────────────────────────────────────────────────
  let supabase: ReturnType<typeof createClient>;
  try {
    supabase = createServiceClient();
  } catch (err) {
    console.error('[GET /api/applications] Failed to create Supabase client:', err);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  const dbColumn = SORT_FIELD_MAP[sortBy];
  const ascending = sortDir === 'asc';

  // Select all columns needed for ApplicationRecord
  let query = supabase
    .from('applications')
    .select(
      `id, job_description_id, sender_email, file_name, file_storage_url,
       file_size_bytes, received_at, status, parsed_resume, match_score,
       skill_gaps, recruiter_summary, processing_stage, processing_error,
       processed_at, created_at, updated_at`,
      { count: 'exact' },
    );

  // Apply filters
  if (validStatus) {
    query = query.eq('status', validStatus);
  }
  if (minScore !== null) {
    query = query.gte('match_score', minScore);
  }
  if (maxScore !== null) {
    query = query.lte('match_score', maxScore);
  }
  if (dateFrom) {
    query = query.gte('received_at', dateFrom);
  }
  if (dateTo) {
    query = query.lte('received_at', dateTo);
  }

  // Apply sorting — candidateName sorts on a JSONB path; use raw order for that
  if (sortBy === 'candidateName') {
    // Sort by the JSONB field parsed_resume->>'candidateName'
    query = query.order('parsed_resume->candidateName' as 'id', { ascending });
  } else {
    query = query.order(dbColumn as 'id', { ascending });
  }

  // Apply pagination
  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  query = query.range(from, to);

  const { data, error, count } = await query;

  if (error) {
    console.error('[GET /api/applications] Query error:', error.message);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }

  // ── Map DB rows to camelCase ApplicationRecord shape ──────────────────────
  const records = (data ?? []).map(mapRowToRecord);

  return NextResponse.json(
    {
      data: records,
      total: count ?? 0,
      page,
      pageSize,
    },
    { status: 200 },
  );
}

// ---------------------------------------------------------------------------
// Row mapper
// ---------------------------------------------------------------------------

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
