import { describe, it, expect, vi } from 'vitest';
import { ResumeParser } from './resume-parser.js';
import type { LLMClient, LLMPrompt, JSONSchema } from './llm/types.js';
import type { ParsedResume, ExtractedText } from '@ai-recruitment/shared';

// ---------------------------------------------------------------------------
// Mock LLM client helpers
// ---------------------------------------------------------------------------

function makeMockLLMClient(returnValue: unknown): LLMClient {
  return {
    complete: vi.fn().mockResolvedValue(returnValue),
    embed: vi.fn().mockResolvedValue([0.1, 0.2, 0.3]),
  };
}

function makeFailingLLMClient(errorMessage: string): LLMClient {
  return {
    complete: vi.fn().mockRejectedValue(new Error(errorMessage)),
    embed: vi.fn().mockRejectedValue(new Error(errorMessage)),
  };
}

// ---------------------------------------------------------------------------
// Sample data
// ---------------------------------------------------------------------------

const validParsedResume: ParsedResume = {
  candidateName: 'Jane Doe',
  contactEmail: 'jane@example.com',
  contactPhone: '+1-555-0100',
  workExperience: [
    {
      employer: 'Acme Corp',
      title: 'Software Engineer',
      startDate: '2020-01',
      endDate: null,
      description: 'Built scalable microservices.',
    },
  ],
  education: [
    {
      institution: 'State University',
      degree: 'B.Sc.',
      fieldOfStudy: 'Computer Science',
      graduationYear: 2019,
    },
  ],
  skills: ['TypeScript', 'Node.js', 'PostgreSQL'],
};

const extractedText: ExtractedText = {
  rawText: 'Jane Doe\njane@example.com\nSoftware Engineer at Acme Corp',
  extractionMethod: 'pdf-parse',
};

const emptyExtractedText: ExtractedText = {
  rawText: '   ',
  extractionMethod: 'pdf-parse',
};

// ---------------------------------------------------------------------------
// Resume fixtures
// ---------------------------------------------------------------------------

// Fixture 1: Simple resume — one job, one education entry, a few skills, no phone
const simpleResumeText: ExtractedText = {
  rawText: [
    'Alice Smith',
    'alice@example.com',
    '',
    'Experience',
    'Junior Developer at StartupCo (2022-03 – present)',
    'Developed REST APIs using Node.js.',
    '',
    'Education',
    'B.Sc. Computer Science, City College, 2022',
    '',
    'Skills: JavaScript, Node.js, Git',
  ].join('\n'),
  extractionMethod: 'pdf-parse',
};

const simpleResumeParsed: ParsedResume = {
  candidateName: 'Alice Smith',
  contactEmail: 'alice@example.com',
  contactPhone: null,
  workExperience: [
    {
      employer: 'StartupCo',
      title: 'Junior Developer',
      startDate: '2022-03',
      endDate: null,
      description: 'Developed REST APIs using Node.js.',
    },
  ],
  education: [
    {
      institution: 'City College',
      degree: 'B.Sc.',
      fieldOfStudy: 'Computer Science',
      graduationYear: 2022,
    },
  ],
  skills: ['JavaScript', 'Node.js', 'Git'],
};

// Fixture 2: Complex resume — multiple jobs, multiple education entries, many skills, phone number
const complexResumeText: ExtractedText = {
  rawText: [
    'Bob Johnson',
    'bob.johnson@corp.com',
    '+1-800-555-9999',
    '',
    'Experience',
    'Staff Engineer at MegaCorp (2021-06 – present)',
    'Led architecture of distributed systems serving 10M users.',
    '',
    'Senior Engineer at MidCorp (2018-03 – 2021-05)',
    'Designed microservices and CI/CD pipelines.',
    '',
    'Engineer at SmallCo (2015-07 – 2018-02)',
    'Built internal tooling and automation scripts.',
    '',
    'Education',
    'M.Sc. Software Engineering, Tech University, 2015',
    'B.Eng. Computer Engineering, State College, 2013',
    '',
    'Skills: TypeScript, Go, Rust, Kubernetes, Docker, PostgreSQL, Redis, Kafka, AWS, GCP',
  ].join('\n'),
  extractionMethod: 'pdf-parse',
};

