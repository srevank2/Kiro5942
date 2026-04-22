-- AI Recruitment Platform: Initial Database Schema
-- Migration: 001_initial_schema.sql
-- Requires: pgvector extension enabled in Supabase

-- Enable pgvector extension (must be done by a superuser in Supabase dashboard)
-- CREATE EXTENSION IF NOT EXISTS vector;

-- ============================================================
-- Job Descriptions
-- ============================================================
CREATE TABLE job_descriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  title         TEXT NOT NULL,
  content       TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- JD Embedding Chunks (for RAG)
-- ============================================================
CREATE TABLE jd_chunks (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_description_id  UUID NOT NULL REFERENCES job_descriptions(id) ON DELETE CASCADE,
  chunk_index         INTEGER NOT NULL,
  chunk_text          TEXT NOT NULL,
  embedding           VECTOR(1536),  -- OpenAI text-embedding-3-small dimension
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX ON jd_chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 100);

-- ============================================================
-- Application Records
-- ============================================================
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

-- ============================================================
-- Status Audit Log
-- ============================================================
CREATE TABLE application_status_audit (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id  UUID NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  previous_status TEXT,
  new_status      TEXT NOT NULL,
  changed_by      UUID NOT NULL,  -- Supabase auth.users.id
  changed_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============================================================
-- Inbox Configurations
-- ============================================================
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

-- ============================================================
-- Pipeline Event Log (Observability)
-- ============================================================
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

-- ============================================================
-- Row Level Security (RLS)
-- ============================================================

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
