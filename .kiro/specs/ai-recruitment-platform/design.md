# Design Document: AI Recruitment Platform

## Overview

The AI Recruitment Platform is an end-to-end automated hiring pipeline that ingests candidate resumes from email, processes them through an AI evaluation chain, and surfaces structured insights to recruiters via a web dashboard.

The system is composed of four major layers:

1. **Ingestion Layer** — n8n workflows monitor one or more IMAP inboxes, extract PDF/DOCX attachments, validate them, and enqueue them for processing.
2. **Processing Layer** — A Node.js service (invoked by n8n) handles document text extraction, LLM-based parsing, semantic matching via vector embeddings, skill gap identification, and recruiter summary generation.
3. **Persistence Layer** — Supabase (PostgreSQL + pgvector + Storage) stores Application Records, Job Descriptions, embeddings, audit logs, and original resume files.
4. **Presentation Layer** — A Next.js/React dashboard provides authenticated recruiters with paginated, filterable views of application data and status management.

### Key Design Decisions

- **n8n as orchestrator**: n8n provides a visual, low-code workflow engine with native IMAP trigger support, retry logic, and HTTP call nodes. It handles the event-driven ingestion and orchestration without requiring custom queue infrastructure.
- **Supabase as unified backend**: Supabase combines PostgreSQL (relational data), pgvector (embedding storage and similarity search), Supabase Storage (file retention), and Supabase Auth (JWT-based RBAC) in a single managed platform, reducing operational complexity.
- **LLM structured outputs**: All LLM calls use JSON schema-constrained structured outputs (OpenAI `response_format: { type: "json_schema" }` or equivalent) to guarantee schema compliance, with up to two automatic retries on validation failure.
- **RAG for match scoring**: Job Description text is chunked, embedded, and stored in pgvector. At evaluation time, the resume text is embedded and a cosine similarity search retrieves the most relevant JD chunks, which are injected into the LLM prompt to ground the match score computation.
- **Local LLM support**: The Evaluator service abstracts the LLM client behind an interface, allowing routing to a locally hosted model endpoint (e.g., Ollama) when configured, without changing the evaluation logic.

---

## Architecture

```mermaid
graph TD
    subgraph Ingestion["Ingestion Layer (n8n)"]
        IMAP["IMAP Trigger Node\n(per inbox)"]
        VAL["Attachment Validator\n(type, size)"]
        STORE["Upload to Supabase Storage"]
        ENQUEUE["HTTP POST to Processing Service"]
        NOTIFY["Send Reply / Alert"]
    end

    subgraph Processing["Processing Layer (Node.js Service)"]
        EXTRACT["Text Extractor\n(pdf-parse / mammoth)"]
        PARSER["Resume Parser\n(LLM structured output)"]
        EMBED["Embedding Generator\n(OpenAI / local)"]
        MATCHER["Semantic Matcher\n(pgvector cosine similarity)"]
        EVALUATOR["Evaluator\n(Match Score + Skill Gaps + Summary)"]
        PERSIST["DB Writer\n(Application Record)"]
    end

    subgraph Persistence["Persistence Layer (Supabase)"]
        PG["PostgreSQL\n(Application Records, JDs, Audit Log)"]
        VEC["pgvector\n(Resume + JD Embeddings)"]
        STORAGE["Supabase Storage\n(Original Resume Files)"]
        AUTH["Supabase Auth\n(JWT + RBAC)"]
    end

    subgraph Presentation["Presentation Layer (Next.js)"]
        DASH["Recruiter Dashboard\n(React + Next.js App Router)"]
        API["Next.js API Routes\n(Server Actions / Route Handlers)"]
    end

    IMAP --> VAL
    VAL -->|valid| STORE
    VAL -->|invalid| NOTIFY
    STORE --> ENQUEUE
    ENQUEUE --> EXTRACT
    EXTRACT --> PARSER
    PARSER --> EMBED
    EMBED --> MATCHER
    MATCHER --> EVALUATOR
    EVALUATOR --> PERSIST
    PERSIST --> PG
    EMBED --> VEC
    STORE --> STORAGE
    DASH --> API
    API --> PG
    API --> STORAGE
    API --> AUTH
```

### Component Interaction Flow

