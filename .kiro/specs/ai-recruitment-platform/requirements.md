# Requirements Document

## Introduction

This document defines the requirements for an AI-powered recruitment platform that automates resume screening, improves evaluation consistency, and increases hiring efficiency. The platform ingests candidate resumes submitted via email (PDF or DOCX), runs them through an n8n-orchestrated pipeline, and uses Large Language Models (LLMs) to parse resumes, identify skill gaps, calculate match scores, and generate recruiter summaries. Results are stored in a PostgreSQL/Supabase database and surfaced through a secure React/Next.js recruiter dashboard.

## Glossary

- **Platform**: The end-to-end AI-powered recruitment system described in this document.
- **Pipeline**: The n8n-orchestrated automation workflow that processes incoming resumes from email ingestion through AI evaluation to database storage.
- **Resume**: A candidate-submitted document in PDF or DOCX format containing professional experience, skills, and qualifications.
- **Job Description (JD)**: A structured document defining the role requirements, required skills, and qualifications used as the evaluation target.
- **Match Score**: A numeric value between 0 and 100 representing the semantic similarity between a Resume and a Job Description.
- **Skill Gap**: A required skill present in the Job Description that is absent or insufficiently demonstrated in a Resume.
- **Recruiter Summary**: An AI-generated natural-language summary of a candidate's strengths, weaknesses, and overall fit for a role.
- **Application Record**: A database entry representing a single candidate's submission, including parsed resume data, Match Score, Skill Gaps, and Recruiter Summary.
- **Parser**: The component responsible for extracting structured data from raw Resume documents.
- **Evaluator**: The LLM-based component that computes Match Scores, identifies Skill Gaps, and generates Recruiter Summaries.
- **Dashboard**: The React/Next.js web interface used by hiring teams to review AI-generated insights and manage Application Records.
- **Recruiter**: A member of the hiring team who uses the Dashboard to review and act on candidate applications.
- **Object Storage**: Cloud-based file storage used to retain original Resume files.
- **Embedding**: A vector representation of text used for semantic similarity computation.
- **RAG**: Retrieval-Augmented Generation — a technique that grounds LLM responses in retrieved context documents (Job Descriptions).

---

## Requirements

### Requirement 1: Email Ingestion and Attachment Handling

**User Story:** As a Recruiter, I want the Platform to automatically collect resumes submitted by email, so that candidates can apply without requiring a separate portal.

#### Acceptance Criteria

1. WHEN an email with one or more PDF or DOCX attachments arrives at the monitored inbox, THE Pipeline SHALL extract each attachment and enqueue it for processing within 60 seconds of receipt.
2. WHEN an email arrives with no valid PDF or DOCX attachment, THE Pipeline SHALL log the event with the sender address, subject line, and timestamp, and SHALL send an automated reply notifying the sender that no valid attachment was detected.
3. WHEN an attachment exceeds 10 MB in size, THE Pipeline SHALL reject the attachment, log the rejection with the file name and size, and SHALL notify the sender that the file size limit was exceeded.
4. THE Pipeline SHALL support monitoring multiple email inboxes simultaneously, each associated with a distinct Job Description.
5. IF the email inbox becomes unreachable for more than 5 minutes, THEN THE Pipeline SHALL emit an alert to the configured operations notification channel.

---

### Requirement 2: Resume Parsing

**User Story:** As a Recruiter, I want the Platform to extract structured information from resumes, so that candidate data is consistently available for evaluation and search.

#### Acceptance Criteria

1. WHEN a valid Resume file is received, THE Parser SHALL extract the following fields: candidate full name, contact email, contact phone number, work experience entries (employer, title, start date, end date, description), education entries (institution, degree, field of study, graduation year), and a list of skills.
2. WHEN a Resume file is malformed or unreadable, THE Parser SHALL return a structured error object containing the file name, error type, and a human-readable description, and SHALL NOT store a partial Application Record.
3. THE Parser SHALL produce output conforming to a defined JSON schema for all successfully parsed resumes.
4. THE Pretty_Printer SHALL serialize any parsed Resume object back into a valid JSON document that conforms to the same schema.
5. FOR ALL valid Resume objects, parsing a Resume then printing it then parsing the printed output SHALL produce an equivalent Resume object (round-trip property).
6. WHEN a Resume is in DOCX format, THE Parser SHALL extract text content preserving section structure before applying field extraction.
7. WHEN a Resume is in PDF format, THE Parser SHALL extract text content preserving reading order before applying field extraction.

