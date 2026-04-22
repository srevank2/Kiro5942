/**
 * Property-Based Tests for ResumeParser
 *
 * Feature: ai-recruitment-platform
 * Property 1: parse(print(resume)) ≡ resume
 * Property 2: Malformed/empty buffer → ParseError, no DB insert
 * Property 3: Parser output and print() output both pass JSON schema validation
 *
 * Validates: Requirements 2.4, 2.5 (Property 1)
 * Validates: Requirements 2.2 (Property 2)
 * Validates: Requirements 2.3, 2.4 (Property 3)
 */

import * as fc from 'fast-check';
import { describe, it, expect, vi } from 'vitest';
import { ResumeParser } from './resume-parser.js';
import { TextExtractor } from './text-extractor.js';
import type { LLMClient } from './llm/types.js';
import type { ParsedResume, ParseError } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Arbitraries
// ---------------------------------------------------------------------------

/**
 * Generates arbitrary WorkExperienceEntry objects.
 */
function arbitraryWorkExperienceEntry() {
  return fc.record({
    employer: fc.string({ minLength: 1, maxLength: 100 }),
    title: fc.string({ minLength: 1, maxLength: 100 }),
    startDate: fc
      .tuple(
        fc.integer({ min: 1990, max: 2024 }),
        fc.integer({ min: 1, max: 12 }),
      )
      .map(([year, month]) => `${year}-${String(month).padStart(2, '0')}`),
    endDate: fc.option(
      fc
        .tuple(
          fc.integer({ min: 1990, max: 2024 }),
          fc.integer({ min: 1, max: 12 }),
        )
        .map(([year, month]) => `${year}-${String(month).padStart(2, '0')}`),
      { nil: null },
    ),
    description: fc.string({ minLength: 0, maxLength: 500 }),
  });
}

/**
 * Generates arbitrary EducationEntry objects.
 */
function arbitraryEducationEntry() {
  return fc.record({
    institution: fc.string({ minLength: 1, maxLength: 100 }),
    degree: fc.string({ minLength: 1, maxLength: 100 }),
    fieldOfStudy: fc.string({ minLength: 1, maxLength: 100 }),
    graduationYear: fc.option(fc.integer({ min: 1950, max: 2030 }), {
      nil: null,
    }),
  });
}

/**
 * Generates arbitrary valid ParsedResume objects.
 * Used to test the round-trip property: parse(print(resume)) ≡ resume
 */
export function arbitraryParsedResume(): fc.Arbitrary<ParsedResume> {
  return fc.record({
    candidateName: fc.string({ minLength: 1, maxLength: 100 }),
    contactEmail: fc
      .tuple(
        fc.string({ minLength: 1, maxLength: 30, unit: 'grapheme-ascii' }),
        fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' }),
        fc.constantFrom('com', 'org', 'net', 'io', 'co'),
      )
      .map(([local, domain, tld]) => `${local}@${domain}.${tld}`),
    contactPhone: fc.option(
      fc.string({ minLength: 7, maxLength: 20 }),
      { nil: null },
    ),
    workExperience: fc.array(arbitraryWorkExperienceEntry(), {
      minLength: 0,
      maxLength: 5,
    }),
    education: fc.array(arbitraryEducationEntry(), {
      minLength: 0,
      maxLength: 3,
    }),
    skills: fc.array(fc.string({ minLength: 1, maxLength: 50 }), {
      minLength: 0,
      maxLength: 20,
    }),
  });
}

// ---------------------------------------------------------------------------
// Arbitraries (continued): resume text generator
// ---------------------------------------------------------------------------

/**
 * Generates arbitrary resume text strings.
 * These are plain-text representations of resumes (not structured JSON).
 * Used to test that parser.parse() output conforms to the ParsedResume schema
 * when the LLM mock returns a valid ParsedResume.
 */
export function arbitraryResumeText(): fc.Arbitrary<string> {
  return fc
    .record({
      name: fc.string({ minLength: 1, maxLength: 50 }),
      email: fc
        .tuple(
          fc.string({ minLength: 1, maxLength: 20, unit: 'grapheme-ascii' }),
          fc.string({ minLength: 1, maxLength: 15, unit: 'grapheme-ascii' }),
          fc.constantFrom('com', 'org', 'net', 'io'),
        )
        .map(([local, domain, tld]) => `${local}@${domain}.${tld}`),
      phone: fc.option(fc.string({ minLength: 7, maxLength: 20 }), { nil: null }),
      summary: fc.string({ minLength: 0, maxLength: 300 }),
      skills: fc.array(fc.string({ minLength: 1, maxLength: 30 }), {
        minLength: 0,
        maxLength: 10,
      }),
    })
    .map(({ name, email, phone, summary, skills }) => {
      const lines: string[] = [
        name,
        email,
        ...(phone ? [phone] : []),
        '',
        'Summary',
        summary,
        '',
        'Skills',
        skills.join(', '),
      ];
      return lines.join('\n');
    });
}

// ---------------------------------------------------------------------------
// Arbitraries (continued): malformed buffer generator
// ---------------------------------------------------------------------------

