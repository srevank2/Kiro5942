/**
 * ApplicationDetailPage  —  /applications/[id]
 *
 * Server Component. Fetches the full Application Record and renders:
 *   - Candidate name, contact details, match score
 *   - Skill gap list
 *   - Recruiter summary
 *   - Download link (signed URL from /api/applications/[id]/download)
 *   - Inline status update dropdown
 *
 * Requirements: 7.2
 */

import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ApplicationRecord, SkillGap } from '@ai-recruitment/shared';
import { StatusBadge } from '../../components/StatusBadge';
import { StatusDropdown } from '../../components/StatusDropdown';

// ---------------------------------------------------------------------------
// Data fetching
// ---------------------------------------------------------------------------

async function fetchApplication(id: string): Promise<ApplicationRecord | null> {
  const baseUrl =
    process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';

  const res = await fetch(`${baseUrl}/api/applications/${id}`, {
    cache: 'no-store',
  });

  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Failed to fetch application: ${res.status}`);

  return res.json() as Promise<ApplicationRecord>;
}

async function fetchDownloadUrl(
  id: string,
): Promise<{ downloadUrl: string; fileName: string } | null> {
  const baseUrl =
    process.env['NEXT_PUBLIC_APP_URL'] ?? 'http://localhost:3000';

  const res = await fetch(`${baseUrl}/api/applications/${id}/download`, {
    cache: 'no-store',
  });

  if (!res.ok) return null;

  return res.json() as Promise<{ downloadUrl: string; fileName: string }>;
}

// ---------------------------------------------------------------------------
// Helpers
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
// Page Component
// ---------------------------------------------------------------------------

export default async function ApplicationDetailPage({
  params,
}: {
  params: { id: string };
}) {
  const { id } = params;

  let application: ApplicationRecord | null;
  try {
    application = await fetchApplication(id);
  } catch {
    application = null;
  }

  if (!application) {
    notFound();
  }

  const downloadData = await fetchDownloadUrl(id).catch(() => null);

  const { parsedResume, matchScore, skillGaps, recruiterSummary } = application;

  return (
    <main
      style={{ padding: '1.5rem', fontFamily: 'system-ui, sans-serif', maxWidth: '900px', margin: '0 auto' }}
    >
      {/* ── Back link ──────────────────────────────────────────────────────── */}
      <Link
        href="/"
        style={{ fontSize: '0.875rem', color: '#2563eb', textDecoration: 'none', display: 'inline-block', marginBottom: '1.25rem' }}
      >
        ← Back to applications
      </Link>

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          flexWrap: 'wrap',
          gap: '1rem',
          marginBottom: '1.5rem',
        }}
      >
        <div>
          <h1 style={{ fontSize: '1.5rem', fontWeight: 700, margin: '0 0 0.25rem' }}>
            {parsedResume?.candidateName ?? application.senderEmail}
          </h1>
          <p style={{ margin: 0, color: '#6b7280', fontSize: '0.875rem' }}>
            Submitted {formatDate(application.receivedAt)}
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
          {/* Match score */}
          {matchScore !== null && (
            <div style={{ textAlign: 'center' }}>
              <div
                style={{
                  fontSize: '2rem',
                  fontWeight: 800,
                  color: matchScore >= 75 ? '#15803d' : matchScore >= 50 ? '#854d0e' : '#b91c1c',
                  lineHeight: 1,
                }}
                aria-label={`Match score: ${Math.round(matchScore)} out of 100`}
              >
                {Math.round(matchScore)}
              </div>
              <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '0.125rem' }}>
                match score
              </div>
            </div>
          )}

          {/* Status dropdown */}
          <div>
            <div style={{ fontSize: '0.75rem', fontWeight: 600, color: '#374151', marginBottom: '0.25rem' }}>
              Status
            </div>
            <StatusDropdown
              applicationId={application.id}
              currentStatus={application.status}
            />
          </div>
        </div>
      </div>

      {/* ── Contact details ─────────────────────────────────────────────────── */}
      <Section title="Contact details">
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '0.375rem 1rem', margin: 0 }}>
          <dt style={dtStyle}>Email</dt>
          <dd style={ddStyle}>
            <a href={`mailto:${parsedResume?.contactEmail ?? application.senderEmail}`} style={{ color: '#2563eb' }}>
              {parsedResume?.contactEmail ?? application.senderEmail}
            </a>
          </dd>
          {parsedResume?.contactPhone && (
            <>
              <dt style={dtStyle}>Phone</dt>
              <dd style={ddStyle}>{parsedResume.contactPhone}</dd>
            </>
          )}
          <dt style={dtStyle}>File</dt>
          <dd style={ddStyle}>
            {downloadData ? (
              <a
                href={downloadData.downloadUrl}
                download={downloadData.fileName}
                style={{ color: '#2563eb', textDecoration: 'none' }}
                aria-label={`Download resume: ${application.fileName}`}
              >
                {application.fileName} ↓
              </a>
            ) : (
              <span style={{ color: '#6b7280' }}>{application.fileName}</span>
            )}
          </dd>
        </dl>
      </Section>

      {/* ── Recruiter summary ───────────────────────────────────────────────── */}
      {recruiterSummary && (
        <Section title="Recruiter summary">
          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: '#374151', margin: '0 0 0.375rem' }}>
              Overall fit
            </h3>
            <p style={{ margin: 0, color: '#111827', lineHeight: 1.6 }}>
              {recruiterSummary.overallFitAssessment}
            </p>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: '#374151', margin: '0 0 0.375rem' }}>
              Top strengths
            </h3>
            <ol style={{ margin: 0, paddingLeft: '1.25rem', color: '#111827', lineHeight: 1.8 }}>
              {recruiterSummary.topStrengths.map((s, i) => (
                <li key={i}>{s}</li>
              ))}
            </ol>
          </div>

          <div style={{ marginBottom: '1rem' }}>
            <h3 style={{ fontSize: '0.875rem', fontWeight: 600, color: '#374151', margin: '0 0 0.375rem' }}>
              Recommended action
            </h3>
            <RecommendedActionBadge action={recruiterSummary.recommendedAction} />
          </div>
        </Section>
      )}

      {/* ── Skill gaps ──────────────────────────────────────────────────────── */}
      <Section title={`Skill gaps${skillGaps ? ` (${skillGaps.length})` : ''}`}>
        {!skillGaps || skillGaps.length === 0 ? (
          <p style={{ margin: 0, color: '#6b7280', fontSize: '0.875rem' }}>
            No skill gaps identified.
          </p>
        ) : (
          <ul style={{ margin: 0, padding: 0, listStyle: 'none', display: 'flex', flexDirection: 'column', gap: '0.625rem' }}>
            {skillGaps.map((gap, i) => (
              <SkillGapItem key={i} gap={gap} />
            ))}
          </ul>
        )}
      </Section>

      {/* ── Work experience ─────────────────────────────────────────────────── */}
      {parsedResume && parsedResume.workExperience.length > 0 && (
        <Section title="Work experience">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
            {parsedResume.workExperience.map((exp, i) => (
              <div key={i} style={{ borderLeft: '3px solid #e5e7eb', paddingLeft: '0.875rem' }}>
                <div style={{ fontWeight: 600, color: '#111827' }}>{exp.title}</div>
                <div style={{ fontSize: '0.875rem', color: '#374151' }}>{exp.employer}</div>
                <div style={{ fontSize: '0.75rem', color: '#6b7280', marginTop: '0.125rem' }}>
                  {exp.startDate} – {exp.endDate ?? 'Present'}
                </div>
                {exp.description && (
                  <p style={{ margin: '0.375rem 0 0', fontSize: '0.875rem', color: '#374151', lineHeight: 1.5 }}>
                    {exp.description}
                  </p>
                )}
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* ── Education ───────────────────────────────────────────────────────── */}
      {parsedResume && parsedResume.education.length > 0 && (
        <Section title="Education">
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
            {parsedResume.education.map((edu, i) => (
              <div key={i}>
                <div style={{ fontWeight: 600, color: '#111827' }}>
                  {edu.degree} in {edu.fieldOfStudy}
                </div>
                <div style={{ fontSize: '0.875rem', color: '#374151' }}>
                  {edu.institution}
                  {edu.graduationYear ? ` · ${edu.graduationYear}` : ''}
                </div>
              </div>
            ))}
          </div>
        </Section>
      )}

      {/* ── Skills ──────────────────────────────────────────────────────────── */}
      {parsedResume && parsedResume.skills.length > 0 && (
        <Section title="Skills">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.5rem' }}>
            {parsedResume.skills.map((skill, i) => (
              <span
                key={i}
                style={{
                  padding: '0.25rem 0.625rem',
                  backgroundColor: '#f3f4f6',
                  borderRadius: '9999px',
                  fontSize: '0.8125rem',
                  color: '#374151',
                }}
              >
                {skill}
              </span>
            ))}
          </div>
        </Section>
      )}

      {/* ── Processing metadata ─────────────────────────────────────────────── */}
      <Section title="Processing details">
        <dl style={{ display: 'grid', gridTemplateColumns: 'max-content 1fr', gap: '0.375rem 1rem', margin: 0 }}>
          <dt style={dtStyle}>Stage</dt>
          <dd style={ddStyle}>{application.processingStage}</dd>
          {application.processedAt && (
            <>
              <dt style={dtStyle}>Processed at</dt>
              <dd style={ddStyle}>{formatDateTime(application.processedAt)}</dd>
            </>
          )}
          {application.processingError && (
            <>
              <dt style={dtStyle}>Error</dt>
              <dd style={{ ...ddStyle, color: '#dc2626' }}>
                {application.processingError.description}
              </dd>
            </>
          )}
        </dl>
      </Section>
    </main>
  );
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section
      style={{
        marginBottom: '1.5rem',
        padding: '1.25rem',
        border: '1px solid #e5e7eb',
        borderRadius: '8px',
        backgroundColor: '#fff',
      }}
    >
      <h2
        style={{
          fontSize: '1rem',
          fontWeight: 700,
          color: '#111827',
          margin: '0 0 0.875rem',
          paddingBottom: '0.625rem',
          borderBottom: '1px solid #f3f4f6',
        }}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function SkillGapItem({ gap }: { gap: SkillGap }) {
  const isMissing = gap.classification === 'missing';
  return (
    <li
      style={{
        display: 'flex',
        alignItems: 'flex-start',
        gap: '0.625rem',
        padding: '0.625rem',
        backgroundColor: isMissing ? '#fef2f2' : '#fef9c3',
        borderRadius: '6px',
        border: `1px solid ${isMissing ? '#fecaca' : '#fde68a'}`,
      }}
    >
      <span
        style={{
          flexShrink: 0,
          padding: '0.125rem 0.5rem',
          borderRadius: '9999px',
          fontSize: '0.6875rem',
          fontWeight: 700,
          backgroundColor: isMissing ? '#fee2e2' : '#fef3c7',
          color: isMissing ? '#b91c1c' : '#92400e',
          textTransform: 'uppercase',
          letterSpacing: '0.05em',
        }}
        aria-label={`Classification: ${gap.classification}`}
      >
        {gap.classification}
      </span>
      <div>
        <div style={{ fontWeight: 600, color: '#111827', fontSize: '0.875rem' }}>
          {gap.skill}
        </div>
        {gap.evidence && (
          <div style={{ fontSize: '0.8125rem', color: '#6b7280', marginTop: '0.125rem', fontStyle: 'italic' }}>
            &ldquo;{gap.evidence}&rdquo;
          </div>
        )}
      </div>
    </li>
  );
}

function RecommendedActionBadge({
  action,
}: {
  action: 'advance' | 'hold' | 'reject';
}) {
  const styles = {
    advance: { bg: '#dcfce7', color: '#15803d', label: 'Advance' },
    hold: { bg: '#fef9c3', color: '#854d0e', label: 'Hold' },
    reject: { bg: '#fee2e2', color: '#b91c1c', label: 'Reject' },
  };
  const s = styles[action];
  return (
    <span
      style={{
        display: 'inline-block',
        padding: '0.3rem 0.875rem',
        borderRadius: '9999px',
        fontSize: '0.875rem',
        fontWeight: 700,
        backgroundColor: s.bg,
        color: s.color,
      }}
    >
      {s.label}
    </span>
  );
}

const dtStyle: React.CSSProperties = {
  fontSize: '0.8125rem',
  fontWeight: 600,
  color: '#6b7280',
  paddingTop: '0.125rem',
};

const ddStyle: React.CSSProperties = {
  fontSize: '0.875rem',
  color: '#111827',
  margin: 0,
};
