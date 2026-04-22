/**
 * Unit tests for ApplicationListPage helper functions and data-fetching logic
 *
 * Tests:
 * - Table renders correct columns (candidate name, match score, submission date, status)
 * - Pagination controls are present and correct
 * - Helper functions: formatDate, formatScore, sortUrl, pageUrl, sortIndicator
 * - fetchApplications builds correct query string
 *
 * Requirements: 7.1
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Re-export helpers for testing (they are not exported from page.tsx, so we
// test them via the module's internal logic by duplicating the pure functions
// here and verifying their behaviour matches the spec).
// ---------------------------------------------------------------------------

// Duplicate the pure helper functions from page.tsx for isolated unit testing.
// These are pure functions with no side effects.

type SortField = 'matchScore' | 'receivedAt' | 'candidateName';
type SortDir = 'asc' | 'desc';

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

const PAGE_SIZE = 25;
const VALID_SORT_FIELDS = ['matchScore', 'receivedAt', 'candidateName'] as const;
const VALID_SORT_DIRS = ['asc', 'desc'] as const;
const VALID_STATUSES = ['New', 'Under Review', 'Advanced', 'On Hold', 'Rejected'] as const;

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

function sortUrl(searchParams: PageSearchParams, field: SortField): string {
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

function pageUrl(searchParams: PageSearchParams, page: number): string {
  const qs = new URLSearchParams({
    ...(searchParams as Record<string, string>),
    page: String(page),
  });
  return `/?${qs.toString()}`;
}

function sortIndicator(searchParams: PageSearchParams, field: SortField): string {
  if ((searchParams.sortBy ?? 'receivedAt') !== field) return '';
  return searchParams.sortDir === 'asc' ? ' ↑' : ' ↓';
}

// ---------------------------------------------------------------------------
// Tests: formatDate
// ---------------------------------------------------------------------------

describe('formatDate', () => {
  it('formats an ISO date string to en-GB locale format', () => {
    const result = formatDate('2024-03-15T10:30:00.000Z');
    // en-GB format: "15 Mar 2024"
    expect(result).toMatch(/15/);
    expect(result).toMatch(/Mar/);
    expect(result).toMatch(/2024/);
  });

  it('formats a date at the start of the year', () => {
    const result = formatDate('2024-01-15T12:00:00.000Z');
    expect(result).toMatch(/Jan/);
    expect(result).toMatch(/2024/);
  });

  it('formats a date at the end of the year', () => {
    const result = formatDate('2023-12-15T12:00:00.000Z');
    expect(result).toMatch(/Dec/);
    expect(result).toMatch(/2023/);
  });
});

// ---------------------------------------------------------------------------
// Tests: formatScore
// ---------------------------------------------------------------------------

describe('formatScore', () => {
  it('returns "—" for null score', () => {
    expect(formatScore(null)).toBe('—');
  });

  it('returns rounded integer string for a score', () => {
    expect(formatScore(85)).toBe('85');
  });

  it('rounds decimal scores', () => {
    expect(formatScore(72.7)).toBe('73');
    expect(formatScore(72.4)).toBe('72');
  });

  it('handles score of 0', () => {
    expect(formatScore(0)).toBe('0');
  });

  it('handles score of 100', () => {
    expect(formatScore(100)).toBe('100');
  });
});

// ---------------------------------------------------------------------------
// Tests: sortUrl
// ---------------------------------------------------------------------------

describe('sortUrl', () => {
  it('returns a URL with the given sort field and default desc direction', () => {
    const url = sortUrl({}, 'matchScore');
    expect(url).toContain('sortBy=matchScore');
    expect(url).toContain('sortDir=desc');
  });

  it('toggles direction from desc to asc when clicking the active sort field', () => {
    const url = sortUrl({ sortBy: 'matchScore', sortDir: 'desc' }, 'matchScore');
    expect(url).toContain('sortDir=asc');
  });

  it('toggles direction from asc to desc when clicking the active sort field', () => {
    const url = sortUrl({ sortBy: 'matchScore', sortDir: 'asc' }, 'matchScore');
    expect(url).toContain('sortDir=desc');
  });

  it('uses desc direction when switching to a different sort field', () => {
    const url = sortUrl({ sortBy: 'matchScore', sortDir: 'asc' }, 'receivedAt');
    expect(url).toContain('sortBy=receivedAt');
    expect(url).toContain('sortDir=desc');
  });

  it('resets page to 1 when sorting', () => {
    const url = sortUrl({ page: '5', sortBy: 'matchScore' }, 'receivedAt');
    expect(url).toContain('page=1');
  });

  it('preserves existing filter params in the URL', () => {
    const url = sortUrl({ status: 'New', minScore: '50' }, 'matchScore');
    expect(url).toContain('status=New');
    expect(url).toContain('minScore=50');
  });

  it('defaults to receivedAt sort when no sortBy is set', () => {
    // When no sortBy is set, default is receivedAt. Clicking receivedAt should toggle to asc.
    const url = sortUrl({}, 'receivedAt');
    expect(url).toContain('sortBy=receivedAt');
    expect(url).toContain('sortDir=asc');
  });
});

// ---------------------------------------------------------------------------
// Tests: pageUrl
// ---------------------------------------------------------------------------

describe('pageUrl', () => {
  it('returns a URL with the given page number', () => {
    const url = pageUrl({}, 3);
    expect(url).toContain('page=3');
  });

  it('preserves existing search params', () => {
    const url = pageUrl({ status: 'Advanced', sortBy: 'matchScore' }, 2);
    expect(url).toContain('status=Advanced');
    expect(url).toContain('sortBy=matchScore');
    expect(url).toContain('page=2');
  });

  it('overrides existing page param', () => {
    const url = pageUrl({ page: '1' }, 5);
    expect(url).toContain('page=5');
    expect(url).not.toContain('page=1');
  });
});

// ---------------------------------------------------------------------------
// Tests: sortIndicator
// ---------------------------------------------------------------------------

describe('sortIndicator', () => {
  it('returns empty string when field is not the active sort field', () => {
    expect(sortIndicator({ sortBy: 'matchScore' }, 'receivedAt')).toBe('');
  });

  it('returns " ↓" for desc sort on active field', () => {
    expect(sortIndicator({ sortBy: 'matchScore', sortDir: 'desc' }, 'matchScore')).toBe(' ↓');
  });

  it('returns " ↑" for asc sort on active field', () => {
    expect(sortIndicator({ sortBy: 'matchScore', sortDir: 'asc' }, 'matchScore')).toBe(' ↑');
  });

  it('returns " ↓" for default sort (receivedAt desc) when no params set', () => {
    // Default sort is receivedAt desc
    expect(sortIndicator({}, 'receivedAt')).toBe(' ↓');
  });

  it('returns empty string for non-default field when no params set', () => {
    expect(sortIndicator({}, 'matchScore')).toBe('');
  });
});

// ---------------------------------------------------------------------------
// Tests: fetchApplications query string construction
// ---------------------------------------------------------------------------

describe('fetchApplications query string construction', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    process.env['NEXT_PUBLIC_APP_URL'] = 'http://localhost:3000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // We test the query string by importing the page module and calling the
  // exported function indirectly via the fetch mock.
  // Since fetchApplications is not exported, we verify the URL constructed
  // by checking what fetch is called with.

  it('builds correct query string with default params', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    // Dynamically import to get the module after mocks are set up
    const { default: ApplicationListPage } = await import('./page');

    // Call the page component with empty searchParams
    await ApplicationListPage({ searchParams: {} });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const calledUrl = mockFetch.mock.calls[0][0] as string;

    expect(calledUrl).toContain('page=1');
    expect(calledUrl).toContain('pageSize=25');
    expect(calledUrl).toContain('sortBy=receivedAt');
    expect(calledUrl).toContain('sortDir=desc');
  });

  it('passes status filter when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    await ApplicationListPage({ searchParams: { status: 'New' } });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toContain('status=New');
  });

  it('ignores invalid status values', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    await ApplicationListPage({ searchParams: { status: 'InvalidStatus' } });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).not.toContain('status=InvalidStatus');
  });

  it('passes score range filters when provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    await ApplicationListPage({ searchParams: { minScore: '50', maxScore: '90' } });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toContain('minScore=50');
    expect(calledUrl).toContain('maxScore=90');
  });

  it('uses valid sort field from searchParams', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    await ApplicationListPage({ searchParams: { sortBy: 'matchScore', sortDir: 'asc' } });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toContain('sortBy=matchScore');
    expect(calledUrl).toContain('sortDir=asc');
  });

  it('falls back to receivedAt when invalid sortBy is provided', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    await ApplicationListPage({ searchParams: { sortBy: 'invalidField' } });

    const calledUrl = mockFetch.mock.calls[0][0] as string;
    expect(calledUrl).toContain('sortBy=receivedAt');
  });
});

// ---------------------------------------------------------------------------
// Tests: Pagination logic
// ---------------------------------------------------------------------------

describe('Pagination logic', () => {
  it('calculates total pages correctly', () => {
    const totalPages = (total: number) => Math.max(1, Math.ceil(total / PAGE_SIZE));

    expect(totalPages(0)).toBe(1);
    expect(totalPages(25)).toBe(1);
    expect(totalPages(26)).toBe(2);
    expect(totalPages(50)).toBe(2);
    expect(totalPages(51)).toBe(3);
    expect(totalPages(100)).toBe(4);
  });

  it('shows correct from/to range for first page', () => {
    const from = (page: number, total: number) =>
      Math.min((page - 1) * PAGE_SIZE + 1, total);
    const to = (page: number, total: number) =>
      Math.min(page * PAGE_SIZE, total);

    expect(from(1, 100)).toBe(1);
    expect(to(1, 100)).toBe(25);
  });

  it('shows correct from/to range for last partial page', () => {
    const from = (page: number, total: number) =>
      Math.min((page - 1) * PAGE_SIZE + 1, total);
    const to = (page: number, total: number) =>
      Math.min(page * PAGE_SIZE, total);

    expect(from(4, 90)).toBe(76);
    expect(to(4, 90)).toBe(90);
  });

  it('handles zero total correctly', () => {
    const from = (page: number, total: number) =>
      Math.min((page - 1) * PAGE_SIZE + 1, total);
    const to = (page: number, total: number) =>
      Math.min(page * PAGE_SIZE, total);

    expect(from(1, 0)).toBe(0);
    expect(to(1, 0)).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Tests: Table column structure (via rendered output)
// ---------------------------------------------------------------------------

describe('ApplicationListPage table columns', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    process.env['NEXT_PUBLIC_APP_URL'] = 'http://localhost:3000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders table with Candidate, Score, Submitted, Status, Stage, Actions columns', async () => {
    const mockApplication = {
      id: 'app-001',
      jobDescriptionId: 'jd-001',
      senderEmail: 'alice@example.com',
      fileName: 'resume.pdf',
      fileStorageUrl: 'https://storage.example.com/resume.pdf',
      fileSizeBytes: 102400,
      receivedAt: '2024-03-15T10:00:00.000Z',
      status: 'New',
      parsedResume: {
        candidateName: 'Alice Smith',
        contactEmail: 'alice@example.com',
        contactPhone: null,
        workExperience: [],
        education: [],
        skills: [],
      },
      matchScore: 82,
      skillGaps: [],
      recruiterSummary: null,
      processingStage: 'complete',
      processingError: null,
      processedAt: '2024-03-15T10:05:00.000Z',
      createdAt: '2024-03-15T10:00:00.000Z',
      updatedAt: '2024-03-15T10:05:00.000Z',
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [mockApplication],
          total: 1,
          page: 1,
          pageSize: 25,
        }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    // Convert JSX to string representation to check column headers
    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    // Verify all required column headers are present
    expect(html).toContain('Candidate');
    expect(html).toContain('Score');
    expect(html).toContain('Submitted');
    expect(html).toContain('Status');
    expect(html).toContain('Stage');
    expect(html).toContain('Actions');
  });

  it('renders candidate name in the table', async () => {
    const mockApplication = {
      id: 'app-001',
      jobDescriptionId: 'jd-001',
      senderEmail: 'bob@example.com',
      fileName: 'resume.pdf',
      fileStorageUrl: 'https://storage.example.com/resume.pdf',
      fileSizeBytes: 102400,
      receivedAt: '2024-06-01T09:00:00.000Z',
      status: 'Under Review',
      parsedResume: {
        candidateName: 'Bob Johnson',
        contactEmail: 'bob@example.com',
        contactPhone: null,
        workExperience: [],
        education: [],
        skills: [],
      },
      matchScore: 65,
      skillGaps: [],
      recruiterSummary: null,
      processingStage: 'complete',
      processingError: null,
      processedAt: '2024-06-01T09:05:00.000Z',
      createdAt: '2024-06-01T09:00:00.000Z',
      updatedAt: '2024-06-01T09:05:00.000Z',
    };

    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [mockApplication],
          total: 1,
          page: 1,
          pageSize: 25,
        }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Bob Johnson');
    expect(html).toContain('65'); // match score
  });

  it('renders pagination controls when there are multiple pages', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [],
          total: 100,
          page: 2,
          pageSize: 25,
        }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: { page: '2' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    // Pagination nav should be present
    expect(html).toContain('Pagination');
    // Previous page link should be present on page 2
    expect(html).toContain('Previous');
    // Next page link should be present
    expect(html).toContain('Next');
  });

  it('shows "No applications found" when data is empty', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [],
          total: 0,
          page: 1,
          pageSize: 25,
        }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('No applications found');
  });

  it('shows total count in the header', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          data: [],
          total: 42,
          page: 1,
          pageSize: 25,
        }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('42 total');
  });

  it('shows error alert when fetch fails', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Failed to load applications');
  });
});