```mermaid
sequenceDiagram
    participant Email as Email Inbox
    participant n8n as n8n Workflow
    participant PS as Processing Service
    participant LLM as LLM API
    participant DB as Supabase (PG + pgvector)
    participant S3 as Supabase Storage
    participant UI as Recruiter Dashboard

    Email->>n8n: New email with attachment
    n8n->>n8n: Validate attachment (type, size)
    n8n->>S3: Upload original resume file
    n8n->>PS: POST /process {fileUrl, inboxId, emailMeta}
    PS->>S3: Download file bytes
    PS->>PS: Extract text (pdf-parse / mammoth)
    PS->>LLM: Parse resume → structured JSON
    PS->>LLM: Generate embedding for resume text
    PS->>DB: Cosine similarity search (JD embeddings)
    PS->>LLM: Evaluate match score + skill gaps + summary
    PS->>DB: INSERT Application Record
    UI->>DB: Query Application Records (paginated)
    UI->>UI: Display insights to Recruiter
```

---

## Components and Interfaces

### 1. n8n Ingestion Workflow

Each monitored inbox has a dedicated n8n workflow instance. The workflow is composed of the following nodes:

| Node | Type | Purpose |
|------|------|---------|
| Email Trigger (IMAP) | Trigger | Polls inbox every 60 seconds; fires on new unseen messages |
| Attachment Filter | Function | Filters attachments by MIME type (PDF/DOCX) and size (≤10 MB) |
| Rejection Handler | HTTP + Send Email | Sends automated reply for missing/oversized attachments; logs event |
| Upload to Storage | Supabase Storage node | Uploads raw file bytes; returns public URL |
| Enqueue for Processing | HTTP Request | POST to Processing Service `/process` endpoint |
| Inbox Health Monitor | Schedule + HTTP | Pings inbox every 5 minutes; emits alert on failure |

**Inbox Configuration Record** (stored in DB, one per inbox):

```typescript
interface InboxConfig {
  id: string;           // UUID
  email_address: string;
  imap_host: string;
  imap_port: number;
  credentials_secret: string; // Reference to secret manager key
  job_description_id: string; // FK to job_descriptions table
  is_active: boolean;
  created_at: string;
}
```

### 2. Processing Service

A stateless Node.js HTTP service (Express or Fastify) that receives processing requests from n8n and orchestrates the full evaluation pipeline.

**Endpoint:**

```
POST /process
Content-Type: application/json

{
  "fileUrl": "https://storage.supabase.co/...",
  "fileName": "resume_john_doe.pdf",
  "fileSize": 524288,
  "mimeType": "application/pdf",
  "inboxId": "uuid",
  "senderEmail": "john@example.com",
  "receivedAt": "2024-01-15T10:30:00Z"
}
```

**Response:**

```
202 Accepted
{ "applicationId": "uuid", "status": "processing" }
```

Processing is asynchronous; the service returns immediately and updates the DB record as stages complete.

### 3. Text Extractor

Responsible for converting raw file bytes into plain text with preserved structure.

| Format | Library | Notes |
|--------|---------|-------|
| PDF | `pdf-parse` (npm) | Extracts text in reading order; handles multi-page documents |
| DOCX | `mammoth` (npm) | Extracts raw text preserving section headings |

**Interface:**

```typescript
interface TextExtractor {
  extract(fileBuffer: Buffer, mimeType: 'application/pdf' | 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'): Promise<ExtractedText>;
}

interface ExtractedText {
  rawText: string;
  pageCount?: number;
  extractionMethod: 'pdf-parse' | 'mammoth';
}
```

### 4. Resume Parser

Sends extracted text to the LLM with a structured output schema to produce a `ParsedResume` object.

**Interface:**

```typescript
interface ResumeParser {
  parse(extractedText: ExtractedText): Promise<ParsedResume | ParseError>;
  print(resume: ParsedResume): string; // Serializes to canonical JSON string
}

interface ParseError {
  fileName: string;
  errorType: 'EXTRACTION_FAILED' | 'SCHEMA_VIOLATION' | 'EMPTY_CONTENT';
  description: string;
}
```

The parser uses the LLM's structured output mode with the `ParsedResume` JSON schema as the `response_format`. This guarantees schema-conformant output without post-hoc regex parsing.

### 5. Evaluator

Computes Match Score, Skill Gaps, and Recruiter Summary using RAG-grounded LLM calls.

**Interface:**

