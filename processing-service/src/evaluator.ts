import { z } from 'zod';
import type { LLMClient } from './llm/index.js';
import { generateEmbedding } from './embedding-generator.js';
import { SemanticMatcher } from './semantic-matcher.js';
import type { ParsedResume, EvaluationResult, EvaluationError } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Zod schema for validating the LLM's structured output
// ---------------------------------------------------------------------------

const SkillGapSchema = z.object({
  skill: z.string().min(1),
  classification: z.enum(['missing', 'partial']),
  evidence: z.string().optional(),
});

const RecruiterSummarySchema = z.object({
  overallFitAssessment: z.string().min(1),
  topStrengths: z
    .tuple([z.string().min(1), z.string().min(1), z.string().min(1)]),
  skillGapsSummary: z.array(z.string()),
  recommendedAction: z.enum(['advance', 'hold', 'reject']),
});

const EvaluationResultSchema = z.object({
  matchScore: z.number().min(0).max(100),
  skillGaps: z.array(SkillGapSchema),
  recruiterSummary: RecruiterSummarySchema,
  evaluatedAt: z.string().min(1),
});

// ---------------------------------------------------------------------------
// JSON Schema passed to the LLM as structured output format
// ---------------------------------------------------------------------------

const EVALUATION_JSON_SCHEMA = {
  type: 'object',
  properties: {
    matchScore: {
      type: 'number',
      description: 'Overall match score between 0 and 100',
    },
    skillGaps: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          skill: { type: 'string' },
          classification: { type: 'string', enum: ['missing', 'partial'] },
          evidence: { type: 'string' },
        },
        required: ['skill', 'classification'],
      },
    },
    recruiterSummary: {
      type: 'object',
      properties: {
        overallFitAssessment: { type: 'string' },
        topStrengths: {
          type: 'array',
          items: { type: 'string' },
          minItems: 3,
          maxItems: 3,
        },
        skillGapsSummary: {
          type: 'array',
          items: { type: 'string' },
        },
        recommendedAction: {
          type: 'string',
          enum: ['advance', 'hold', 'reject'],
        },
      },
      required: [
        'overallFitAssessment',
        'topStrengths',
        'skillGapsSummary',
        'recommendedAction',
      ],
    },
    evaluatedAt: { type: 'string' },
  },
  required: ['matchScore', 'skillGaps', 'recruiterSummary', 'evaluatedAt'],
} as const;

// ---------------------------------------------------------------------------
// Helper: build a plain-text representation of a ParsedResume for embedding
// ---------------------------------------------------------------------------

