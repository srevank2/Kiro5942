# Implementation Plan: AI Recruitment Platform

## Overview

Implement the end-to-end AI recruitment pipeline in TypeScript across four layers: Ingestion (n8n workflows), Processing (Node.js service), Persistence (Supabase/PostgreSQL + pgvector), and Presentation (Next.js dashboard). Tasks are ordered to build foundational infrastructure first, then the processing pipeline, then the API and dashboard, and finally wire everything together.

## Tasks

- [x] 1. Set up project structure, shared types, and database schema
  - Create monorepo or multi-package directory structure (`processing-service/`, `dashboard/`, `shared/`)
  - Define all shared TypeScript interfaces and types in `shared/types.ts`: `ParsedResume`, `WorkExperienceEntry`, `EducationEntry`, `ApplicationRecord`, `EvaluationResult`, `SkillGap`, `RecruiterSummary`, `ParseError`, `EvaluationError`, `InboxConfig`, `ExtractedText`
  - Write the PostgreSQL migration SQL file creating all tables: `job_descriptions`, `jd_chunks`, `applications`, `application_status_audit`, `inbox_configs`, `pipeline_events`
  - Add all indexes (match_score, received_at, status, ivfflat on embeddings) and RLS policies
  - Set up Vitest config (`vitest.config.ts`) and install `fast-check` for property-based tests
  - _Requirements: 2.1, 2.3, 3.1, 4.2, 5.1, 6.1, 8.4_

- [x] 2. Implement the Text Extractor
  - [x] 2.1 Implement `TextExtractor` class with `extract()` method
    - Install `pdf-parse` and `mammoth` npm packages
    - Implement PDF extraction branch using `pdf-parse`, preserving reading order
    - Implement DOCX extraction branch using `mammoth`, preserving section headings
    - Return `ExtractedText` with `rawText`, `pageCount`, and `extractionMethod`
    - _Requirements: 2.6, 2.7_

  - [x] 2.2 Write unit tests for TextExtractor
    - Test with known PDF and DOCX fixtures (simple, multi-page, section-heavy)
    - Verify field extraction order and section preservation
    - Test error handling for corrupted/empty buffers
    - _Requirements: 2.6, 2.7_

- [x] 3. Implement the LLM Client abstraction
  - [x] 3.1 Define `LLMClient` interface and implement `OpenAIClient`
    - Implement `complete<T>(prompt, schema)` using OpenAI `response_format: { type: "json_schema" }`
    - Implement `embed(text)` using OpenAI `text-embedding-3-small`
    - Read `LLM_PROVIDER` and `OPENAI_API_KEY` from environment
    - _Requirements: 5.3, 5.5_

  - [x] 3.2 Implement `OllamaClient` for local model support
    - Implement `complete<T>` and `embed` routing to local Ollama HTTP endpoint
    - Read `OLLAMA_BASE_URL` from environment
    - _Requirements: 5.5_

  - [x] 3.3 Implement LLM client factory
    - Export a `createLLMClient()` factory that reads `LLM_PROVIDER` and returns the correct implementation
    - _Requirements: 5.5_

  - [x] 3.4 Write unit tests for LLM client routing
    - Verify `LLM_PROVIDER=openai` routes to `OpenAIClient`
    - Verify `LLM_PROVIDER=ollama` routes to `OllamaClient` with correct base URL
    - _Requirements: 5.5_

- [x] 4. Implement the Resume Parser
  - [x] 4.1 Implement `ResumeParser` with `parse()` and `print()` methods
    - Define the `ParsedResume` JSON schema for LLM structured output
    - Implement `parse()`: send extracted text to LLM with schema, validate response, return `ParsedResume` or `ParseError`
    - Implement `print()`: serialize `ParsedResume` to canonical JSON string
    - Handle `EXTRACTION_FAILED`, `SCHEMA_VIOLATION`, and `EMPTY_CONTENT` error types
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [x] 4.2 Write property test: Parser round-trip preserves resume data (Property 1)
    - **Property 1: `parse(print(resume)) ≡ resume` for all valid `ParsedResume` objects**
    - **Validates: Requirements 2.4, 2.5**
    - Use `arbitraryParsedResume()` fast-check arbitrary; mock LLM to return the input
    - 100 iterations minimum

  - [x] 4.3 Write property test: Malformed input produces error and no partial record (Property 2)
    - **Property 2: Malformed/empty buffer → `ParseError`, no DB insert**
    - **Validates: Requirements 2.2**
    - Use `arbitraryMalformedBuffer()` arbitrary; assert `ParseError` returned and no write attempted

  - [x] 4.4 Write property test: Parser and printer output conforms to ParsedResume schema (Property 3)
    - **Property 3: Parser output and `print()` output both pass JSON schema validation**
    - **Validates: Requirements 2.3, 2.4**
    - Use `arbitraryResumeText()` and `arbitraryParsedResume()` arbitraries

  - [x] 4.5 Write unit tests for ResumeParser
    - Test 3–5 representative resume fixtures (simple, complex, missing optional fields)
    - Verify all required fields extracted correctly
    - _Requirements: 2.1_