---

### Requirement 3: Semantic Matching and Score Calculation

**User Story:** As a Recruiter, I want each resume to receive a match score against the target job description, so that I can prioritize the most relevant candidates efficiently.

#### Acceptance Criteria

1. WHEN a parsed Resume is available and a Job Description is configured for the associated inbox, THE Evaluator SHALL compute a Match Score between 0 and 100 for the Resume against the Job Description.
2. THE Evaluator SHALL use vector Embeddings and RAG to ground the Match Score computation in the specific content of the Job Description.
3. WHEN the same Resume and Job Description are evaluated twice under identical conditions, THE Evaluator SHALL produce Match Scores with a variance of less than 5 percentage points between evaluations.
4. THE Evaluator SHALL complete Match Score computation within 30 seconds of receiving a parsed Resume under normal operating conditions.
5. WHEN a Job Description is not configured for an inbox, THE Pipeline SHALL log the missing configuration and SHALL halt processing for that submission without discarding the original Resume file.
6. THE Evaluator SHALL achieve a Spearman rank correlation of at least 0.7 between its Match Scores and human-assigned relevance rankings on a held-out benchmark dataset of at least 50 resume–JD pairs.

---

### Requirement 4: Skill Gap Identification

**User Story:** As a Recruiter, I want to see which required skills a candidate is missing, so that I can make informed decisions about fit and potential training needs.

#### Acceptance Criteria

1. WHEN a Match Score is computed, THE Evaluator SHALL produce a Skill Gap list identifying each required skill from the Job Description that is absent or insufficiently demonstrated in the Resume.
2. THE Evaluator SHALL classify each identified Skill Gap as either "missing" (not mentioned in the Resume) or "partial" (mentioned but below the required proficiency level indicated in the Job Description).
3. WHEN the Job Description contains no explicit skill requirements, THE Evaluator SHALL return an empty Skill Gap list and SHALL record a note indicating that no skill requirements were found.
4. THE Evaluator SHALL achieve an F1 score of at least 0.75 for Skill Gap identification on a held-out benchmark dataset compared to human-annotated ground truth.

---

### Requirement 5: Recruiter Summary Generation

**User Story:** As a Recruiter, I want an AI-generated summary of each candidate, so that I can quickly understand their strengths and weaknesses without reading the full resume.

#### Acceptance Criteria

1. WHEN a Match Score and Skill Gap list are available for a Resume, THE Evaluator SHALL generate a Recruiter Summary in English containing: an overall fit assessment, a list of the candidate's top three strengths relative to the Job Description, a list of the identified Skill Gaps, and a recommended next action (advance, hold, or reject).
2. THE Evaluator SHALL produce the Recruiter Summary as a structured JSON object conforming to a defined schema, with all natural-language fields populated.
3. WHEN the LLM returns a response that does not conform to the required JSON schema, THE Evaluator SHALL retry the request up to two additional times before recording a schema compliance failure for that Application Record.
4. THE Evaluator SHALL achieve a schema compliance rate of at least 99% across all processed resumes in production.
5. WHERE a locally hosted LLM model is configured, THE Evaluator SHALL route all inference requests to the local model endpoint instead of a cloud-hosted API.

---

### Requirement 6: Data Storage and File Retention

**User Story:** As a Recruiter, I want all application data and original resume files to be stored reliably, so that I can access historical records and audit AI decisions.

#### Acceptance Criteria

