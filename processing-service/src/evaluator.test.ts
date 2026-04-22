/**
 * Unit Tests for Evaluator
 *
 * Tests known resume/JD pairs with expected skill gaps and edge cases.
 *
 * Validates: Requirements 4.1, 4.3
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Evaluator } from './evaluator.js';
import { SemanticMatcher } from './semantic-matcher.js';
import type { LLMClient } from './llm/types.js';
import type { ParsedResume, EvaluationResult, EvaluationError } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/**
 * A senior full-stack engineer resume with strong TypeScript, React, Node.js skills.
 */
const seniorEngineerResume: ParsedResume = {
  candidateName: 'Alice Johnson',
  contactEmail: 'alice@example.com',
  contactPhone: '+1-555-0100',
  workExperience: [
    {
      employer: 'TechCorp Inc.',
      title: 'Senior Software Engineer',
      startDate: '2019-03',
      endDate: null,
      description:
        'Led development of React/TypeScript frontend. Built Node.js microservices. Managed PostgreSQL databases.',
    },
    {
      employer: 'StartupXYZ',
      title: 'Software Engineer',
      startDate: '2016-06',
      endDate: '2019-02',
      description: 'Developed REST APIs in Node.js. Worked with MongoDB and Redis.',
    },
  ],
  education: [
    {
      institution: 'State University',
      degree: 'Bachelor of Science',
      fieldOfStudy: 'Computer Science',
      graduationYear: 2016,
    },
  ],
  skills: ['TypeScript', 'React', 'Node.js', 'PostgreSQL', 'Docker', 'AWS'],
};

/**
 * A junior developer resume missing several required skills.
 */
const juniorDeveloperResume: ParsedResume = {
  candidateName: 'Bob Smith',
  contactEmail: 'bob@example.com',
  contactPhone: null,
  workExperience: [
    {
      employer: 'Local Agency',
      title: 'Junior Developer',
      startDate: '2022-01',
      endDate: null,
      description: 'Built simple HTML/CSS websites. Some JavaScript experience.',
    },
  ],
  education: [
    {
      institution: 'Community College',
      degree: 'Associate Degree',
      fieldOfStudy: 'Information Technology',
      graduationYear: 2021,
    },
  ],
  skills: ['HTML', 'CSS', 'JavaScript'],
};

/**
 * A resume with no skills listed (edge case).
 */
const noSkillsResume: ParsedResume = {
  candidateName: 'Carol White',
  contactEmail: 'carol@example.com',
  contactPhone: null,
  workExperience: [],
  education: [
    {
      institution: 'Online University',
      degree: 'Bachelor of Arts',
      fieldOfStudy: 'Business Administration',
      graduationYear: 2020,
    },
  ],
  skills: [],
};

// ---------------------------------------------------------------------------
// Mock factory helpers
// ---------------------------------------------------------------------------

/**
 * Creates a mock SemanticMatcher that returns the given JD chunks.
 */
function makeMockSemanticMatcher(
  chunks: Array<{ chunk_text: string }> = [],
): SemanticMatcher {
  const mockSupabase = {
    rpc: vi.fn().mockResolvedValue({
      data: chunks.map((c, i) => ({
        id: `chunk-${i}`,
        job_description_id: 'jd-test',
        chunk_index: i,
        chunk_text: c.chunk_text,
        similarity: 0.9 - i * 0.05,
      })),
      error: null,
    }),
  };
  return new SemanticMatcher(mockSupabase);
}

/**
 * Creates a mock LLM client that returns the given evaluation result.
 */
function makeMockLLMClient(evalResult: EvaluationResult): LLMClient {
  return {
    complete: vi.fn().mockResolvedValue(evalResult),
    embed: vi.fn().mockResolvedValue(new Array(1536).fill(0.1)),
  };
}

/**
 * Creates a mock LLM client that always returns an invalid schema response.
 */
function makeMockLLMClientAlwaysInvalid(): LLMClient {
  return {
    complete: vi.fn().mockResolvedValue({ bad: 'data' }),
    embed: vi.fn().mockResolvedValue(new Array(1536).fill(0.1)),
  };
}

// ---------------------------------------------------------------------------
// JD chunks for a typical full-stack engineering role
// ---------------------------------------------------------------------------