- [x] 5. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 6. Implement the Embedding Generator and Semantic Matcher
  - [x] 6.1 Implement embedding generation utility
    - Wrap `LLMClient.embed()` with error handling and retry logic (3 attempts, exponential backoff)
    - _Requirements: 3.2_

  - [x] 6.2 Implement JD chunking and embedding pipeline
    - Write `chunkJobDescription(content: string): string[]` splitting JD text into overlapping chunks
    - Write `embedAndStoreJDChunks(jobDescriptionId, chunks)` inserting rows into `jd_chunks` with embeddings
    - _Requirements: 3.2_

  - [x] 6.3 Implement `SemanticMatcher` for RAG retrieval
    - Implement `findTopKChunks(resumeEmbedding, jobDescriptionId, k=5)` using pgvector cosine similarity query
    - Return ranked `jd_chunks` rows for injection into LLM prompt
    - _Requirements: 3.2_

  - [x] 6.4 Write unit tests for chunking and matcher
    - Test chunk boundary logic
    - Test cosine similarity query with mock Supabase client
    - _Requirements: 3.2_

- [x] 7. Implement the Evaluator
  - [x] 7.1 Implement `Evaluator.evaluate()` with RAG-grounded LLM call
    - Embed resume text, retrieve top-5 JD chunks via `SemanticMatcher`
    - Build system prompt injecting retrieved chunks as grounding context
    - Call LLM with `EvaluationResult` JSON schema as structured output
    - Validate response; retry up to 2 additional times on schema failure
    - Return `EvaluationResult` or `EvaluationError`
    - _Requirements: 3.1, 3.2, 4.1, 4.2, 5.1, 5.2, 5.3_

  - [x] 7.2 Write property test: Match score is always within valid range (Property 4)
    - **Property 4: `matchScore` ∈ [0, 100] for all valid inputs**
    - **Validates: Requirements 3.1**
    - Use `arbitraryParsedResume()` and `arbitraryJobDescription()`; mock LLM responses

  - [x] 7.3 Write property test: Skill gap classification is always a valid enum value (Property 5)
    - **Property 5: Every `SkillGap.classification` is `"missing"` or `"partial"`**
    - **Validates: Requirements 4.2**
    - Use `arbitraryEvaluationResult()` arbitrary

  - [x] 7.4 Write property test: Recruiter summary contains all required fields (Property 6)
    - **Property 6: `recruiterSummary` has all required fields with valid values**
    - **Validates: Requirements 5.1, 5.2**
    - Use `arbitraryEvaluationInput()` arbitrary; assert all fields present and non-empty

  - [x] 7.5 Write property test: LLM schema validation failure triggers exactly three total attempts (Property 7)
    - **Property 7: Exactly 3 LLM calls made when all responses fail schema validation**
    - **Validates: Requirements 5.3**
    - Use `arbitraryLLMFailureCount()` arbitrary; mock LLM to always return invalid schema

  - [x] 7.6 Write unit tests for Evaluator
    - Test known resume/JD pairs with expected skill gaps
    - Test empty JD skill requirements → empty skill gap list with note
    - _Requirements: 4.1, 4.3_

