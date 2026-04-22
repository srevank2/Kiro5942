// Shared TypeScript interfaces and types for the AI Recruitment Platform

export interface WorkExperienceEntry {
  employer: string;
  title: string;
  startDate: string; // ISO 8601 date string (YYYY-MM or YYYY-MM-DD)
  endDate: string | null; // null = current position
  description: string;
}

export interface EducationEntry {
  institution: string;
  degree: string;
  fieldOfStudy: string;
  graduationYear: number | null;
}

export interface ParsedResume {
  candidateName: string;
  contactEmail: string;
  contactPhone: string | null;
  workExperience: WorkExperienceEntry[];
  education: EducationEntry[];
  skills: string[];
}

export interface SkillGap {
  skill: string;
  classification: 'missing' | 'partial';
  evidence?: string; // Quote from JD indicating requirement
}

export interface RecruiterSummary {
  overallFitAssessment: string;
  topStrengths: [string, string, string]; // Exactly 3
  skillGapsSummary: string[];
  recommendedAction: 'advance' | 'hold' | 'reject';
}

export interface EvaluationResult {
  matchScore: number; // 0–100
  skillGaps: SkillGap[];
  recruiterSummary: RecruiterSummary;
  evaluatedAt: string; // ISO 8601 timestamp
}

export interface ParseError {
  fileName: string;
  errorType: 'EXTRACTION_FAILED' | 'SCHEMA_VIOLATION' | 'EMPTY_CONTENT';
  description: string;
}

export interface EvaluationError {
  applicationId: string;
  errorType: 'SCHEMA_COMPLIANCE_FAILURE' | 'EMBEDDING_FAILURE' | 'LLM_TIMEOUT';
  description: string;
  attemptCount: number;
}

export interface ApplicationRecord {
  id: string;
  jobDescriptionId: string;
  senderEmail: string;
  fileName: string;
  fileStorageUrl: string;
  fileSizeBytes: number;
  receivedAt: string; // ISO 8601 timestamp
  status: 'New' | 'Under Review' | 'Advanced' | 'On Hold' | 'Rejected';
  parsedResume: ParsedResume | null;
  matchScore: number | null;
  skillGaps: SkillGap[] | null;
  recruiterSummary: RecruiterSummary | null;
  processingStage: 'ingested' | 'extracting' | 'parsing' | 'evaluating' | 'complete' | 'failed';
  processingError: ParseError | null;
  processedAt: string | null; // ISO 8601 timestamp
  createdAt: string; // ISO 8601 timestamp
  updatedAt: string; // ISO 8601 timestamp
}

export interface InboxConfig {
  id: string; // UUID
  email_address: string;
  imap_host: string;
  imap_port: number;
  credentials_secret: string; // Reference to secret manager key
  job_description_id: string; // FK to job_descriptions table
  is_active: boolean;
  created_at: string; // ISO 8601 timestamp
}

export interface ExtractedText {
  rawText: string;
  pageCount?: number;
  extractionMethod: 'pdf-parse' | 'mammoth';
}