const fullStackJDChunks = [
  {
    chunk_text:
      'Required skills: TypeScript (3+ years), React (2+ years), Node.js (3+ years), PostgreSQL.',
  },
  {
    chunk_text:
      'Must have experience with Docker and container orchestration. AWS or GCP cloud experience required.',
  },
  {
    chunk_text:
      'Nice to have: Kubernetes, GraphQL, Redis. Strong communication and leadership skills expected.',
  },
];

// ---------------------------------------------------------------------------
// Unit Tests
// ---------------------------------------------------------------------------

describe('Evaluator', () => {
  const jobDescriptionId = 'jd-fullstack-001';

  // -------------------------------------------------------------------------
  // Test: Senior engineer with matching skills → low skill gaps
  // -------------------------------------------------------------------------
  it('returns low skill gaps for a senior engineer matching the JD', async () => {
    // Requirements 4.1: Evaluator produces a Skill Gap list
    const expectedResult: EvaluationResult = {
      matchScore: 92,
      skillGaps: [
        { skill: 'Kubernetes', classification: 'missing' },
      ],
      recruiterSummary: {
        overallFitAssessment: 'Excellent match. Strong TypeScript and React background.',
        topStrengths: ['TypeScript expertise', 'React proficiency', 'Node.js experience'],
        skillGapsSummary: ['Missing Kubernetes experience'],
        recommendedAction: 'advance',
      },
      evaluatedAt: new Date().toISOString(),
    };

    const llmClient = makeMockLLMClient(expectedResult);
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

    expect('errorType' in result).toBe(false);
    const evalResult = result as EvaluationResult;

    expect(evalResult.matchScore).toBe(92);
    expect(evalResult.skillGaps).toHaveLength(1);
    expect(evalResult.skillGaps[0].skill).toBe('Kubernetes');
    expect(evalResult.skillGaps[0].classification).toBe('missing');
    expect(evalResult.recruiterSummary.recommendedAction).toBe('advance');
  });

  // -------------------------------------------------------------------------
  // Test: Junior developer with missing skills → multiple skill gaps
  // -------------------------------------------------------------------------
  it('returns multiple skill gaps for a junior developer missing required skills', async () => {
    // Requirements 4.1: Evaluator identifies each required skill absent in the resume
    const expectedResult: EvaluationResult = {
      matchScore: 28,
      skillGaps: [
        { skill: 'TypeScript', classification: 'missing', evidence: 'TypeScript (3+ years) required' },
        { skill: 'React', classification: 'missing', evidence: 'React (2+ years) required' },
        { skill: 'Node.js', classification: 'missing', evidence: 'Node.js (3+ years) required' },
        { skill: 'PostgreSQL', classification: 'missing' },
        { skill: 'Docker', classification: 'missing' },
      ],
      recruiterSummary: {
        overallFitAssessment: 'Candidate lacks most required technical skills for this role.',
        topStrengths: ['Basic web development', 'Willingness to learn', 'Education background'],
        skillGapsSummary: [
          'Missing TypeScript, React, Node.js, PostgreSQL, Docker',
        ],
        recommendedAction: 'reject',
      },
      evaluatedAt: new Date().toISOString(),
    };

    const llmClient = makeMockLLMClient(expectedResult);
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(juniorDeveloperResume, jobDescriptionId);

    expect('errorType' in result).toBe(false);
    const evalResult = result as EvaluationResult;

    expect(evalResult.matchScore).toBe(28);
    expect(evalResult.skillGaps).toHaveLength(5);

    // All classifications must be valid enum values
    for (const gap of evalResult.skillGaps) {
      expect(['missing', 'partial']).toContain(gap.classification);
    }

    expect(evalResult.recruiterSummary.recommendedAction).toBe('reject');
  });

  // -------------------------------------------------------------------------
  // Test: Partial skill match → "partial" classification
  // -------------------------------------------------------------------------
  it('classifies skills as "partial" when mentioned but below required proficiency', async () => {
    // Requirements 4.2: Evaluator classifies gaps as "missing" or "partial"
    const expectedResult: EvaluationResult = {
      matchScore: 55,
      skillGaps: [
        {
          skill: 'TypeScript',
          classification: 'partial',
          evidence: 'TypeScript (3+ years) required; candidate has 1 year',
        },
        { skill: 'Docker', classification: 'missing' },
      ],
      recruiterSummary: {
        overallFitAssessment: 'Moderate match. Some skills present but below required level.',
        topStrengths: ['JavaScript foundation', 'React basics', 'Node.js familiarity'],
        skillGapsSummary: ['TypeScript below required level', 'No Docker experience'],
        recommendedAction: 'hold',
      },
      evaluatedAt: new Date().toISOString(),
    };

    const llmClient = makeMockLLMClient(expectedResult);
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(juniorDeveloperResume, jobDescriptionId);

    expect('errorType' in result).toBe(false);
    const evalResult = result as EvaluationResult;

    const partialGaps = evalResult.skillGaps.filter((g) => g.classification === 'partial');
    const missingGaps = evalResult.skillGaps.filter((g) => g.classification === 'missing');

    expect(partialGaps).toHaveLength(1);
    expect(partialGaps[0].skill).toBe('TypeScript');
    expect(missingGaps).toHaveLength(1);
    expect(missingGaps[0].skill).toBe('Docker');
  });

  // -------------------------------------------------------------------------
  // Test: Empty JD skill requirements → empty skill gap list
  // -------------------------------------------------------------------------
  it('returns empty skill gap list when JD has no explicit skill requirements', async () => {
    // Requirements 4.3: When JD contains no explicit skill requirements,
    // Evaluator returns empty Skill Gap list with a note
    const expectedResult: EvaluationResult = {
      matchScore: 60,
      skillGaps: [],
      recruiterSummary: {
        overallFitAssessment:
          'No specific skill requirements found in the job description. General assessment provided.',
        topStrengths: ['Professional experience', 'Educational background', 'Communication skills'],
        skillGapsSummary: [],
        recommendedAction: 'hold',
      },
      evaluatedAt: new Date().toISOString(),
    };

    // JD chunks with no explicit skill requirements
    const noSkillsJDChunks = [
      { chunk_text: 'We are looking for a motivated individual to join our team.' },
      { chunk_text: 'The role involves working with various stakeholders and managing projects.' },
    ];

    const llmClient = makeMockLLMClient(expectedResult);
    const semanticMatcher = makeMockSemanticMatcher(noSkillsJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(noSkillsResume, 'jd-no-skills-001');

    expect('errorType' in result).toBe(false);
    const evalResult = result as EvaluationResult;

    // Empty skill gap list
    expect(evalResult.skillGaps).toHaveLength(0);
    expect(Array.isArray(evalResult.skillGaps)).toBe(true);

    // Summary should note no skill requirements found
    expect(evalResult.recruiterSummary.overallFitAssessment).toContain('No specific skill');
  });

  // -------------------------------------------------------------------------
  // Test: LLM schema failure → EvaluationError with SCHEMA_COMPLIANCE_FAILURE
  // -------------------------------------------------------------------------
  it('returns EvaluationError with SCHEMA_COMPLIANCE_FAILURE after 3 failed LLM attempts', async () => {
    // Requirements 5.3: Retry up to 2 additional times before recording failure
    const llmClient = makeMockLLMClientAlwaysInvalid();
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

    expect('errorType' in result).toBe(true);
    const evalError = result as EvaluationError;

    expect(evalError.errorType).toBe('SCHEMA_COMPLIANCE_FAILURE');
    expect(evalError.attemptCount).toBe(3);
    expect(evalError.description).toContain('3 attempts');
    expect(evalError.applicationId).toBe(jobDescriptionId);

    // Exactly 3 LLM calls made
    expect(llmClient.complete).toHaveBeenCalledTimes(3);
  });

  // -------------------------------------------------------------------------
  // Test: Embedding failure → EvaluationError with EMBEDDING_FAILURE
  // -------------------------------------------------------------------------
  it('returns EvaluationError with EMBEDDING_FAILURE when embedding generation fails', async () => {
    const llmClient: LLMClient = {
      complete: vi.fn(),
      embed: vi.fn().mockRejectedValue(new Error('Embedding API unavailable')),
    };
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

    expect('errorType' in result).toBe(true);
    const evalError = result as EvaluationError;

    expect(evalError.errorType).toBe('EMBEDDING_FAILURE');
    expect(evalError.description).toContain('Embedding API unavailable');

    // LLM complete() should never be called if embedding fails
    expect(llmClient.complete).not.toHaveBeenCalled();
  });

  // -------------------------------------------------------------------------
  // Test: SemanticMatcher failure → EvaluationError with EMBEDDING_FAILURE
  // -------------------------------------------------------------------------
  it('returns EvaluationError with EMBEDDING_FAILURE when JD chunk retrieval fails', async () => {
    const llmClient: LLMClient = {
      complete: vi.fn(),
      embed: vi.fn().mockResolvedValue(new Array(1536).fill(0.1)),
    };

    // Mock SemanticMatcher to throw
    const failingSupabase = {
      rpc: vi.fn().mockResolvedValue({
        data: null,
        error: { message: 'pgvector query failed' },
      }),
    };
    const semanticMatcher = new SemanticMatcher(failingSupabase);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

    expect('errorType' in result).toBe(true);
    const evalError = result as EvaluationError;

    expect(evalError.errorType).toBe('EMBEDDING_FAILURE');
    expect(evalError.description).toContain('pgvector query failed');
  });

  // -------------------------------------------------------------------------
  // Test: matchScore is always a number in [0, 100]
  // -------------------------------------------------------------------------
  it('returns matchScore within [0, 100] for various resume/JD combinations', async () => {
    // Requirements 3.1: matchScore between 0 and 100
    const testCases: Array<{ resume: ParsedResume; score: number }> = [
      { resume: seniorEngineerResume, score: 95 },
      { resume: juniorDeveloperResume, score: 15 },
      { resume: noSkillsResume, score: 0 },
    ];

    for (const { resume, score } of testCases) {
      const evalResult: EvaluationResult = {
        matchScore: score,
        skillGaps: [],
        recruiterSummary: {
          overallFitAssessment: 'Test assessment.',
          topStrengths: ['Strength 1', 'Strength 2', 'Strength 3'],
          skillGapsSummary: [],
          recommendedAction: 'hold',
        },
        evaluatedAt: new Date().toISOString(),
      };

      const llmClient = makeMockLLMClient(evalResult);
      const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
      const evaluator = new Evaluator(llmClient, semanticMatcher);

      const result = await evaluator.evaluate(resume, jobDescriptionId);

      expect('errorType' in result).toBe(false);
      const res = result as EvaluationResult;
      expect(res.matchScore).toBeGreaterThanOrEqual(0);
      expect(res.matchScore).toBeLessThanOrEqual(100);
    }
  });

  // -------------------------------------------------------------------------
  // Test: recruiterSummary has exactly 3 topStrengths
  // -------------------------------------------------------------------------
  it('recruiterSummary always has exactly 3 topStrengths', async () => {
    // Requirements 5.1: top three strengths relative to the Job Description
    const evalResult: EvaluationResult = {
      matchScore: 70,
      skillGaps: [],
      recruiterSummary: {
        overallFitAssessment: 'Good candidate.',
        topStrengths: ['TypeScript', 'React', 'Node.js'],
        skillGapsSummary: [],
        recommendedAction: 'advance',
      },
      evaluatedAt: new Date().toISOString(),
    };

    const llmClient = makeMockLLMClient(evalResult);
    const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
    const evaluator = new Evaluator(llmClient, semanticMatcher);

    const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

    expect('errorType' in result).toBe(false);
    const res = result as EvaluationResult;

    expect(res.recruiterSummary.topStrengths).toHaveLength(3);
    for (const strength of res.recruiterSummary.topStrengths) {
      expect(typeof strength).toBe('string');
      expect(strength.length).toBeGreaterThan(0);
    }
  });

  // -------------------------------------------------------------------------
  // Test: recommendedAction is always a valid enum value
  // -------------------------------------------------------------------------
  it('recommendedAction is always one of "advance", "hold", or "reject"', async () => {
    // Requirements 5.1: recommended next action (advance, hold, or reject)
    const actions: Array<'advance' | 'hold' | 'reject'> = ['advance', 'hold', 'reject'];

    for (const action of actions) {
      const evalResult: EvaluationResult = {
        matchScore: 50,
        skillGaps: [],
        recruiterSummary: {
          overallFitAssessment: 'Assessment.',
          topStrengths: ['A', 'B', 'C'],
          skillGapsSummary: [],
          recommendedAction: action,
        },
        evaluatedAt: new Date().toISOString(),
      };

      const llmClient = makeMockLLMClient(evalResult);
      const semanticMatcher = makeMockSemanticMatcher(fullStackJDChunks);
      const evaluator = new Evaluator(llmClient, semanticMatcher);

      const result = await evaluator.evaluate(seniorEngineerResume, jobDescriptionId);

      expect('errorType' in result).toBe(false);
      const res = result as EvaluationResult;
      expect(['advance', 'hold', 'reject']).toContain(res.recruiterSummary.recommendedAction);
    }
  });
});