- [x] 8. Implement the DB Writer and pipeline event logging
  - [x] 8.1 Implement `DBWriter` for Application Record persistence
    - Implement `insertApplication(record)` with retry logic: up to 3 retries, exponential backoff (1s, 2s, 4s)
    - Implement `updateApplicationStage(id, stage, error?)` for processing stage transitions
    - Implement `insertPipelineEvent(event)` for structured pipeline logging
    - _Requirements: 6.1, 6.3, 10.1_

  - [x] 8.2 Implement processing stage transition logging
    - Call `insertPipelineEvent` at every stage transition: `ingested→extracting`, `extracting→parsing`, `parsing→evaluating`, `evaluating→complete`, and on any failure
    - Include `application_id`, `stage`, `outcome`, `occurred_at` in every event
    - _Requirements: 10.1_

  - [x] 8.3 Implement latency warning emission
    - Track elapsed time from processing start; if > 30 seconds, insert a `pipeline_events` row with `outcome = 'warning'` and elapsed time in metadata
    - _Requirements: 10.3_

  - [x] 8.4 Write property test: Database write failure triggers exactly four total write attempts (Property 8)
    - **Property 8: Exactly 4 DB write attempts (1 initial + 3 retries) before permanent failure**
    - **Validates: Requirements 6.3**
    - Use `arbitraryApplicationRecord()` arbitrary; mock DB to always throw

  - [x] 8.5 Write property test: Every pipeline stage transition produces a structured log entry (Property 17)
    - **Property 17: Every stage transition inserts a `pipeline_events` row with all required fields**
    - **Validates: Requirements 10.1**
    - Use `arbitraryStageTransition()` arbitrary

  - [x] 8.6 Write property test: Latency warning is emitted when processing exceeds 30 seconds (Property 18)
    - **Property 18: Slow runs (> 30s) always produce a `pipeline_events` warning entry**
    - **Validates: Requirements 10.3**
    - Use `arbitrarySlowProcessingRun()` arbitrary; mock timer

- [x] 9. Implement the Processing Service HTTP endpoint
  - [x] 9.1 Set up Express/Fastify server with `POST /process` route
    - Validate request body with Zod schema (`fileUrl`, `fileName`, `fileSize`, `mimeType`, `inboxId`, `senderEmail`, `receivedAt`)
    - Return `202 Accepted` with `{ applicationId, status: "processing" }` immediately
    - Spawn async processing pipeline without blocking the response
    - _Requirements: 1.1_

  - [x] 9.2 Wire the full processing pipeline in the service
    - Orchestrate: download file → `TextExtractor.extract()` → `ResumeParser.parse()` → `EmbeddingGenerator.embed()` → `SemanticMatcher.findTopKChunks()` → `Evaluator.evaluate()` → `DBWriter.insertApplication()`
    - Update `processing_stage` at each step via `DBWriter.updateApplicationStage()`
    - On any step failure, set `processing_stage = 'failed'`, store `processing_error`, log to `pipeline_events`
    - _Requirements: 2.2, 3.4, 6.1, 10.1_

  - [x] 9.3 Implement metrics endpoint `GET /metrics`
    - Return JSON with: `totalProcessed`, `successRate`, `avgMatchScoreLatencyMs`, `schemaComplianceRate`
    - Compute from `applications` and `pipeline_events` tables; cache result for up to 60 seconds
    - _Requirements: 10.2_

  - [x] 9.4 Write unit tests for Processing Service
    - Test `POST /process` returns 202 and correct body
    - Test pipeline error propagation sets correct `processing_stage`
    - Test metrics endpoint returns all required fields
    - _Requirements: 1.1, 10.2_

- [x] 10. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 11. Implement Supabase Storage integration and file lifecycle
  - [x] 11.1 Implement `StorageClient` for file upload and download
    - Implement `uploadFile(buffer, fileName, mimeType)` → returns storage URL
    - Implement `getSignedUrl(storageUrl)` → returns time-limited signed download URL
    - Implement `deleteFile(storageUrl)` with retry logic (3 attempts)
    - _Requirements: 6.2, 6.5, 7.2_

  - [x] 11.2 Implement cascading file deletion on Application Record delete
    - In the `DELETE /api/applications/[id]` handler, call `StorageClient.deleteFile()` after DB deletion
    - Log permanent storage deletion failure to `pipeline_events` and flag for manual cleanup
    - _Requirements: 6.5_

  - [x] 11.3 Write property test: Application Record storage URL references the persisted file (Property 9)
    - **Property 9: `file_storage_url` is non-empty and resolves to the original file in storage**
    - **Validates: Requirements 6.2**
    - Use `arbitraryApplicationRecord()` arbitrary; mock storage client

  - [x] 11.4 Write property test: Application Record deletion cascades to file deletion (Property 10)
    - **Property 10: Deleting an Application Record removes the associated file within 60 seconds**
    - **Validates: Requirements 6.5**
    - Use `arbitraryApplicationRecord()` arbitrary; assert `deleteFile` called with correct URL

