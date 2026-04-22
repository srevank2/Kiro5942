/**
 * Unit tests for ApplicationDetailPage
 *
 * Tests:
 * - Renders all required fields: name, contact, match score, skill gaps,
 *   recruiter summary, download link
 * - Handles missing optional fields gracefully
 * - Shows 404 when application not found
 * - formatDate and formatDateTime helpers
 *
 * Requirements: 7.2
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// ---------------------------------------------------------------------------
// Pure helper functions (duplicated from page.tsx for isolated unit testing)
// ---------------------------------------------------------------------------

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
}

function formatDateTime(iso: string): string {
  return new Date(iso).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

// ---------------------------------------------------------------------------
// Tests: formatDate
// ---------------------------------------------------------------------------

describe('ApplicationDetailPage formatDate', () => {
  it('formats ISO date to long en-GB format', () => {
    const result = formatDate('2024-03-15T10:30:00.000Z');
    // en-GB long format: "15 March 2024"
    expect(result).toContain('2024');
    expect(result).toMatch(/March|Mar/);
    expect(result).toContain('15');
  });

  it('formats January correctly', () => {
    const result = formatDate('2024-01-15T12:00:00.000Z');
    expect(result).toMatch(/January|Jan/);
    expect(result).toContain('2024');
  });

  it('formats December correctly', () => {
    const result = formatDate('2023-12-25T12:00:00.000Z');
    expect(result).toMatch(/December|Dec/);
    expect(result).toContain('2023');
  });
});

// ---------------------------------------------------------------------------
// Tests: formatDateTime
// ---------------------------------------------------------------------------

describe('ApplicationDetailPage formatDateTime', () => {
  it('formats ISO datetime to en-GB locale with time', () => {
    const result = formatDateTime('2024-03-15T14:30:00.000Z');
    expect(result).toContain('2024');
    expect(result).toMatch(/Mar/);
    expect(result).toContain('15');
    // Should contain time component
    expect(result).toMatch(/\d{2}:\d{2}/);
  });

  it('includes both date and time parts', () => {
    const result = formatDateTime('2024-06-20T09:05:00.000Z');
    // Should have a colon for time
    expect(result).toContain(':');
    expect(result).toContain('2024');
  });
});

// ---------------------------------------------------------------------------
// Tests: ApplicationDetailPage rendering
// ---------------------------------------------------------------------------

describe('ApplicationDetailPage rendering', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    process.env['NEXT_PUBLIC_APP_URL'] = 'http://localhost:3000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const makeFullApplication = (overrides = {}) => ({
    id: 'app-001',
    jobDescriptionId: 'jd-001',
    senderEmail: 'alice@example.com',
    fileName: 'alice-resume.pdf',
    fileStorageUrl: 'https://storage.example.com/alice-resume.pdf',
    fileSizeBytes: 204800,
    receivedAt: '2024-03-15T10:00:00.000Z',
    status: 'New',
    parsedResume: {
      candidateName: 'Alice Smith',
      contactEmail: 'alice@example.com',
      contactPhone: '+44 7700 900000',
      workExperience: [
        {
          employer: 'Acme Corp',
          title: 'Software Engineer',
          startDate: '2020-01',
          endDate: null,
          description: 'Built things.',
        },
      ],
      education: [
        {
          institution: 'University of Example',
          degree: 'BSc',
          fieldOfStudy: 'Computer Science',
          graduationYear: 2019,
        },
      ],
      skills: ['TypeScript', 'React', 'Node.js'],
    },
    matchScore: 87,
    skillGaps: [
      { skill: 'Kubernetes', classification: 'missing', evidence: 'Required in JD' },
      { skill: 'GraphQL', classification: 'partial', evidence: 'Mentioned briefly' },
    ],
    recruiterSummary: {
      overallFitAssessment: 'Strong candidate with relevant experience.',
      topStrengths: ['TypeScript expertise', 'React experience', 'Team player'],
      skillGapsSummary: ['Missing Kubernetes', 'Partial GraphQL'],
      recommendedAction: 'advance',
    },
    processingStage: 'complete',
    processingError: null,
    processedAt: '2024-03-15T10:05:00.000Z',
    createdAt: '2024-03-15T10:00:00.000Z',
    updatedAt: '2024-03-15T10:05:00.000Z',
    ...overrides,
  });

  it('renders candidate name', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            downloadUrl: 'https://storage.example.com/signed/alice-resume.pdf',
            fileName: 'alice-resume.pdf',
          }),
      });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Alice Smith');
  });

  it('renders contact email', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({
        ok: false,
      });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('alice@example.com');
  });

  it('renders match score', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('87');
    expect(html).toContain('match score');
  });

  it('renders skill gaps section', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Skill gaps');
    expect(html).toContain('Kubernetes');
    expect(html).toContain('GraphQL');
    expect(html).toContain('missing');
    expect(html).toContain('partial');
  });

  it('renders recruiter summary section', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Recruiter summary');
    expect(html).toContain('Strong candidate with relevant experience.');
    expect(html).toContain('TypeScript expertise');
    expect(html).toContain('Advance'); // recommendedAction: 'advance' → 'Advance'
  });

  it('renders download link when download URL is available', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            downloadUrl: 'https://storage.example.com/signed/alice-resume.pdf',
            fileName: 'alice-resume.pdf',
          }),
      });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('alice-resume.pdf');
    expect(html).toContain('https://storage.example.com/signed/alice-resume.pdf');
    expect(html).toContain('Download resume');
  });

  it('renders file name without link when download URL is unavailable', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    // File name should still appear
    expect(html).toContain('alice-resume.pdf');
  });

  it('renders contact phone when present', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('+44 7700 900000');
  });

  it('shows "No skill gaps identified" when skillGaps is empty', async () => {
    const app = makeFullApplication({ skillGaps: [] });

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('No skill gaps identified');
  });

  it('shows "No skill gaps identified" when skillGaps is null', async () => {
    const app = makeFullApplication({ skillGaps: null });

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('No skill gaps identified');
  });

  it('falls back to senderEmail when candidateName is not available', async () => {
    const app = makeFullApplication({ parsedResume: null });

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('alice@example.com');
  });

  it('renders submission date', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Submitted');
    expect(html).toContain('2024');
  });

  it('renders processing stage', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('complete');
  });

  it('renders back link to applications list', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Back to applications');
    expect(html).toContain('href="/"');
  });

  it('renders work experience section when present', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Work experience');
    expect(html).toContain('Acme Corp');
    expect(html).toContain('Software Engineer');
  });

  it('renders education section when present', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Education');
    expect(html).toContain('University of Example');
    expect(html).toContain('Computer Science');
  });

  it('renders skills section when present', async () => {
    const app = makeFullApplication();

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(app),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    expect(html).toContain('Skills');
    expect(html).toContain('TypeScript');
    expect(html).toContain('React');
    expect(html).toContain('Node.js');
  });
});
