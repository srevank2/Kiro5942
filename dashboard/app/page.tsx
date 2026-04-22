/**
 * ApplicationListPage  —  /
 *
 * Server Component. Fetches a paginated, sorted, filtered list of Application
 * Records from the internal API and renders a sortable table with filter
 * controls and pagination.
 *
 * Requirements: 7.1, 7.3, 7.4
 */

import Link from 'next/link';
import type { ApplicationRecord } from '@ai-recruitment/shared';
import { StatusBadge } from './components/StatusBadge';
import { StatusDropdown } from './components/StatusDropdown';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface PageSearchParams {
  page?: string;
  sortBy?: string;
  sortDir?: string;
  status?: string;
  minScore?: string;
  maxScore?: string;
  dateFrom?: string;
  dateTo?: string;
}

interface ApplicationsResponse {
  data: ApplicationRecord[];
  total: number;
  page: number;
  pageSize: number;
}

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const PAGE_SIZE = 25;

const VALID_SORT_FIELDS = ['matchScore', 'receivedAt', 'candidateName'] as const;
const VALID_SORT_DIRS = ['asc', 'desc'] as const;
const VALID_STATUSES = ['New', 'Under Review', 'Advanced', 'On Hold', 'Rejected'] as const;

type SortField = (typeof VALID_SORT_FIELDS)[number];
type SortDir = (typeof VALID_SORT_DIRS)[number];

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

