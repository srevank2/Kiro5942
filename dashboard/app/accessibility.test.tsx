/**
 * Accessibility tests for ApplicationListPage and ApplicationDetailPage
 *
 * Uses axe-core to run automated accessibility checks on the rendered HTML
 * of both pages, asserting no violations are found.
 *
 * Requirements: 7.5
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import axe from 'axe-core';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Run axe-core on a DOM element and return any violations.
 * We configure axe to run in a jsdom environment.
 */
async function runAxe(container: Element) {
  const results = await axe.run(container, {
    // Limit to rules that are reliably testable in jsdom
    runOnly: {
      type: 'tag',
      values: ['wcag2a', 'wcag2aa', 'best-practice'],
    },
  });
  return results.violations;
}

// ---------------------------------------------------------------------------
// Mock data
// ---------------------------------------------------------------------------

const mockApplication = {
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
        description: 'Built scalable systems.',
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
};

const mockApplicationList = {
  data: [mockApplication],
  total: 1,
  page: 1,
  pageSize: 25,
};

// ---------------------------------------------------------------------------
// Accessibility tests: ApplicationListPage
// ---------------------------------------------------------------------------

describe('ApplicationListPage accessibility', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    process.env['NEXT_PUBLIC_APP_URL'] = 'http://localhost:3000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders without accessibility violations when showing a list of applications', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve(mockApplicationList),
    });

    // Import and render the server component to static HTML
    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    // Mount the HTML into a real DOM node for axe to analyse
    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('renders without accessibility violations when the list is empty', async () => {
    mockFetch.mockResolvedValue({
      ok: true,
      json: () => Promise.resolve({ data: [], total: 0, page: 1, pageSize: 25 }),
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('renders without accessibility violations when showing an error state', async () => {
    mockFetch.mockResolvedValue({
      ok: false,
      status: 500,
    });

    const { default: ApplicationListPage } = await import('./page');
    const element = await ApplicationListPage({ searchParams: {} });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });
});

// ---------------------------------------------------------------------------
// Accessibility tests: ApplicationDetailPage
// ---------------------------------------------------------------------------

describe('ApplicationDetailPage accessibility', () => {
  const mockFetch = vi.fn();

  beforeEach(() => {
    vi.stubGlobal('fetch', mockFetch);
    mockFetch.mockReset();
    process.env['NEXT_PUBLIC_APP_URL'] = 'http://localhost:3000';
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('renders without accessibility violations for a fully populated application', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockApplication),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: () =>
          Promise.resolve({
            downloadUrl: 'https://storage.example.com/signed/alice-resume.pdf',
            fileName: 'alice-resume.pdf',
          }),
      });

    const { default: ApplicationDetailPage } = await import('./applications/[id]/page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('renders without accessibility violations when download URL is unavailable', async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(mockApplication),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./applications/[id]/page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('renders without accessibility violations when skill gaps are empty', async () => {
    const appNoGaps = { ...mockApplication, skillGaps: [] };

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(appNoGaps),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./applications/[id]/page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });

  it('renders without accessibility violations when recruiter summary is absent', async () => {
    const appNoSummary = { ...mockApplication, recruiterSummary: null };

    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: () => Promise.resolve(appNoSummary),
      })
      .mockResolvedValueOnce({ ok: false });

    const { default: ApplicationDetailPage } = await import('./applications/[id]/page');
    const element = await ApplicationDetailPage({ params: { id: 'app-001' } });

    const { renderToStaticMarkup } = await import('react-dom/server');
    const html = renderToStaticMarkup(element as React.ReactElement);

    const container = document.createElement('div');
    container.innerHTML = html;
    document.body.appendChild(container);

    try {
      const violations = await runAxe(container);

      if (violations.length > 0) {
        const summary = violations
          .map((v) => `[${v.id}] ${v.description} — ${v.nodes.length} node(s)`)
          .join('\n');
        expect.fail(`Accessibility violations found:\n${summary}`);
      }

      expect(violations).toHaveLength(0);
    } finally {
      document.body.removeChild(container);
    }
  });
});