function resumeToText(resume: ParsedResume): string {
  const lines: string[] = [];

  lines.push(`Candidate: ${resume.candidateName}`);
  lines.push(`Email: ${resume.contactEmail}`);
  if (resume.contactPhone) {
    lines.push(`Phone: ${resume.contactPhone}`);
  }

  if (resume.skills.length > 0) {
    lines.push(`\nSkills: ${resume.skills.join(', ')}`);
  }

  if (resume.workExperience.length > 0) {
    lines.push('\nWork Experience:');
    for (const exp of resume.workExperience) {
      const end = exp.endDate ?? 'Present';
      lines.push(`  ${exp.title} at ${exp.employer} (${exp.startDate} – ${end})`);
      if (exp.description) {
        lines.push(`    ${exp.description}`);
      }
    }
  }

  if (resume.education.length > 0) {
    lines.push('\nEducation:');
    for (const edu of resume.education) {
      const year = edu.graduationYear ? ` (${edu.graduationYear})` : '';
      lines.push(`  ${edu.degree} in ${edu.fieldOfStudy} – ${edu.institution}${year}`);
    }
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Helper: build the LLM system prompt with RAG context
// ---------------------------------------------------------------------------

function buildSystemPrompt(jdChunks: Array<{ chunk_text: string }>): string {
  const chunksText = jdChunks
    .map((c, i) => `[JD Chunk ${i + 1}]\n${c.chunk_text}`)
    .join('\n\n');

  return `You are an expert technical recruiter evaluating a candidate's resume against a job description.

You have been provided with the most relevant excerpts from the job description (retrieved via semantic search):

${chunksText}

Your task is to:
1. Compute a match score (0–100) reflecting how well the candidate's background aligns with the job requirements.
2. Identify skill gaps — required skills from the job description that are absent or insufficiently demonstrated in the resume.
3. Generate a structured recruiter summary with an overall fit assessment, the candidate's top 3 strengths relative to the role, a summary of skill gaps, and a recommended next action.

Respond ONLY with a valid JSON object conforming to the provided schema. Do not include any explanation outside the JSON.`;
}

// ---------------------------------------------------------------------------
// Helper: build the LLM user prompt with the resume content
// ---------------------------------------------------------------------------

function buildUserPrompt(resume: ParsedResume): string {
  return `Please evaluate the following candidate resume:\n\n${resumeToText(resume)}\n\nProvide the evaluation as a JSON object with the current UTC timestamp in the evaluatedAt field (ISO 8601 format).`;
}

// ---------------------------------------------------------------------------
// Evaluator class
// ---------------------------------------------------------------------------

const MAX_ATTEMPTS = 3;

export class Evaluator {
  private readonly llmClient: LLMClient;
  private readonly semanticMatcher: SemanticMatcher;

  constructor(llmClient: LLMClient, semanticMatcher: SemanticMatcher) {
    this.llmClient = llmClient;
    this.semanticMatcher = semanticMatcher;
  }

  /**
   * Evaluates a parsed resume against a job description using RAG-grounded LLM inference.
   *
   * Flow:
   *  1. Embed the resume text.
   *  2. Retrieve top-5 JD chunks via SemanticMatcher.
   *  3. Build system prompt injecting retrieved chunks as grounding context.
   *  4. Call LLM with EvaluationResult JSON schema as structured output.
   *  5. Validate response with Zod; retry up to 2 additional times on schema failure.
   *  6. Return EvaluationResult or EvaluationError.
   */
  async evaluate(
    resume: ParsedResume,
    jobDescriptionId: string,
  ): Promise<EvaluationResult | EvaluationError> {
    // Step 1: Embed the resume text
    let resumeEmbedding: number[];
    try {
      resumeEmbedding = await generateEmbedding(resumeToText(resume), this.llmClient);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      return {
        applicationId: jobDescriptionId,
        errorType: 'EMBEDDING_FAILURE',
        description: `Failed to generate resume embedding: ${description}`,
        attemptCount: 0,
      } satisfies EvaluationError;
    }

    // Step 2: Retrieve top-5 JD chunks
    let jdChunks: Array<{ chunk_text: string }>;
    try {
      jdChunks = await this.semanticMatcher.findTopKChunks(resumeEmbedding, jobDescriptionId, 5);
    } catch (err) {
      const description = err instanceof Error ? err.message : String(err);
      return {
        applicationId: jobDescriptionId,
        errorType: 'EMBEDDING_FAILURE',
        description: `Failed to retrieve JD chunks: ${description}`,
        attemptCount: 0,
      } satisfies EvaluationError;
    }

    // Step 3 & 4: Build prompts and call LLM with retry on schema failure
    const systemPrompt = buildSystemPrompt(jdChunks);
    const userPrompt = buildUserPrompt(resume);

    let lastValidationError: string | undefined;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      let rawResponse: unknown;

      try {
        rawResponse = await this.llmClient.complete<unknown>(
          { system: systemPrompt, user: userPrompt },
          EVALUATION_JSON_SCHEMA,
        );
      } catch (err) {
        const description = err instanceof Error ? err.message : String(err);
        // LLM call itself failed — treat as schema compliance failure and retry
        lastValidationError = `LLM call failed: ${description}`;
        continue;
      }

      // Step 5: Validate response against Zod schema
      const parseResult = EvaluationResultSchema.safeParse(rawResponse);

      if (parseResult.success) {
        return parseResult.data as EvaluationResult;
      }

      lastValidationError = parseResult.error.message;
    }

    // All attempts exhausted
    return {
      applicationId: jobDescriptionId,
      errorType: 'SCHEMA_COMPLIANCE_FAILURE',
      description: `LLM response failed schema validation after ${MAX_ATTEMPTS} attempts. Last error: ${lastValidationError ?? 'unknown'}`,
      attemptCount: MAX_ATTEMPTS,
    } satisfies EvaluationError;
  }
}