- [x] 12. Implement Next.js API route handlers
  - [x] 12.1 Implement `GET /api/applications` with pagination, sorting, and filtering
    - Accept query params: `page`, `pageSize` (default 25), `sortBy` (`matchScore`|`receivedAt`|`candidateName`), `sortDir`, `status`, `minScore`, `maxScore`, `dateFrom`, `dateTo`
    - Query `applications` table via Supabase SSR client with RLS enforced
    - Return paginated response with `data`, `total`, `page`, `pageSize`
    - _Requirements: 7.1, 7.4_

  - [x] 12.2 Implement `GET /api/applications/[id]`
    - Return full Application Record including `parsedResume`, `matchScore`, `skillGaps`, `recruiterSummary`
    - Return 404 if not found
    - _Requirements: 7.2_

  - [x] 12.3 Implement `GET /api/applications/[id]/download`
    - Call `StorageClient.getSignedUrl()` and return the signed URL
    - _Requirements: 7.2_

  - [x] 12.4 Implement `PATCH /api/applications/[id]/status`
    - Validate new status with Zod enum (`New`|`Under Review`|`Advanced`|`On Hold`|`Rejected`)
    - Update `applications.status` and insert row into `application_status_audit`
    - Return 400 for invalid status values
    - _Requirements: 8.1, 8.2, 8.4_

  - [x] 12.5 Implement `DELETE /api/applications/[id]`
    - Restrict to `admin` role via middleware check; return 403 for `recruiter` role
    - Delete DB record and trigger `StorageClient.deleteFile()`
    - _Requirements: 6.5, 9.3_

  - [x] 12.6 Write property test: Paginated application list respects page size and sort order (Property 11)
    - **Property 11: Response contains ≤ 25 records; records ordered by requested sort field and direction**
    - **Validates: Requirements 7.1**
    - Use `arbitraryPageRequest()` and `arbitraryApplicationList()` arbitraries

  - [x] 12.7 Write property test: Application detail response contains all required fields (Property 12)
    - **Property 12: Detail response includes `candidateName`, `contactEmail`, `matchScore`, `skillGaps`, `recruiterSummary`, `downloadUrl`**
    - **Validates: Requirements 7.2**
    - Use `arbitraryCompleteApplication()` arbitrary

  - [x] 12.8 Write property test: Status update only accepts valid status values (Property 13)
    - **Property 13: Only valid status enum values accepted; all others return 400**
    - **Validates: Requirements 8.1**
    - Use `fc.string()` including invalid values; assert 400 for non-enum inputs

  - [x] 12.9 Write property test: Every status change produces a complete audit log entry (Property 14)
    - **Property 14: Every successful status update inserts one complete `application_status_audit` row**
    - **Validates: Requirements 8.4**
    - Use `arbitraryStatusUpdate()` arbitrary; assert audit row fields are all non-null

- [x] 13. Implement authentication middleware and RBAC
  - [x] 13.1 Set up Supabase Auth middleware for Next.js App Router
    - Implement `middleware.ts` using Supabase SSR to validate session on all protected routes
    - Redirect unauthenticated requests to `/login`; return 401 for API routes
    - _Requirements: 9.1, 9.2_

  - [x] 13.2 Implement role-based access control checks
    - Read user role from JWT claims; enforce `recruiter` vs `admin` role on route handlers
    - Return 403 for insufficient role on admin-only operations
    - _Requirements: 9.3_

  - [x] 13.3 Implement session expiry handling
    - Detect expired JWT in middleware; invalidate session and redirect to `/login`
    - _Requirements: 9.4_

  - [x] 13.4 Implement account lockout after 3 failed login attempts
    - Track failed attempts in a `login_attempts` table or Supabase Auth hook
    - Lock account for 15 minutes after 3 consecutive failures; log attempts with user identifier and timestamp
    - _Requirements: 9.5_

  - [x] 13.5 Write property test: Unauthenticated requests to protected routes are rejected (Property 15)
    - **Property 15: Requests with no/expired token receive 401 or redirect to `/login`**
    - **Validates: Requirements 9.1, 9.2**
    - Use `arbitraryProtectedRoute()` arbitrary; mock Supabase Auth to return no session

  - [x] 13.6 Write property test: Role-based access control is enforced on privileged operations (Property 16)
    - **Property 16: `recruiter`-role requests to admin-only operations receive 403**
    - **Validates: Requirements 9.3**
    - Use `arbitraryAdminOperation()` arbitrary; mock session with `recruiter` role

- [x] 14. Checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

