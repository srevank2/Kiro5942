import type { ParsedResume, ParseError, ExtractedText } from '@ai-recruitment/shared';
import type { LLMClient, JSONSchema } from './llm/index.js';

export const PARSED_RESUME_SCHEMA: JSONSchema = {
  type: 'object',
  properties: {
    candidateName: { type: 'string' },
    contactEmail: { type: 'string' },
    contactPhone: { type: ['string', 'null'] },
    workExperience: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          employer: { type: 'string' },
          title: { type: 'string' },
          startDate: { type: 'string' },
          endDate: { type: ['string', 'null'] },
          description: { type: 'string' },
        },
        required: ['employer', 'title', 'startDate', 'endDate', 'description'],
      },
    },
    education: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          institution: { type: 'string' },
          degree: { type: 'string' },
          fieldOfStudy: { type: 'string' },
          graduationYear: { type: ['number', 'null'] },
        },
        required: ['institution', 'degree', 'fieldOfStudy', 'graduationYear'],
      },
    },
    skills: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: ['candidateName', 'contactEmail', 'contactPhone', 'workExperience', 'education', 'skills'],
};

function isValidParsedResume(value: unknown): value is ParsedResume {
  if (typeof value !== 'object' || value === null) return false;

  const obj = value as Record<string, unknown>;

  if (typeof obj['candidateName'] !== 'string') return false;
  if (typeof obj['contactEmail'] !== 'string') return false;
  if (!Array.isArray(obj['workExperience'])) return false;
  if (!Array.isArray(obj['education'])) return false;
  if (!Array.isArray(obj['skills'])) return false;

  return true;
}

export class ResumeParser {
  private readonly llmClient: LLMClient;

  constructor(llmClient: LLMClient) {
    this.llmClient = llmClient;
  }

  async parse(extractedText: ExtractedText): Promise<ParsedResume | ParseError> {
    if (extractedText.rawText.trim() === '') {
      return {
        fileName: '',
        errorType: 'EMPTY_CONTENT',
        description: 'The extracted text is empty. Cannot parse an empty resume.',
      };
    }

    const prompt = {
      system: [
        'You are an expert resume parser. Your task is to extract structured information from resume text.',
        'Extract all relevant fields and return them in the specified JSON schema format.',
        'For fields that are not present in the resume, use null for nullable fields or empty arrays for array fields.',
        'Dates should be in ISO 8601 format (YYYY-MM or YYYY-MM-DD). Use null for endDate if the position is current.',
        'Extract all skills mentioned anywhere in the resume into the skills array.',
      ].join('\n'),
      user: `Please parse the following resume text and extract the structured information:\n\n${extractedText.rawText}`,
    };

    try {
      const result = await this.llmClient.complete<unknown>(prompt, PARSED_RESUME_SCHEMA);

      if (!isValidParsedResume(result)) {
        return {
          fileName: '',
          errorType: 'SCHEMA_VIOLATION',
          description: 'The LLM response did not conform to the expected ParsedResume schema.',
        };
      }

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return {
        fileName: '',
        errorType: 'EXTRACTION_FAILED',
        description: `LLM call failed during resume parsing: ${message}`,
      };
    }
  }

  print(resume: ParsedResume): string {
    return JSON.stringify(resume, null, 2);
  }
}
