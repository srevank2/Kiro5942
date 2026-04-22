-- AI Recruitment Platform: Login Attempts Table
-- Migration: 002_login_attempts.sql
-- Tracks failed login attempts for account lockout (Requirement 9.5)

-- ============================================================
-- Login Attempts
-- ============================================================
CREATE TABLE IF NOT EXISTS login_attempts (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_identifier  TEXT NOT NULL,          -- email address or user ID
  attempted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  success          BOOLEAN NOT NULL DEFAULT false,
  ip_address       TEXT                    -- optional, for audit purposes
);

-- Index for fast lookups by user identifier and time window
CREATE INDEX IF NOT EXISTS login_attempts_user_identifier_idx
  ON login_attempts (user_identifier, attempted_at DESC);

-- Index for cleanup jobs (purge old records)
CREATE INDEX IF NOT EXISTS login_attempts_attempted_at_idx
  ON login_attempts (attempted_at DESC);

-- ============================================================
-- Row Level Security
-- ============================================================

-- Enable RLS — only the service role can read/write login_attempts
ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;

-- No user-facing policies: all access goes through the service role key
-- (used by the Next.js API routes for lockout checking and recording).