async function fetchApplications(
  params: PageSearchParams,
): Promise<ApplicationsResponse> {
  const page = Math.max(1, parseInt(params.page ?? '1', 10) || 1);
  const sortBy = (VALID_SORT_FIELDS as readonly string[]).includes(params.sortBy ?? '')
    ? (params.sortBy as SortField)
    : 'receivedAt';
  const sortDir = (VALID_SORT_DIRS as readonly string[]).includes(params.sortDir ?? '')
    ? (params.sortDir as SortDir)
    : 'desc';

  const qs = new URLSearchParams({
    page: String(page),
    pageSize: String(PAGE_SIZE),
    sortBy,
    sortDir,
  });

  if (params.status && (VALID_STATUSES as readonly string[]).includes(params.status)) {
    qs.set('status', params.status);
  }
  if (params.minScore) qs.set('minScore', params.minScore);
  if (params.maxScore) qs.set('maxScore', params.maxScore);
  if (params.dateFrom) qs.set('dateFrom', params.dateFrom);
  if (params.dateTo) qs.set('dateTo', params.dateTo);

  // In Next.js App Router Server Components, internal API calls use the
  // absolute URL. NEXT_PUBLIC_APP_URL must be set in production.
  const baseUrl =
    process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';

  const res = await fetch(`${baseUrl}/api/applications?${qs.toString()}`, {
    // Opt out of caching so filters/pagination always reflect current data.
    cache: 'no-store',
  });

  if (!res.ok) {
    throw new Error(`Failed to fetch applications: ${res.status}`);
  }

  return res.json() as Promise<ApplicationsResponse>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatScore(score: number | null): string {
  if (score === null) return '—';
  return `${Math.round(score)}`;
}

/** Builds a URL for a sort column header, toggling direction if already active. */
function sortUrl(
  searchParams: PageSearchParams,
  field: SortField,
): string {
  const currentField = searchParams.sortBy ?? 'receivedAt';
  const currentDir = searchParams.sortDir ?? 'desc';
  const newDir: SortDir =
    currentField === field && currentDir === 'desc' ? 'asc' : 'desc';

  const qs = new URLSearchParams({
    ...(searchParams as Record<string, string>),
    sortBy: field,
    sortDir: newDir,
    page: '1',
  });
  return `/?${qs.toString()}`;
}

/** Builds a URL for a pagination link. */
function pageUrl(searchParams: PageSearchParams, page: number): string {
  const qs = new URLSearchParams({
    ...(searchParams as Record<string, string>),
    page: String(page),
  });
  return `/?${qs.toString()}`;
}

/** Returns a sort indicator arrow for a column header. */
function sortIndicator(
  searchParams: PageSearchParams,
  field: SortField,
): string {
  if ((searchParams.sortBy ?? 'receivedAt') !== field) return '';
  return searchParams.sortDir === 'asc' ? ' ↑' : ' ↓';
}

// ---------------------------------------------------------------------------
// Page Component
// ---------------------------------------------------------------------------

export default async function ApplicationListPage({
  searchParams,
}: {
  searchParams: PageSearchParams;
}) {
  let result: ApplicationsResponse;
  let fetchError: string | null = null;

  try {
    result = await fetchApplications(searchParams);
  } catch (err) {
    fetchError = err instanceof Error ? err.message : 'Unknown error';
    result = { data: [], total: 0, page: 1, pageSize: PAGE_SIZE };
  }

  const { data: applications, total, page } = result;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  return (
    <main style={{ padding: '1.5rem', fontFamily: 'system-ui, sans-serif', maxWidth: '1400px', margin: '0 auto' }}>
      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
        <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: 0 }}>
          Applications
        </h1>
        <span style={{ fontSize: '0.875rem', color: '#6b7280' }}>
          {total} total
        </span>
      </div>

      {/* ── Filter Form ────────────────────────────────────────────────────── */}
      <FilterForm searchParams={searchParams} />

      {/* ── Error ──────────────────────────────────────────────────────────── */}
      {fetchError && (
        <div
          role="alert"
          style={{
            padding: '0.75rem 1rem',
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '6px',
            color: '#dc2626',
            marginBottom: '1rem',
            fontSize: '0.875rem',
          }}
        >
          Failed to load applications: {fetchError}
        </div>
      )}

      {/* ── Table ──────────────────────────────────────────────────────────── */}
      <div style={{ overflowX: 'auto', border: '1px solid #e5e7eb', borderRadius: '8px' }}>
        <table
          style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.875rem' }}
          aria-label="Applications list"
        >
          <thead>
            <tr style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
              <SortableHeader
                label="Candidate"
                field="candidateName"
                searchParams={searchParams}
              />
              <SortableHeader
                label="Score"
                field="matchScore"
                searchParams={searchParams}
              />
              <SortableHeader
                label="Submitted"
                field="receivedAt"
                searchParams={searchParams}
              />
              <th
                scope="col"
                style={{ padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, color: '#374151' }}
              >
                Status
              </th>
              <th
                scope="col"
                style={{ padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, color: '#374151' }}
              >
                Stage
              </th>
              <th
                scope="col"
                style={{ padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, color: '#374151' }}
              >
                Actions
              </th>
            </tr>
          </thead>
          <tbody>
            {applications.length === 0 ? (
              <tr>
                <td
                  colSpan={6}
                  style={{ padding: '2rem', textAlign: 'center', color: '#6b7280' }}
                >
                  No applications found.
                </td>
              </tr>
            ) : (
              applications.map((app, idx) => (
                <tr
                  key={app.id}
                  style={{
                    borderBottom: '1px solid #f3f4f6',
                    backgroundColor: idx % 2 === 0 ? '#fff' : '#fafafa',
                  }}
                >
                  {/* Candidate name */}
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <Link
                      href={`/applications/${app.id}`}
                      style={{ color: '#2563eb', textDecoration: 'none', fontWeight: 500 }}
                    >
                      {app.parsedResume?.candidateName ?? app.senderEmail}
                    </Link>
                    <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '0.125rem' }}>
                      {app.senderEmail}
                    </div>
                  </td>

                  {/* Match score */}
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <ScorePill score={app.matchScore} />
                  </td>

                  {/* Submission date */}
                  <td style={{ padding: '0.75rem 1rem', color: '#374151', whiteSpace: 'nowrap' }}>
                    {formatDate(app.receivedAt)}
                  </td>

                  {/* Status — inline editable */}
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <StatusDropdown
                      applicationId={app.id}
                      currentStatus={app.status}
                    />
                  </td>

                  {/* Processing stage */}
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <StageBadge stage={app.processingStage} />
                  </td>

                  {/* View link */}
                  <td style={{ padding: '0.75rem 1rem' }}>
                    <Link
                      href={`/applications/${app.id}`}
                      style={{
                        fontSize: '0.8125rem',
                        color: '#2563eb',
                        textDecoration: 'none',
                        padding: '0.25rem 0.625rem',
                        border: '1px solid #bfdbfe',
                        borderRadius: '4px',
                      }}
                    >
                      View
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* ── Pagination ─────────────────────────────────────────────────────── */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        total={total}
        pageSize={PAGE_SIZE}
        searchParams={searchParams}
      />
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function SortableHeader({
  label,
  field,
  searchParams,
}: {
  label: string;
  field: SortField;
  searchParams: PageSearchParams;
}) {
  return (
    <th
      scope="col"
      style={{ padding: '0.75rem 1rem', textAlign: 'left', fontWeight: 600, color: '#374151' }}
    >
      <Link
        href={sortUrl(searchParams, field)}
        style={{ color: 'inherit', textDecoration: 'none' }}
        aria-label={`Sort by ${label}`}
      >
        {label}
        {sortIndicator(searchParams, field)}
      </Link>
    </th>
  );
}

function ScorePill({ score }: { score: number | null }) {
  if (score === null) {
    return <span style={{ color: '#9ca3af', fontSize: '0.8125rem' }}>—</span>;
  }
  const pct = Math.round(score);
  const color =
    pct >= 75 ? '#15803d' : pct >= 50 ? '#854d0e' : '#b91c1c';
  const bg =
    pct >= 75 ? '#dcfce7' : pct >= 50 ? '#fef9c3' : '#fee2e2';
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.2rem 0.5rem',
        borderRadius: '9999px',
        fontSize: '0.8125rem',
        fontWeight: 700,
        backgroundColor: bg,
        color,
      }}
      aria-label={`Match score: ${pct}`}
    >
      {pct}
    </span>
  );
}