```typescript
interface Evaluator {
  evaluate(resume: ParsedResume, jobDescriptionId: string): Promise<EvaluationResult | EvaluationError>;
}

interface EvaluationResult {
  matchScore: number;           // 0–100
  skillGaps: SkillGap[];
  recruiterSummary: RecruiterSummary;
  evaluatedAt: string;
}

interface SkillGap {
  skill: string;
  classification: 'missing' | 'partial';
  evidence?: string;            // Quote from JD indicating requirement
}

interface RecruiterSummary {
  overallFitAssessment: string;
  topStrengths: [string, string, string]; // Exactly 3
  skillGapsSummary: string[];
  recommendedAction: 'advance' | 'hold' | 'reject';
}
```

**RAG Flow:**
1. Embed the resume's full text using the embedding model.
2. Query pgvector for the top-5 most similar JD chunks (cosine similarity).
3. Inject retrieved chunks into the LLM system prompt as grounding context.
4. Call LLM with structured output schema for `EvaluationResult`.
5. Validate response against schema; retry up to 2 times on failure.

### 6. LLM Client Abstraction

```typescript
interface LLMClient {
  complete<T>(prompt: LLMPrompt, schema: JSONSchema): Promise<T>;
  embed(text: string): Promise<number[]>;
}

// Implementations:
class OpenAIClient implements LLMClient { ... }
class OllamaClient implements LLMClient { ... }  // Local model support
```

The active implementation is selected at startup via the `LLM_PROVIDER` environment variable (`openai` | `ollama`). This satisfies Requirement 5.5 without branching in business logic.

### 7. Next.js Dashboard

Built with Next.js App Router. All data fetching uses Server Components with Supabase SSR client to avoid exposing service-role keys to the browser.

**Route Structure:**

| Route | Component | Description |
|-------|-----------|-------------|
| `/login` | `LoginPage` | Supabase Auth UI; redirects to `/` on success |
| `/` | `ApplicationListPage` | Paginated, sortable, filterable application list |
| `/applications/[id]` | `ApplicationDetailPage` | Full candidate view with download link |
| `/admin` | `AdminPage` | Admin-only: configuration, user management |