const complexResumeParsed: ParsedResume = {
  candidateName: 'Bob Johnson',
  contactEmail: 'bob.johnson@corp.com',
  contactPhone: '+1-800-555-9999',
  workExperience: [
    {
      employer: 'MegaCorp',
      title: 'Staff Engineer',
      startDate: '2021-06',
      endDate: null,
      description: 'Led architecture of distributed systems serving 10M users.',
    },
    {
      employer: 'MidCorp',
      title: 'Senior Engineer',
      startDate: '2018-03',
      endDate: '2021-05',
      description: 'Designed microservices and CI/CD pipelines.',
    },
    {
      employer: 'SmallCo',
      title: 'Engineer',
      startDate: '2015-07',
      endDate: '2018-02',
      description: 'Built internal tooling and automation scripts.',
    },
  ],
  education: [
    {
      institution: 'Tech University',
      degree: 'M.Sc.',
      fieldOfStudy: 'Software Engineering',
      graduationYear: 2015,
    },
    {
      institution: 'State College',
      degree: 'B.Eng.',
      fieldOfStudy: 'Computer Engineering',
      graduationYear: 2013,
    },
  ],
  skills: ['TypeScript', 'Go', 'Rust', 'Kubernetes', 'Docker', 'PostgreSQL', 'Redis', 'Kafka', 'AWS', 'GCP'],
};

// Fixture 3: Resume with missing optional fields — no phone, no graduation year, null endDate on current job
const missingOptionalFieldsText: ExtractedText = {
  rawText: [
    'Carol White',
    'carol@freelance.io',
    '',
    'Experience',
    'Freelance Consultant (2019-01 – present)',
    'Provided consulting services to various clients.',
    '',
    'Education',
    'B.A. Economics, Open University (graduation year unknown)',
    '',
    'Skills: Excel, SQL, Tableau',
  ].join('\n'),
  extractionMethod: 'mammoth',
};

const missingOptionalFieldsParsed: ParsedResume = {
  candidateName: 'Carol White',
  contactEmail: 'carol@freelance.io',
  contactPhone: null,          // no phone in resume
  workExperience: [
    {
      employer: 'Self-employed',
      title: 'Freelance Consultant',
      startDate: '2019-01',
      endDate: null,            // current position
      description: 'Provided consulting services to various clients.',
    },
  ],
  education: [
    {
      institution: 'Open University',
      degree: 'B.A.',
      fieldOfStudy: 'Economics',
      graduationYear: null,     // graduation year unknown
    },
  ],
  skills: ['Excel', 'SQL', 'Tableau'],
};

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('ResumeParser', () => {
  describe('parse()', () => {
    it('returns a ParsedResume when LLM returns valid data', async () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect(result).toEqual(validParsedResume);
      expect('errorType' in result).toBe(false);
    });

    it('returns EMPTY_CONTENT error for whitespace-only text', async () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(emptyExtractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('EMPTY_CONTENT');
      }
    });

    it('returns SCHEMA_VIOLATION error when LLM returns invalid data', async () => {
      const llm = makeMockLLMClient({ invalid: 'data' });
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
      }
    });

    it('returns EXTRACTION_FAILED error when LLM call throws', async () => {
      const llm = makeFailingLLMClient('Network timeout');
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('EXTRACTION_FAILED');
        expect(result.description).toContain('Network timeout');
      }
    });

    it('returns SCHEMA_VIOLATION when LLM returns null', async () => {
      const llm = makeMockLLMClient(null);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
      }
    });

    it('returns SCHEMA_VIOLATION when LLM returns resume missing required fields', async () => {
      const llm = makeMockLLMClient({ candidateName: 'John' }); // missing contactEmail etc.
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
      }
    });
  });

  describe('print()', () => {
    it('serializes a ParsedResume to a JSON string', () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const output = parser.print(validParsedResume);
      const parsed = JSON.parse(output) as ParsedResume;

      expect(parsed).toEqual(validParsedResume);
    });

    it('produces valid JSON that round-trips back to the original object', () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const json = parser.print(validParsedResume);
      const roundTripped = JSON.parse(json) as ParsedResume;

      expect(roundTripped.candidateName).toBe(validParsedResume.candidateName);
      expect(roundTripped.contactEmail).toBe(validParsedResume.contactEmail);
      expect(roundTripped.skills).toEqual(validParsedResume.skills);
    });
  });
});