function StageBadge({ stage }: { stage: ApplicationRecord['processingStage'] }) {
  const stageColors: Record<ApplicationRecord['processingStage'], { bg: string; color: string }> = {
    ingested: { bg: '#f3f4f6', color: '#374151' },
    extracting: { bg: '#dbeafe', color: '#1d4ed8' },
    parsing: { bg: '#ede9fe', color: '#6d28d9' },
    evaluating: { bg: '#fef9c3', color: '#854d0e' },
    complete: { bg: '#dcfce7', color: '#15803d' },
    failed: { bg: '#fee2e2', color: '#b91c1c' },
  };
  const style = stageColors[stage] ?? { bg: '#f3f4f6', color: '#374151' };
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.2rem 0.5rem',
        borderRadius: '4px',
        fontSize: '0.75rem',
        fontWeight: 500,
        backgroundColor: style.bg,
        color: style.color,
      }}
    >
      {stage}
    </span>
  );
}

function FilterForm({ searchParams }: { searchParams: PageSearchParams }) {
  return (
    <form
      method="GET"
      action="/"
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: '0.75rem',
        marginBottom: '1.25rem',
        padding: '1rem',
        backgroundColor: '#f9fafb',
        border: '1px solid #e5e7eb',
        borderRadius: '8px',
        alignItems: 'flex-end',
      }}
      aria-label="Filter applications"
    >
      {/* Status filter */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <label htmlFor="filter-status" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>
          Status
        </label>
        <select
          id="filter-status"
          name="status"
          defaultValue={searchParams.status ?? ''}
          style={{ padding: '0.375rem 0.625rem', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '0.875rem' }}
        >
          <option value="">All statuses</option>
          {VALID_STATUSES.map((s) => (
            <option key={s} value={s}>{s}</option>
          ))}
        </select>
      </div>

      {/* Min score */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <label htmlFor="filter-min-score" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>
          Min score
        </label>
        <input
          id="filter-min-score"
          type="number"
          name="minScore"
          min={0}
          max={100}
          defaultValue={searchParams.minScore ?? ''}
          placeholder="0"
          style={{ width: '5rem', padding: '0.375rem 0.625rem', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '0.875rem' }}
        />
      </div>

      {/* Max score */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <label htmlFor="filter-max-score" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>
          Max score
        </label>
        <input
          id="filter-max-score"
          type="number"
          name="maxScore"
          min={0}
          max={100}
          defaultValue={searchParams.maxScore ?? ''}
          placeholder="100"
          style={{ width: '5rem', padding: '0.375rem 0.625rem', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '0.875rem' }}
        />
      </div>

      {/* Date from */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <label htmlFor="filter-date-from" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>
          From date
        </label>
        <input
          id="filter-date-from"
          type="date"
          name="dateFrom"
          defaultValue={searchParams.dateFrom ?? ''}
          style={{ padding: '0.375rem 0.625rem', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '0.875rem' }}
        />
      </div>

      {/* Date to */}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.25rem' }}>
        <label htmlFor="filter-date-to" style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151' }}>
          To date
        </label>
        <input
          id="filter-date-to"
          type="date"
          name="dateTo"
          defaultValue={searchParams.dateTo ?? ''}
          style={{ padding: '0.375rem 0.625rem', border: '1px solid #d1d5db', borderRadius: '4px', fontSize: '0.875rem' }}
        />
      </div>

      {/* Preserve sort params as hidden inputs */}
      {searchParams.sortBy && (
        <input type="hidden" name="sortBy" value={searchParams.sortBy} />
      )}
      {searchParams.sortDir && (
        <input type="hidden" name="sortDir" value={searchParams.sortDir} />
      )}

      {/* Buttons */}
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        <button
          type="submit"
          style={{
            padding: '0.4375rem 1rem',
            backgroundColor: '#2563eb',
            color: '#fff',
            border: 'none',
            borderRadius: '4px',
            fontSize: '0.875rem',
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          Apply filters
        </button>
        <a
          href="/"
          style={{
            padding: '0.4375rem 1rem',
            backgroundColor: '#fff',
            color: '#374151',
            border: '1px solid #d1d5db',
            borderRadius: '4px',
            fontSize: '0.875rem',
            fontWeight: 500,
            textDecoration: 'none',
            display: 'inline-block',
          }}
        >
          Clear
        </a>
      </div>
    </form>
  );
}

function Pagination({
  currentPage,
  totalPages,
  total,
  pageSize,
  searchParams,
}: {
  currentPage: number;
  totalPages: number;
  total: number;
  pageSize: number;
  searchParams: PageSearchParams;
}) {
  const from = Math.min((currentPage - 1) * pageSize + 1, total);
  const to = Math.min(currentPage * pageSize, total);

  return (
    <nav
      aria-label="Pagination"
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: '1rem',
        fontSize: '0.875rem',
        color: '#374151',
      }}
    >
      <span>
        {total === 0 ? 'No results' : `Showing ${from}–${to} of ${total}`}
      </span>
      <div style={{ display: 'flex', gap: '0.5rem' }}>
        {currentPage > 1 && (
          <Link
            href={pageUrl(searchParams, currentPage - 1)}
            style={paginationLinkStyle}
            aria-label="Previous page"
          >
            ← Previous
          </Link>
        )}
        {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
          // Show pages around current page
          let p: number;
          if (totalPages <= 7) {
            p = i + 1;
          } else if (currentPage <= 4) {
            p = i + 1;
          } else if (currentPage >= totalPages - 3) {
            p = totalPages - 6 + i;
          } else {
            p = currentPage - 3 + i;
          }
          return (
            <Link
              key={p}
              href={pageUrl(searchParams, p)}
              style={{
                ...paginationLinkStyle,
                ...(p === currentPage
                  ? { backgroundColor: '#2563eb', color: '#fff', borderColor: '#2563eb' }
                  : {}),
              }}
              aria-label={`Page ${p}`}
              aria-current={p === currentPage ? 'page' : undefined}
            >
              {p}
            </Link>
          );
        })}
        {currentPage < totalPages && (
          <Link
            href={pageUrl(searchParams, currentPage + 1)}
            style={paginationLinkStyle}
            aria-label="Next page"
          >
            Next →
          </Link>
        )}
      </div>
    </nav>
  );
}

const paginationLinkStyle: React.CSSProperties = {
  padding: '0.375rem 0.75rem',
  border: '1px solid #d1d5db',
  borderRadius: '4px',
  color: '#374151',
  textDecoration: 'none',
  backgroundColor: '#fff',
  fontSize: '0.875rem',
};