**API Route Handlers (Next.js Route Handlers):**

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/applications` | Recruiter | Paginated list with filters |
| GET | `/api/applications/[id]` | Recruiter | Single application detail |
| PATCH | `/api/applications/[id]/status` | Recruiter | Update application status |
| DELETE | `/api/applications/[id]` | Admin | Delete application + file |
| GET | `/api/applications/[id]/download` | Recruiter | Signed URL for resume file |

---

## Data Models

### PostgreSQL Schema

```sql
-- Job Descriptions
CREATE TABLE job_descriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  content       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- JD Embedding Chunks (for RAG)
CREATE TABLE jd_chunks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_description_id  UUID NOT NULL REFERENCES job_descriptions(id) ON DELETE CASCADE,
  chunk_index         INTEGER NOT NULL,
  chunk_text          TEXT NOT NULL,
  embedding           VECTOR(1536),  -- OpenAI text-embedding-3-small dimension
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON jd_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- Application Records
CREATE TABLE applications (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_description_id  UUID NOT NULL REFERENCES job_descriptions(id),
  sender_email        TEXT NOT NULL,
  file_name           TEXT NOT NULL,
  file_storage_url    TEXT NOT NULL,
  file_size_bytes     INTEGER NOT NULL,
  received_at         TIMESTAMPTZ NOT NULL,
  status              TEXT NOT NULL DEFAULT 'New'
                        CHECK (status IN ('New', 'Under Review', 'Advanced', 'On Hold', 'Rejected')),
  parsed_resume       JSONB,          -- ParsedResume object
  match_score         NUMERIC(5,2),   -- 0.00–100.00
  skill_gaps          JSONB,          -- SkillGap[]
  recruiter_summary   JSONB,          -- RecruiterSummary object
  resume_embedding    VECTOR(1536),
  processing_stage    TEXT NOT NULL DEFAULT 'ingested'
                        CHECK (processing_stage IN ('ingested','extracting','parsing','evaluating','complete','failed')),
  processing_error    JSONB,          -- ParseError or EvaluationError if failed
  processed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON applications (match_score DESC);
CREATE INDEX ON applications (received_at DESC);
CREATE INDEX ON applications (status);
CREATE INDEX ON applications USING ivfflat (resume_embedding vector_cosine_ops) WITH (lists = 100);

-- Status Audit Log
CREATE TABLE application_status_audit (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status      TEXT NOT NULL,
  changed_by      UUID NOT NULL,  -- Supabase auth.users.id
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Inbox Configurations
CREATE TABLE inbox_configs (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email_address       TEXT NOT NULL UNIQUE,
  imap_host           TEXT NOT NULL,
  imap_port           INTEGER NOT NULL DEFAULT 993,
  credentials_secret  TEXT NOT NULL,
  job_description_id  UUID NOT NULL REFERENCES job_descriptions(id),
  is_active           BOOLEAN NOT NULL DEFAULT true,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Pipeline Event Log (Observability)
CREATE TABLE pipeline_events (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID REFERENCES applications(id),
  stage           TEXT NOT NULL,
  outcome         TEXT NOT NULL CHECK (outcome IN ('success', 'failure', 'warning')),
  message         TEXT,
  metadata        JSONB,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ON pipeline_events (application_id);
CREATE INDEX ON pipeline_events (occurred_at DESC);
```

### TypeScript Data Models

```typescript
// Canonical ParsedResume schema (used for LLM structured output + DB storage)
interface ParsedResume {
  candidateName: string;
  contactEmail: string;
  contactPhone: string | null;
  workExperience: WorkExperienceEntry[];
  education: EducationEntry[];
  skills: string[];
}

interface WorkExperienceEntry {
  employer: string;
  title: string;
  startDate: string;       // ISO 8601 date string (YYYY-MM or YYYY-MM-DD)
  endDate: string | null;  // null = current position
  description: string;
}

interface EducationEntry {
  institution: string;
  degree: string;
  fieldOfStudy: string;
  graduationYear: number | null;
}

// Application Record (mirrors DB row)
interface ApplicationRecord {
  id: string;
  jobDescriptionId: string;
  senderEmail: string;
  fileName: string;
  fileStorageUrl: string;
  fileSizeBytes: number;
  receivedAt: string;
  status: 'New' | 'Under Review' | 'Advanced' | 'On Hold' | 'Rejected';
  parsedResume: ParsedResume | null;
  matchScore: number | null;
  skillGaps: SkillGap[] | null;
  recruiterSummary: RecruiterSummary | null;
  processingStage: 'ingested' | 'extracting' | 'parsing' | 'evaluating' | 'complete' | 'failed';
  processingError: ParseError | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
```

### Supabase Row Level Security (RLS)

```sql
-- Enable RLS on all tables
ALTER TABLE applications ENABLE ROW LEVEL SECURITY;
ALTER TABLE application_status_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE job_descriptions ENABLE ROW LEVEL SECURITY;

-- Recruiters can read all applications and update status
CREATE POLICY "recruiters_read_applications" ON applications
  FOR SELECT USING (auth.role() IN ('recruiter', 'admin'));

CREATE POLICY "recruiters_update_status" ON applications
  FOR UPDATE USING (auth.role() IN ('recruiter', 'admin'))
  WITH CHECK (auth.role() IN ('recruiter', 'admin'));

-- Only admins can delete
CREATE POLICY "admins_delete_applications" ON applications
  FOR DELETE USING (auth.role() = 'admin');

-- Audit log: insert only (no update/delete)
CREATE POLICY "insert_audit_log" ON application_status_audit
  FOR INSERT WITH CHECK (auth.uid() = changed_by);
```

---

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*


### Property 1: Parser round-trip preserves resume data

*For any* valid `ParsedResume` object, serializing it to JSON via `print()` and then parsing the resulting JSON string back SHALL produce a `ParsedResume` object that is structurally equivalent to the original.

**Validates: Requirements 2.4, 2.5**

---

### Property 2: Malformed input produces error and no partial record

*For any* file buffer that is malformed, empty, or not a valid PDF/DOCX document, the Parser SHALL return a `ParseError` object and SHALL NOT insert any `Application Record` row into the database.

**Validates: Requirements 2.2**

---

### Property 3: Parser and printer output conforms to the ParsedResume schema

*For any* valid resume text input, the Parser's output SHALL pass JSON schema validation against the `ParsedResume` schema; and *for any* valid `ParsedResume` object, the output of `print()` SHALL be a JSON string that also passes the same schema validation.

**Validates: Requirements 2.3, 2.4**

---

### Property 4: Match score is always within the valid range

*For any* `ParsedResume` object and any configured Job Description, the Evaluator SHALL return a `matchScore` value that is a number in the closed interval [0, 100].

**Validates: Requirements 3.1**

---

### Property 5: Skill gap classification is always a valid enum value

*For any* evaluation result containing a non-empty `skillGaps` list, every `SkillGap` entry in that list SHALL have a `classification` field whose value is exactly `"missing"` or `"partial"` — no other values are permitted.

**Validates: Requirements 4.2**

---

### Property 6: Recruiter summary contains all required fields with valid values

*For any* evaluation result, the `recruiterSummary` object SHALL contain: a non-empty `overallFitAssessment` string, a `topStrengths` array of exactly three non-empty strings, a `skillGapsSummary` array, and a `recommendedAction` value that is exactly one of `"advance"`, `"hold"`, or `"reject"`.

**Validates: Requirements 5.1, 5.2**

---

### Property 7: LLM schema validation failure triggers exactly three total attempts

*For any* LLM call where every response fails schema validation, the Evaluator SHALL invoke the LLM client exactly three times (one initial attempt plus two retries) before recording a schema compliance failure on the Application Record — it SHALL NOT make fewer or more attempts.

**Validates: Requirements 5.3**

---

### Property 8: Database write failure triggers exactly four total write attempts

*For any* database write operation that consistently fails, the DB Writer SHALL attempt the write exactly four times (one initial attempt plus three retries with exponential backoff) before logging a permanent failure — it SHALL NOT make fewer or more attempts.

**Validates: Requirements 6.3**

---

### Property 9: Application Record storage URL references the persisted file

*For any* fully processed Application Record, the `file_storage_url` field SHALL be a non-empty URL that resolves to the original resume file in Supabase Storage — the file SHALL exist at that URL.

**Validates: Requirements 6.2**

---

### Property 10: Application Record deletion cascades to file deletion

*For any* Application Record deleted by an authorized user, the associated resume file SHALL be removed from Supabase Storage within 60 seconds of the deletion — no orphaned files SHALL remain.

**Validates: Requirements 6.5**

---

### Property 11: Paginated application list respects page size and sort order

*For any* paginated query against the application list API, the response SHALL contain at most 25 records; and *for any* sort field specified (`matchScore`, `receivedAt`, or `candidateName`), the records in the response SHALL be ordered by that field in the requested direction (ascending or descending).

**Validates: Requirements 7.1**

---

### Property 12: Application detail response contains all required fields

*For any* Application Record that has been fully processed, the detail API response SHALL include: `candidateName`, `contactEmail`, `matchScore`, `skillGaps`, `recruiterSummary`, and a `downloadUrl` — none of these fields SHALL be absent or null.

**Validates: Requirements 7.2**

---

### Property 13: Status update only accepts valid status values

*For any* status update request, the Platform SHALL accept the request if and only if the new status value is one of `"New"`, `"Under Review"`, `"Advanced"`, `"On Hold"`, or `"Rejected"` — all other values SHALL be rejected with a 400 error.

**Validates: Requirements 8.1**

---

### Property 14: Every status change produces a complete audit log entry

*For any* status update operation that succeeds, the `application_status_audit` table SHALL contain exactly one new row recording: the `previous_status`, the `new_status`, the `changed_by` user identifier, and the `changed_at` timestamp — no field SHALL be null.

**Validates: Requirements 8.4**

---

### Property 15: Unauthenticated requests to protected routes are rejected

*For any* protected API route or Dashboard page, a request that carries no session token or an expired/invalid session token SHALL receive a 401 HTTP response (or a redirect to `/login` for browser navigation) — no application data SHALL be returned.

**Validates: Requirements 9.1, 9.2**

---

### Property 16: Role-based access control is enforced on privileged operations

*For any* Admin-only operation (e.g., deleting an Application Record, accessing `/admin`), a request authenticated with the `"recruiter"` role SHALL receive a 403 HTTP response — the operation SHALL NOT be performed.

**Validates: Requirements 9.3**

---

### Property 17: Every pipeline stage transition produces a structured log entry

*For any* pipeline stage transition (e.g., `ingested → extracting`, `parsing → evaluating`, `evaluating → complete`), the Platform SHALL insert a `pipeline_events` row containing: the `application_id`, the `stage` name, the `outcome` (`success` or `failure`), and the `occurred_at` timestamp — no transition SHALL be unlogged.

**Validates: Requirements 10.1**

---

### Property 18: Latency warning is emitted when processing exceeds 30 seconds

*For any* resume processing run whose elapsed time exceeds 30 seconds, the Platform SHALL emit a `pipeline_events` entry with `outcome = 'warning'` that includes the `application_id` and the elapsed time — no slow run SHALL pass without a warning log.

**Validates: Requirements 10.3**

---

## Error Handling

### Ingestion Errors

| Error Condition | Handling Strategy |
|----------------|-------------------|
| No valid attachment | Log event (sender, subject, timestamp); send automated reply; do not create Application Record |
| Attachment exceeds 10 MB | Reject attachment; log rejection (file name, size); send automated reply |
| IMAP inbox unreachable > 5 min | Emit alert to operations notification channel via n8n HTTP node |
| Unsupported MIME type | Treat as "no valid attachment" |

### Processing Errors

| Error Condition | Handling Strategy |
|----------------|-------------------|
| Text extraction failure (corrupted file) | Return `ParseError`; set `processing_stage = 'failed'`; do not store partial record; log to `pipeline_events` |
| LLM schema validation failure | Retry up to 2 additional times; on third failure, set `processing_error` on Application Record and log compliance failure |
| Missing JD configuration for inbox | Log missing config to `pipeline_events`; halt processing; preserve original file in storage |
| Embedding API failure | Retry with exponential backoff (3 attempts); on permanent failure, mark Application Record as failed |

### Persistence Errors

| Error Condition | Handling Strategy |
|----------------|-------------------|
| Database write failure | Retry up to 3 times with exponential backoff (1s, 2s, 4s); on permanent failure, log to `pipeline_events` and alert operations channel |
| Storage upload failure | Retry up to 3 times; on permanent failure, reject the submission and notify sender |
| File deletion failure (on record delete) | Retry up to 3 times; log permanent failure; flag orphaned file for manual cleanup |

### API / Dashboard Errors

| Error Condition | HTTP Response | Handling Strategy |
|----------------|---------------|-------------------|
| Unauthenticated request | 401 / redirect to `/login` | Supabase Auth middleware |
| Insufficient role | 403 Forbidden | RLS policy + middleware check |
| Application Record not found | 404 Not Found | Return structured error JSON |
| Invalid status value | 400 Bad Request | Zod schema validation at route handler |
| Internal server error | 500 Internal Server Error | Log error; return generic message (no stack trace to client) |

### Retry and Backoff Strategy

All retry logic follows exponential backoff with jitter:

```
delay(attempt) = min(base * 2^attempt + jitter, maxDelay)
base = 1000ms, maxDelay = 30000ms, jitter = random(0, 500ms)
```

---

## Testing Strategy

### Overview

The platform uses a dual testing approach: **example-based unit/integration tests** for specific behaviors and error conditions, and **property-based tests** for universal invariants. Property-based tests use [fast-check](https://fast-check.dev/) (TypeScript/JavaScript PBT library).

### Property-Based Tests

Each correctness property from the design document is implemented as a single property-based test using fast-check with a minimum of **100 iterations** per test run.

**Configuration:**

```typescript
// vitest.config.ts
import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
  },
});

// Property test example structure
import * as fc from 'fast-check';
import { describe, it } from 'vitest';

describe('Feature: ai-recruitment-platform', () => {
  it('Property 1: Parser round-trip preserves resume data', () => {
    // Feature: ai-recruitment-platform, Property 1: parse(print(resume)) ≡ resume
    fc.assert(
      fc.property(arbitraryParsedResume(), (resume) => {
        const printed = resumeParser.print(resume);
        const reparsed = JSON.parse(printed);
        expect(reparsed).toEqual(resume);
      }),
      { numRuns: 100 }
    );
  });
});
```

**Property test tag format:** `Feature: ai-recruitment-platform, Property {N}: {property_text}`

**Properties to implement as PBT (Properties 1–18):**

| Property | Test File | Key Arbitraries |
|----------|-----------|-----------------|
| 1 (Round-trip) | `parser.property.test.ts` | `arbitraryParsedResume()` |
| 2 (Malformed → error) | `parser.property.test.ts` | `arbitraryMalformedBuffer()` |
| 3 (Schema conformance) | `parser.property.test.ts` | `arbitraryResumeText()`, `arbitraryParsedResume()` |
| 4 (Score range) | `evaluator.property.test.ts` | `arbitraryParsedResume()`, `arbitraryJobDescription()` |
| 5 (Skill gap enum) | `evaluator.property.test.ts` | `arbitraryEvaluationResult()` |
| 6 (Summary fields) | `evaluator.property.test.ts` | `arbitraryEvaluationInput()` |
| 7 (LLM retry count) | `evaluator.property.test.ts` | `arbitraryLLMFailureCount()` |
| 8 (DB retry count) | `db-writer.property.test.ts` | `arbitraryApplicationRecord()` |
| 9 (Storage URL exists) | `storage.property.test.ts` | `arbitraryApplicationRecord()` |
| 10 (Cascading delete) | `storage.property.test.ts` | `arbitraryApplicationRecord()` |
| 11 (Pagination + sort) | `api.property.test.ts` | `arbitraryPageRequest()`, `arbitraryApplicationList()` |
| 12 (Detail fields) | `api.property.test.ts` | `arbitraryCompleteApplication()` |
| 13 (Status validation) | `api.property.test.ts` | `fc.string()` (includes invalid values) |
| 14 (Audit log) | `audit.property.test.ts` | `arbitraryStatusUpdate()` |
| 15 (Auth enforcement) | `auth.property.test.ts` | `arbitraryProtectedRoute()` |
| 16 (RBAC enforcement) | `auth.property.test.ts` | `arbitraryAdminOperation()` |
| 17 (Pipeline logging) | `pipeline.property.test.ts` | `arbitraryStageTransition()` |
| 18 (Latency warning) | `pipeline.property.test.ts` | `arbitrarySlowProcessingRun()` |

**LLM calls in property tests are always mocked** to avoid cost and non-determinism. Integration tests cover real LLM behavior.

### Example-Based Unit Tests

Focus on specific behaviors, edge cases, and integration points:

- **Text Extractor**: Known PDF/DOCX fixtures; verify field extraction order and section preservation (Requirements 2.6, 2.7)
- **Resume Parser**: 3–5 representative resume fixtures (simple, complex, missing optional fields) (Requirement 2.1)
- **Evaluator**: Known resume/JD pairs with expected skill gaps (Requirement 4.1, 4.3)
- **LLM Client routing**: Verify `LLM_PROVIDER=ollama` routes to local endpoint (Requirement 5.5)
- **Auth middleware**: Expired JWT rejection; account lockout after 3 failed attempts (Requirements 9.4, 9.5)
- **Status update UI**: E2E test for optimistic UI update without page reload (Requirement 8.3)

### Integration Tests

Cover end-to-end flows with real or near-real infrastructure (test Supabase project):

- **Email ingestion**: Mock IMAP server → n8n → Processing Service → DB (Requirements 1.1, 1.5)
- **Full processing pipeline**: PDF upload → parse → evaluate → DB record (Requirements 3.3, 3.4, 6.1)
- **Benchmark evaluation**: Spearman correlation ≥ 0.7 on held-out dataset (Requirement 3.6)
- **Skill gap F1 benchmark**: F1 ≥ 0.75 on annotated dataset (Requirement 4.4)
- **Dashboard performance**: Response time ≤ 2s for 25-record page (Requirement 7.3)
- **Filter performance**: Response time ≤ 1s for filtered queries (Requirement 7.4)
- **Status persistence timing**: Status update reflected in DB within 2 seconds (Requirement 8.2)

### Smoke Tests

One-time configuration and setup verification:

- Inbox configuration supports multiple rows with distinct JD associations (Requirement 1.4)
- No automatic deletion policies on `applications` table or storage bucket (Requirement 6.4)
- Metrics endpoint exists and returns required fields with fresh data (Requirement 10.2)
- Operational logs retained for ≥ 30 days (Requirement 10.4)
- Schema compliance rate monitoring alert configured (Requirement 5.4)

### Accessibility Testing

- Automated: `axe-core` integrated into Vitest/Playwright test suite for WCAG 2.1 AA violations
- Manual: Screen reader testing (NVDA/VoiceOver) for key user flows (Requirement 7.5)
- Note: Full WCAG 2.1 AA compliance requires manual expert review; automated tools catch approximately 30–40% of issues