/**
 * Generates arbitrary byte buffers that are NOT valid PDF or DOCX files.
 *
 * Strategy: generate random byte sequences that do not start with the magic
 * bytes of PDF (%PDF = 0x25 0x50 0x44 0x46) or DOCX (PK ZIP = 0x50 0x4B 0x03 0x04).
 * This ensures the TextExtractor will fail to parse them.
 *
 * Also includes empty buffers (length 0) as a degenerate malformed case.
 */
export function arbitraryMalformedBuffer(): fc.Arbitrary<Buffer> {
  // Random bytes that are guaranteed NOT to start with PDF or DOCX magic bytes
  const randomMalformedBytes = fc
    .tuple(
      // First byte: anything except 0x25 (%) for PDF and 0x50 (P) for DOCX/ZIP
      fc.integer({ min: 0, max: 255 }).filter((b) => b !== 0x25 && b !== 0x50),
      // Remaining bytes: fully random, 0–4095 bytes
      fc.array(fc.integer({ min: 0, max: 255 }), { minLength: 0, maxLength: 4095 }),
    )
    .map(([firstByte, rest]) => Buffer.from([firstByte, ...rest]));

  // Empty buffer — also malformed (TextExtractor rejects length === 0)
  const emptyBuffer = fc.constant(Buffer.alloc(0));

  return fc.oneof(randomMalformedBytes, emptyBuffer);
}

// ---------------------------------------------------------------------------
// Schema validation helper (manual — no Ajv dependency)
// ---------------------------------------------------------------------------

/**
 * Validates that a value conforms to the ParsedResume schema.
 * Returns true if valid, false otherwise.
 *
 * Checks:
 * - Top-level required fields with correct types
 * - workExperience array items have all required string/null fields
 * - education array items have all required string/number|null fields
 * - skills is an array of strings
 */
function conformsToParsedResumeSchema(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false;

  const obj = value as Record<string, unknown>;

  // Required top-level string fields
  if (typeof obj['candidateName'] !== 'string') return false;
  if (typeof obj['contactEmail'] !== 'string') return false;

  // contactPhone: string | null
  if (obj['contactPhone'] !== null && typeof obj['contactPhone'] !== 'string') return false;

  // workExperience: array of WorkExperienceEntry
  if (!Array.isArray(obj['workExperience'])) return false;
  for (const entry of obj['workExperience'] as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return false;
    const e = entry as Record<string, unknown>;
    if (typeof e['employer'] !== 'string') return false;
    if (typeof e['title'] !== 'string') return false;
    if (typeof e['startDate'] !== 'string') return false;
    if (e['endDate'] !== null && typeof e['endDate'] !== 'string') return false;
    if (typeof e['description'] !== 'string') return false;
  }

  // education: array of EducationEntry
  if (!Array.isArray(obj['education'])) return false;
  for (const entry of obj['education'] as unknown[]) {
    if (typeof entry !== 'object' || entry === null) return false;
    const e = entry as Record<string, unknown>;
    if (typeof e['institution'] !== 'string') return false;
    if (typeof e['degree'] !== 'string') return false;
    if (typeof e['fieldOfStudy'] !== 'string') return false;
    if (e['graduationYear'] !== null && typeof e['graduationYear'] !== 'number') return false;
  }

  // skills: array of strings
  if (!Array.isArray(obj['skills'])) return false;
  for (const skill of obj['skills'] as unknown[]) {
    if (typeof skill !== 'string') return false;
  }

  return true;
}

// ---------------------------------------------------------------------------
// Mock LLM client factory
// ---------------------------------------------------------------------------

/**
 * Creates a mock LLM client that returns the given resume object when complete() is called.
 * This simulates the LLM "parsing" the printed JSON back to the original resume.
 */
function makeMockLLMClientReturning(resume: ParsedResume): LLMClient {
  return {
    complete: vi.fn().mockResolvedValue(resume),
    embed: vi.fn().mockResolvedValue([]),
  };
}

/**
 * Creates a mock LLM client that should never be called.
 * Used in Property 2 to assert the LLM is never invoked for malformed input.
 */
function makeMockLLMClientNeverCalled(): LLMClient {
  return {
    complete: vi.fn().mockRejectedValue(new Error('LLM should not be called for malformed input')),
    embed: vi.fn().mockRejectedValue(new Error('LLM should not be called for malformed input')),
  };
}

// ---------------------------------------------------------------------------
// Property Tests
// ---------------------------------------------------------------------------