1. WHEN an Application Record is fully processed (Match Score, Skill Gaps, and Recruiter Summary are all available), THE Platform SHALL persist the Application Record to the PostgreSQL database within 5 seconds of processing completion.
2. THE Platform SHALL store the original Resume file in Object Storage and SHALL record the storage URL in the corresponding Application Record.
3. WHEN a database write fails, THE Platform SHALL retry the write up to three times with exponential backoff before logging a permanent failure and alerting the operations notification channel.
4. THE Platform SHALL retain Application Records and original Resume files for a minimum of 12 months from the date of submission.
5. WHEN an Application Record is deleted by an authorized Recruiter, THE Platform SHALL also delete the associated Resume file from Object Storage within 60 seconds.

---

### Requirement 7: Recruiter Dashboard — Application Review

**User Story:** As a Recruiter, I want a web interface to review AI-generated candidate insights, so that I can efficiently manage the hiring pipeline.

#### Acceptance Criteria

1. THE Dashboard SHALL display a paginated list of Application Records, sortable by Match Score, submission date, and candidate name, with a default page size of 25 records.
2. WHEN a Recruiter selects an Application Record, THE Dashboard SHALL display the candidate's full name, contact details, Match Score, Skill Gap list, Recruiter Summary, and a link to download the original Resume file.
3. THE Dashboard SHALL render the initial application list within 2 seconds for pages containing up to 25 records under normal network conditions.
4. WHEN a Recruiter applies a filter (by Match Score range, submission date range, or application status), THE Dashboard SHALL update the displayed list within 1 second.
5. THE Dashboard SHALL be accessible to users with disabilities in compliance with WCAG 2.1 Level AA guidelines.

---

### Requirement 8: Application Status Management

**User Story:** As a Recruiter, I want to update the status of each application, so that the team can track where each candidate is in the hiring process.

#### Acceptance Criteria

1. THE Dashboard SHALL allow a Recruiter to set the status of an Application Record to one of the following values: "New", "Under Review", "Advanced", "On Hold", or "Rejected".
2. WHEN a Recruiter updates an application status, THE Platform SHALL persist the new status and the Recruiter's user identifier to the Application Record within 2 seconds.
3. WHEN an application status is updated, THE Dashboard SHALL reflect the new status without requiring a full page reload.
4. THE Platform SHALL maintain a full audit log of all status changes, recording the previous status, new status, Recruiter user identifier, and timestamp for each change.

---

### Requirement 9: Authentication and Authorization

**User Story:** As a system administrator, I want access to the Dashboard to be restricted to authorized personnel, so that candidate data is protected from unauthorized access.

#### Acceptance Criteria

1. THE Dashboard SHALL require all users to authenticate before accessing any application data.
2. WHEN an unauthenticated user attempts to access a protected Dashboard route, THE Dashboard SHALL redirect the user to the login page.
3. THE Platform SHALL enforce role-based access control with at least two roles: "Recruiter" (read and status-update access) and "Admin" (full access including deletion and configuration).
4. WHEN a user session expires, THE Dashboard SHALL invalidate the session token and SHALL require the user to re-authenticate before accessing protected resources.
5. IF a user submits invalid credentials three consecutive times, THEN THE Platform SHALL temporarily lock the account for 15 minutes and SHALL log the failed attempts with the user identifier and timestamp.

---

### Requirement 10: Observability and Performance Monitoring

**User Story:** As a system administrator, I want the Platform to expose operational metrics and logs, so that I can monitor health, diagnose failures, and verify SLA compliance.

#### Acceptance Criteria

1. THE Platform SHALL emit structured logs for every Pipeline stage transition, including stage name, Application Record identifier, timestamp, and outcome (success or failure).
2. THE Platform SHALL expose a metrics endpoint reporting: total resumes processed, processing success rate, average Match Score computation latency, and schema compliance rate, updated at least every 60 seconds.
3. WHEN end-to-end processing latency for a single resume exceeds 30 seconds, THE Platform SHALL log a latency warning including the Application Record identifier and the elapsed time.
4. THE Platform SHALL retain operational logs for a minimum of 30 days.
