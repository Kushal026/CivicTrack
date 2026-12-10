-- PART 1: Run this FIRST by itself in Supabase SQL Editor and click Run.
-- (PostgreSQL requires new enum values to be committed before they are referenced.)

DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('citizen', 'admin', 'field_worker');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.issue_status AS ENUM (
    'submitted',
    'under_review',
    'verified',
    'assigned',
    'in_progress',
    'resolved',
    'closed',
    'rejected',
    'reopened'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'under_review';
ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'closed';
ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'reopened';

DO $$ BEGIN
  CREATE TYPE public.issue_priority AS ENUM ('low', 'medium', 'high', 'critical');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.work_status AS ENUM (
    'assigned',
    'accepted',
    'in_progress',
    'work_completed',
    'awaiting_verification',
    'verified'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE public.worker_availability AS ENUM (
    'available',
    'busy',
    'on_leave',
    'offline'
  );
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