describe('Feature: ai-recruitment-platform', () => {
  it('Property 1: Parser round-trip preserves resume data', async () => {
    // Feature: ai-recruitment-platform, Property 1: parse(print(resume)) ≡ resume
    // Validates: Requirements 2.4, 2.5
    await fc.assert(
      fc.asyncProperty(arbitraryParsedResume(), async (resume) => {
        // Mock the LLM to return the resume that was passed to print().
        // This simulates the LLM correctly parsing the printed JSON back to the original.
        // In the round-trip, print() serializes to JSON, and parse() calls the LLM
        // which (when working correctly) returns the same structured data.
        const llmClient = makeMockLLMClientReturning(resume);
        const parser = new ResumeParser(llmClient);

        // Step 1: Serialize the resume to a JSON string via print()
        const printed = parser.print(resume);

        // Step 2: Parse the printed JSON string back via parse()
        // The LLM mock returns the original resume, simulating correct parsing.
        const result = await parser.parse({
          rawText: printed,
          extractionMethod: 'pdf-parse',
        });

        // Step 3: The result must not be a ParseError
        expect('errorType' in result).toBe(false);

        // Step 4: The re-parsed resume must be structurally equivalent to the original
        expect(result).toEqual(resume);
      }),
      { numRuns: 100 },
    );
  });

  it('Property 2: Malformed/empty buffer produces ParseError and no DB insert', async () => {    // Feature: ai-recruitment-platform, Property 2: Malformed/empty buffer → ParseError, no DB insert
    // Validates: Requirements 2.2
    await fc.assert(
      fc.asyncProperty(
        arbitraryMalformedBuffer(),
        // Alternate between PDF and DOCX MIME types to cover both extraction paths
        fc.constantFrom(
          'application/pdf' as const,
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document' as const,
        ),
        async (malformedBuffer, mimeType) => {
          // Mock DB writer — tracks whether insertApplication was called
          const mockInsertApplication = vi.fn();

          // LLM client should never be called for malformed input
          const llmClient = makeMockLLMClientNeverCalled();
          const textExtractor = new TextExtractor();
          const parser = new ResumeParser(llmClient);

          // Simulate the pipeline: TextExtractor → ResumeParser
          // This mirrors the logic in server.ts runPipeline()
          let parseError: ParseError | null = null;
          let dbWriteAttempted = false;

          try {
            const extractedText = await textExtractor.extract(malformedBuffer, mimeType);

            // If extraction somehow succeeded (e.g., empty text), run through parser
            const parseResult = await parser.parse(extractedText);

            if ('errorType' in parseResult) {
              // Parser returned a ParseError — correct behavior
              parseError = parseResult;
            } else {
              // Parser returned a ParsedResume — only write to DB on success
              mockInsertApplication(parseResult);
              dbWriteAttempted = true;
            }
          } catch (err) {
            // TextExtractor threw — map to ParseError (as pipeline does), no DB write
            const description = err instanceof Error ? err.message : String(err);
            parseError = {
              fileName: 'test-file',
              errorType: 'EXTRACTION_FAILED',
              description: `Text extraction failed: ${description}`,
            };
          }

          // Assert 1: A ParseError must have been produced
          expect(parseError).not.toBeNull();
          expect(parseError).toMatchObject({
            errorType: expect.stringMatching(/^(EXTRACTION_FAILED|SCHEMA_VIOLATION|EMPTY_CONTENT)$/),
            description: expect.any(String),
          });

          // Assert 2: No DB write was attempted
          expect(dbWriteAttempted).toBe(false);
          expect(mockInsertApplication).not.toHaveBeenCalled();
        },
      ),
      { numRuns: 100 },
    );
  });

  it('Property 3: Parser output and print() output both pass JSON schema validation', async () => {
    // Feature: ai-recruitment-platform, Property 3: Parser output and print() output both pass JSON schema validation
    // Validates: Requirements 2.3, 2.4

    // Part A: print() output conforms to ParsedResume schema
    // For any valid ParsedResume, print() must produce a JSON string that,
    // when parsed, passes schema validation.
    await fc.assert(
      fc.asyncProperty(arbitraryParsedResume(), async (resume) => {
        const llmClient = makeMockLLMClientReturning(resume);
        const parser = new ResumeParser(llmClient);

        // print() serializes the resume to a JSON string
        const printed = parser.print(resume);

        // The printed string must be valid JSON
        let parsed: unknown;
        expect(() => {
          parsed = JSON.parse(printed);
        }).not.toThrow();

        // The parsed JSON must conform to the ParsedResume schema
        expect(conformsToParsedResumeSchema(parsed)).toBe(true);
      }),
      { numRuns: 100 },
    );

    // Part B: parse() output conforms to ParsedResume schema
    // For any resume text, when the LLM mock returns a valid ParsedResume,
    // parser.parse() must return a value that passes schema validation.
    await fc.assert(
      fc.asyncProperty(
        arbitraryResumeText(),
        arbitraryParsedResume(),
        async (resumeText, validResume) => {
          // Mock LLM returns a valid ParsedResume for any input text
          const llmClient = makeMockLLMClientReturning(validResume);
          const parser = new ResumeParser(llmClient);

          const result = await parser.parse({
            rawText: resumeText,
            extractionMethod: 'pdf-parse',
          });

          // The result must not be a ParseError
          expect('errorType' in result).toBe(false);

          // The result must conform to the ParsedResume schema
          expect(conformsToParsedResumeSchema(result)).toBe(true);
        },
      ),
      { numRuns: 100 },
    );
  });
});