// ---------------------------------------------------------------------------
// Fixture-based tests (Requirement 2.1)
// ---------------------------------------------------------------------------

describe('ResumeParser — fixture-based tests', () => {
  describe('Fixture 1: simple resume (1 job, 1 education, a few skills, no phone)', () => {
    it('extracts all required fields from a simple resume', async () => {
      const llm = makeMockLLMClient(simpleResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(simpleResumeText);

      expect('errorType' in result).toBe(false);
      const resume = result as ParsedResume;
      expect(resume.candidateName).toBe('Alice Smith');
      expect(resume.contactEmail).toBe('alice@example.com');
      expect(resume.contactPhone).toBeNull();
    });

    it('extracts exactly one work experience entry', async () => {
      const llm = makeMockLLMClient(simpleResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(simpleResumeText);
      const resume = result as ParsedResume;

      expect(resume.workExperience).toHaveLength(1);
      expect(resume.workExperience[0].employer).toBe('StartupCo');
      expect(resume.workExperience[0].title).toBe('Junior Developer');
      expect(resume.workExperience[0].startDate).toBe('2022-03');
      expect(resume.workExperience[0].endDate).toBeNull();
    });

    it('extracts exactly one education entry', async () => {
      const llm = makeMockLLMClient(simpleResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(simpleResumeText);
      const resume = result as ParsedResume;

      expect(resume.education).toHaveLength(1);
      expect(resume.education[0].institution).toBe('City College');
      expect(resume.education[0].degree).toBe('B.Sc.');
      expect(resume.education[0].fieldOfStudy).toBe('Computer Science');
      expect(resume.education[0].graduationYear).toBe(2022);
    });

    it('extracts skills array', async () => {
      const llm = makeMockLLMClient(simpleResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(simpleResumeText);
      const resume = result as ParsedResume;

      expect(resume.skills).toEqual(['JavaScript', 'Node.js', 'Git']);
    });
  });

  describe('Fixture 2: complex resume (multiple jobs, multiple education, many skills, phone)', () => {
    it('extracts all required fields including phone number', async () => {
      const llm = makeMockLLMClient(complexResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(complexResumeText);

      expect('errorType' in result).toBe(false);
      const resume = result as ParsedResume;
      expect(resume.candidateName).toBe('Bob Johnson');
      expect(resume.contactEmail).toBe('bob.johnson@corp.com');
      expect(resume.contactPhone).toBe('+1-800-555-9999');
    });

    it('extracts all three work experience entries in order', async () => {
      const llm = makeMockLLMClient(complexResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(complexResumeText);
      const resume = result as ParsedResume;

      expect(resume.workExperience).toHaveLength(3);
      expect(resume.workExperience[0].employer).toBe('MegaCorp');
      expect(resume.workExperience[0].endDate).toBeNull(); // current role
      expect(resume.workExperience[1].employer).toBe('MidCorp');
      expect(resume.workExperience[1].endDate).toBe('2021-05');
      expect(resume.workExperience[2].employer).toBe('SmallCo');
    });

    it('extracts both education entries', async () => {
      const llm = makeMockLLMClient(complexResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(complexResumeText);
      const resume = result as ParsedResume;

      expect(resume.education).toHaveLength(2);
      expect(resume.education[0].degree).toBe('M.Sc.');
      expect(resume.education[0].graduationYear).toBe(2015);
      expect(resume.education[1].degree).toBe('B.Eng.');
      expect(resume.education[1].graduationYear).toBe(2013);
    });

    it('extracts all ten skills', async () => {
      const llm = makeMockLLMClient(complexResumeParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(complexResumeText);
      const resume = result as ParsedResume;

      expect(resume.skills).toHaveLength(10);
      expect(resume.skills).toContain('Kubernetes');
      expect(resume.skills).toContain('AWS');
    });
  });

  describe('Fixture 3: resume with missing optional fields (no phone, null graduationYear, null endDate)', () => {
    it('returns null for contactPhone when phone is absent', async () => {
      const llm = makeMockLLMClient(missingOptionalFieldsParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(missingOptionalFieldsText);

      expect('errorType' in result).toBe(false);
      const resume = result as ParsedResume;
      expect(resume.contactPhone).toBeNull();
    });

    it('returns null for graduationYear when year is unknown', async () => {
      const llm = makeMockLLMClient(missingOptionalFieldsParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(missingOptionalFieldsText);
      const resume = result as ParsedResume;

      expect(resume.education[0].graduationYear).toBeNull();
    });

    it('returns null for endDate on a current position', async () => {
      const llm = makeMockLLMClient(missingOptionalFieldsParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(missingOptionalFieldsText);
      const resume = result as ParsedResume;

      expect(resume.workExperience[0].endDate).toBeNull();
    });

    it('still extracts all required string fields correctly', async () => {
      const llm = makeMockLLMClient(missingOptionalFieldsParsed);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(missingOptionalFieldsText);
      const resume = result as ParsedResume;

      expect(resume.candidateName).toBe('Carol White');
      expect(resume.contactEmail).toBe('carol@freelance.io');
      expect(resume.skills).toEqual(['Excel', 'SQL', 'Tableau']);
    });
  });

  describe('Fixture 4: EMPTY_CONTENT error (empty rawText)', () => {
    it('returns EMPTY_CONTENT error without calling the LLM', async () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const emptyResume: ExtractedText = { rawText: '', extractionMethod: 'pdf-parse' };
      const result = await parser.parse(emptyResume);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('EMPTY_CONTENT');
        expect(result.description).toBeTruthy();
      }
      // LLM should never be called for empty content
      expect((llm.complete as ReturnType<typeof vi.fn>).mock.calls).toHaveLength(0);
    });

    it('returns EMPTY_CONTENT error for whitespace-only rawText', async () => {
      const llm = makeMockLLMClient(validParsedResume);
      const parser = new ResumeParser(llm);

      const result = await parser.parse({ rawText: '\n\t  \n', extractionMethod: 'mammoth' });

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('EMPTY_CONTENT');
      }
    });
  });

  describe('Fixture 5: SCHEMA_VIOLATION error (LLM returns invalid schema)', () => {
    it('returns SCHEMA_VIOLATION when LLM returns an object missing required fields', async () => {
      // Missing contactEmail, workExperience, education, skills
      const llm = makeMockLLMClient({ candidateName: 'Ghost Candidate' });
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
        expect(result.description).toBeTruthy();
      }
    });

    it('returns SCHEMA_VIOLATION when LLM returns a non-object value', async () => {
      const llm = makeMockLLMClient('just a plain string');
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
      }
    });

    it('returns SCHEMA_VIOLATION when LLM returns an array instead of an object', async () => {
      const llm = makeMockLLMClient([{ candidateName: 'Array Candidate' }]);
      const parser = new ResumeParser(llm);

      const result = await parser.parse(extractedText);

      expect('errorType' in result).toBe(true);
      if ('errorType' in result) {
        expect(result.errorType).toBe('SCHEMA_VIOLATION');
      }
    });
  });
});