- [x] 15. Build the Next.js Dashboard UI
  - [x] 15.1 Implement `/login` page with Supabase Auth UI
    - Render Supabase Auth UI component; redirect to `/` on successful login
    - _Requirements: 9.1_

  - [x] 15.2 Implement `ApplicationListPage` (`/`) with pagination, sorting, and filtering
    - Server Component fetching paginated applications via `GET /api/applications`
    - Render sortable table columns: candidate name, match score, submission date, status
    - Implement filter controls: match score range, date range, status dropdown
    - Default page size 25; render pagination controls
    - _Requirements: 7.1, 7.3, 7.4_

  - [x] 15.3 Implement `ApplicationDetailPage` (`/applications/[id]`)
    - Display candidate name, contact details, match score, skill gap list, recruiter summary
    - Render download link using signed URL from `GET /api/applications/[id]/download`
    - _Requirements: 7.2_

  - [x] 15.4 Implement inline status update with optimistic UI
    - Render status dropdown on detail page and list page
    - On change, optimistically update UI state and call `PATCH /api/applications/[id]/status`
    - Revert on error; reflect new status without full page reload
    - _Requirements: 8.1, 8.3_

  - [x] 15.5 Implement `AdminPage` (`/admin`) for configuration and user management
    - Restrict access to `admin` role; show inbox configuration list and user management
    - _Requirements: 9.3_

  - [x] 15.6 Write unit tests for Dashboard components
    - Test `ApplicationListPage` renders correct columns and pagination controls
    - Test `ApplicationDetailPage` renders all required fields
    - Test status dropdown triggers optimistic update and API call
    - _Requirements: 7.1, 7.2, 8.3_

  - [x] 15.7 Add axe-core accessibility checks to component tests
    - Integrate `axe-core` into Vitest/Playwright test suite
    - Run accessibility checks on `ApplicationListPage` and `ApplicationDetailPage`
    - _Requirements: 7.5_

- [x] 16. Configure n8n ingestion workflows
  - [x] 16.1 Create n8n workflow template for IMAP inbox monitoring
    - Configure IMAP Trigger node (poll every 60 seconds, filter unseen messages)
    - Add Attachment Filter function node: validate MIME type (PDF/DOCX) and size (≤ 10 MB)
    - Add Rejection Handler: HTTP node to send automated reply + log event for invalid/oversized attachments
    - _Requirements: 1.1, 1.2, 1.3_

  - [x] 16.2 Add Supabase Storage upload and Processing Service enqueue nodes
    - Add Supabase Storage node to upload raw file bytes; capture returned storage URL
    - Add HTTP Request node: `POST /process` to Processing Service with `fileUrl`, `fileName`, `fileSize`, `mimeType`, `inboxId`, `senderEmail`, `receivedAt`
    - _Requirements: 1.1, 1.4_

  - [x] 16.3 Add Inbox Health Monitor workflow
    - Create separate n8n Schedule trigger (every 5 minutes) pinging inbox
    - On failure, emit alert to operations notification channel via HTTP node
    - _Requirements: 1.5_

- [x] 17. Final integration wiring and end-to-end validation
  - [x] 17.1 Wire Processing Service into Docker Compose or deployment config
    - Create `docker-compose.yml` (or equivalent) with Processing Service, environment variables for `LLM_PROVIDER`, `OPENAI_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
    - _Requirements: 5.5_

  - [x] 17.2 Write integration tests for the full processing pipeline
    - Test: PDF upload → parse → evaluate → DB record created with all fields populated
    - Test: DOCX upload → parse → evaluate → DB record
    - Test: Malformed file → `ParseError` → no DB record inserted
    - Test: Missing JD config → pipeline halted, file preserved in storage
    - _Requirements: 3.3, 3.4, 6.1_

  - [x] 17.3 Write integration tests for Dashboard API performance
    - Test `GET /api/applications` response time ≤ 2s for 25-record page
    - Test filtered query response time ≤ 1s
    - _Requirements: 7.3, 7.4_

  - [x] 17.4 Write integration test for status persistence timing
    - Test status update reflected in DB within 2 seconds
    - _Requirements: 8.2_

- [x] 18. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP
- Each task references specific requirements for traceability
- Checkpoints at tasks 5, 10, 14, and 18 ensure incremental validation
- Property tests (Properties 1–18) validate universal correctness invariants using fast-check with 100 iterations minimum
- Unit tests validate specific examples and edge cases
- LLM calls in property tests are always mocked to avoid cost and non-determinism
