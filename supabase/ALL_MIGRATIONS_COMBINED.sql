
-- ============================================================================
-- MIGRATION: 20251105143333_ece3bbbd-ff65-49b1-a12f-5231f83ae4ca.sql
-- ============================================================================
-- Create profiles table for user data
CREATE TABLE public.profiles (
  id UUID NOT NULL PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  name TEXT,
  email TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Enable RLS on profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- Profiles policies
CREATE POLICY "Users can view their own profile"
  ON public.profiles
  FOR SELECT
  USING (auth.uid() = id);

CREATE POLICY "Users can update their own profile"
  ON public.profiles
  FOR UPDATE
  USING (auth.uid() = id);

CREATE POLICY "Users can insert their own profile"
  ON public.profiles
  FOR INSERT
  WITH CHECK (auth.uid() = id);

-- Create issues table
CREATE TABLE public.issues (
  id UUID NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  image_url TEXT,
  latitude DOUBLE PRECISION NOT NULL,
  longitude DOUBLE PRECISION NOT NULL,
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  upvotes INTEGER NOT NULL DEFAULT 0
);

-- Enable RLS on issues
ALTER TABLE public.issues ENABLE ROW LEVEL SECURITY;

-- Issues policies - anyone can view
CREATE POLICY "Anyone can view issues"
  ON public.issues
  FOR SELECT
  USING (true);

CREATE POLICY "Authenticated users can create issues"
  ON public.issues
  FOR INSERT
  WITH CHECK (auth.uid() = created_by);

CREATE POLICY "Users can update their own issues"
  ON public.issues
  FOR UPDATE
  USING (auth.uid() = created_by);

CREATE POLICY "Users can delete their own issues"
  ON public.issues
  FOR DELETE
  USING (auth.uid() = created_by);

-- Create votes table
CREATE TABLE public.votes (
  id UUID NOT NULL PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, issue_id)
);

-- Enable RLS on votes
ALTER TABLE public.votes ENABLE ROW LEVEL SECURITY;

-- Votes policies
CREATE POLICY "Anyone can view votes"
  ON public.votes
  FOR SELECT
  USING (true);

CREATE POLICY "Authenticated users can create votes"
  ON public.votes
  FOR INSERT
  WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own votes"
  ON public.votes
  FOR DELETE
  USING (auth.uid() = user_id);

-- Create storage bucket for issue images
INSERT INTO storage.buckets (id, name, public)
VALUES ('issue-images', 'issue-images', true);

-- Storage policies
CREATE POLICY "Anyone can view issue images"
  ON storage.objects
  FOR SELECT
  USING (bucket_id = 'issue-images');

CREATE POLICY "Authenticated users can upload issue images"
  ON storage.objects
  FOR INSERT
  WITH CHECK (bucket_id = 'issue-images' AND auth.uid() IS NOT NULL);

CREATE POLICY "Users can update their own images"
  ON storage.objects
  FOR UPDATE
  USING (bucket_id = 'issue-images' AND auth.uid() IS NOT NULL);

CREATE POLICY "Users can delete their own images"
  ON storage.objects
  FOR DELETE
  USING (bucket_id = 'issue-images' AND auth.uid() IS NOT NULL);

-- Function to handle new user signup
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, name, email)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'name',
    NEW.email
  );
  RETURN NEW;
END;
$$;

-- Trigger to create profile on signup
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_user();

-- Function to update upvote count
CREATE OR REPLACE FUNCTION public.update_upvote_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    UPDATE public.issues
    SET upvotes = upvotes + 1
    WHERE id = NEW.issue_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.issues
    SET upvotes = upvotes - 1
    WHERE id = OLD.issue_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

-- Trigger to automatically update upvotes
CREATE TRIGGER on_vote_change
  AFTER INSERT OR DELETE ON public.votes
  FOR EACH ROW
  EXECUTE FUNCTION public.update_upvote_count();

-- ============================================================================
-- MIGRATION: 20251119171220_4e9c29ec-21db-486d-a433-7abe0f83452b.sql
-- ============================================================================
-- Add issue_type column to issues table
ALTER TABLE public.issues 
ADD COLUMN issue_type TEXT;

-- Create index for faster queries on issue_type
CREATE INDEX idx_issues_issue_type ON public.issues(issue_type);

-- Add a view for most reported issues
CREATE OR REPLACE VIEW public.most_reported_issues AS
SELECT 
  issue_type,
  COUNT(*) as report_count
FROM public.issues
WHERE issue_type IS NOT NULL
GROUP BY issue_type
ORDER BY report_count DESC
LIMIT 10;

-- ============================================================================
-- MIGRATION: 20251119171301_a0a123ed-6736-4c16-ab07-7d04e6a5d8e1.sql
-- ============================================================================
-- Fix the security definer view by recreating without SECURITY DEFINER
DROP VIEW IF EXISTS public.most_reported_issues;

CREATE OR REPLACE VIEW public.most_reported_issues 
WITH (security_invoker = true) AS
SELECT 
  issue_type,
  COUNT(*) as report_count
FROM public.issues
WHERE issue_type IS NOT NULL
GROUP BY issue_type
ORDER BY report_count DESC
LIMIT 10;

-- ============================================================================
-- MIGRATION: 20261209123000_civictrack_rbac_and_resolution.sql
-- ============================================================================
-- CivicTrack RBAC, Resolution Lifecycle, Departments, Feedback, and Hardened RLS

-- 1. Create role, status, and priority enums
DO $$ BEGIN
  CREATE TYPE public.app_role AS ENUM ('citizen', 'admin', 'field_worker');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.issue_status AS ENUM (
    'submitted',
    'verified',
    'assigned',
    'in_progress',
    'resolved',
    'rejected'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.issue_priority AS ENUM ('low', 'medium', 'high', 'critical');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Departments table
CREATE TABLE IF NOT EXISTS public.departments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL UNIQUE,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;

INSERT INTO public.departments (name, description) VALUES
  ('Roads & Infrastructure', 'Potholes, road surface damage, sidewalks, and signage'),
  ('Sanitation & Waste', 'Garbage collection, illegal dumping, and public cleanliness'),
  ('Street Lighting', 'Non-functional streetlights and public area lighting'),
  ('Water & Drainage', 'Water pipe leakages, open manholes, and storm drainage'),
  ('Public Safety', 'Stray animal hazards, illegal parking, and obstructions')
ON CONFLICT (name) DO NOTHING;

-- 3. Extend profiles table
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS phone TEXT,
  ADD COLUMN IF NOT EXISTS address TEXT,
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 4. User roles table (single authoritative role per user)
CREATE TABLE IF NOT EXISTS public.user_roles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL UNIQUE REFERENCES public.profiles(id) ON DELETE CASCADE,
  role public.app_role NOT NULL DEFAULT 'citizen',
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.user_roles ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_user_roles_role ON public.user_roles(role);

-- Backfill existing profiles as citizens if they have no role row
INSERT INTO public.user_roles (user_id, role)
SELECT p.id, 'citizen'::public.app_role
FROM public.profiles p
WHERE NOT EXISTS (
  SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.id
);

-- 5. Security-definer role helper functions
CREATE OR REPLACE FUNCTION public.get_user_role(_user_id UUID)
RETURNS public.app_role
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT COALESCE(
    (SELECT role FROM public.user_roles WHERE user_id = _user_id LIMIT 1),
    'citizen'::public.app_role
  );
$$;

CREATE OR REPLACE FUNCTION public.has_role(_user_id UUID, _role public.app_role)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles
    WHERE user_id = _user_id AND role = _role
  );
$$;

CREATE OR REPLACE FUNCTION public.is_admin(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'admin'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION public.is_field_worker(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT public.has_role(_user_id, 'field_worker'::public.app_role);
$$;

-- 6. Update handle_new_user() to assign default citizen role securely
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, name, email)
  VALUES (
    NEW.id,
    NEW.raw_user_meta_data->>'name',
    NEW.email
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'citizen'::public.app_role)
  ON CONFLICT (user_id) DO NOTHING;

  RETURN NEW;
END;
$$;

-- 7. Extend issues table for resolution tracking and validation
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS status public.issue_status NOT NULL DEFAULT 'submitted',
  ADD COLUMN IF NOT EXISTS priority public.issue_priority NOT NULL DEFAULT 'medium',
  ADD COLUMN IF NOT EXISTS department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS assigned_to UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS deadline TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS verified_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS resolution_notes TEXT,
  ADD COLUMN IF NOT EXISTS before_image_url TEXT,
  ADD COLUMN IF NOT EXISTS after_image_url TEXT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_issues_status ON public.issues(status);
CREATE INDEX IF NOT EXISTS idx_issues_priority ON public.issues(priority);
CREATE INDEX IF NOT EXISTS idx_issues_department_id ON public.issues(department_id);
CREATE INDEX IF NOT EXISTS idx_issues_assigned_to ON public.issues(assigned_to);
CREATE INDEX IF NOT EXISTS idx_issues_created_by ON public.issues(created_by);

-- Add validation constraints safely
DO $$ BEGIN
  ALTER TABLE public.issues
    ADD CONSTRAINT issues_latitude_range CHECK (latitude >= -90 AND latitude <= 90);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.issues
    ADD CONSTRAINT issues_longitude_range CHECK (longitude >= -180 AND longitude <= 180);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.issues
    ADD CONSTRAINT issues_title_length CHECK (char_length(trim(title)) >= 3 AND char_length(title) <= 200);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE public.issues
    ADD CONSTRAINT issues_description_length CHECK (char_length(trim(description)) >= 10 AND char_length(description) <= 4000);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 8. Issue updates / completion reports timeline
CREATE TABLE IF NOT EXISTS public.issue_updates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  author_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  author_role public.app_role NOT NULL,
  status_from public.issue_status,
  status_to public.issue_status,
  comment TEXT NOT NULL CHECK (char_length(trim(comment)) >= 1 AND char_length(comment) <= 2000),
  before_image_url TEXT,
  after_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.issue_updates ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_issue_updates_issue_id ON public.issue_updates(issue_id);

-- 9. Citizen post-resolution feedback
CREATE TABLE IF NOT EXISTS public.issue_feedback (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL UNIQUE REFERENCES public.issues(id) ON DELETE CASCADE,
  citizen_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL CHECK (rating >= 1 AND rating <= 5),
  comment TEXT CHECK (comment IS NULL OR char_length(comment) <= 1000),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.issue_feedback ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_issue_feedback_citizen_id ON public.issue_feedback(citizen_id);

-- 10. Update upvote trigger to signal internal update
CREATE OR REPLACE FUNCTION public.update_upvote_count()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  PERFORM set_config('civictrack.internal_vote_update', 'true', true);
  IF TG_OP = 'INSERT' THEN
    UPDATE public.issues
    SET upvotes = upvotes + 1
    WHERE id = NEW.issue_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    UPDATE public.issues
    SET upvotes = GREATEST(0, upvotes - 1)
    WHERE id = OLD.issue_id;
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

-- 11. Enforce issue insert defaults and column-level update permissions
CREATE OR REPLACE FUNCTION public.enforce_issue_insert_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    NEW.status := 'submitted'::public.issue_status;
    NEW.priority := 'medium'::public.issue_priority;
    NEW.upvotes := 0;
    NEW.department_id := NULL;
    NEW.assigned_to := NULL;
    NEW.deadline := NULL;
    NEW.verified_by := NULL;
    NEW.verified_at := NULL;
    NEW.resolved_at := NULL;
    NEW.resolution_notes := NULL;
    NEW.before_image_url := NULL;
    NEW.after_image_url := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_issue_insert_defaults ON public.issues;
CREATE TRIGGER trg_enforce_issue_insert_defaults
  BEFORE INSERT ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_issue_insert_defaults();

CREATE OR REPLACE FUNCTION public.enforce_issue_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
BEGIN
  -- Allow internal upvote trigger updates
  IF current_setting('civictrack.internal_vote_update', true) = 'true' THEN
    RETURN NEW;
  END IF;

  -- Protect upvotes from manual tampering
  IF NEW.upvotes IS DISTINCT FROM OLD.upvotes THEN
    RAISE EXCEPTION 'upvotes cannot be modified directly';
  END IF;

  NEW.updated_at := NOW();

  -- Admins may update administrative and workflow fields
  IF public.is_admin(caller_id) THEN
    IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.verified_by := COALESCE(NEW.verified_by, caller_id);
      NEW.verified_at := COALESCE(NEW.verified_at, NOW());
    END IF;
    IF NEW.status = 'resolved'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;
    RETURN NEW;
  END IF;

  -- Field workers may only update status/resolution fields on issues assigned to them
  IF public.is_field_worker(caller_id) AND OLD.assigned_to = caller_id THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at THEN
      RAISE EXCEPTION 'Field workers cannot modify administrative or reporter fields';
    END IF;

    IF NEW.status NOT IN ('assigned'::public.issue_status, 'in_progress'::public.issue_status, 'resolved'::public.issue_status) THEN
      RAISE EXCEPTION 'Field workers can only set status to assigned, in_progress, or resolved';
    END IF;

    IF NEW.status = 'resolved'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := NOW();
    END IF;

    RETURN NEW;
  END IF;

  -- Citizens may only edit their own unverified ('submitted') issues' descriptive fields
  IF OLD.created_by = caller_id AND OLD.status = 'submitted'::public.issue_status THEN
    IF NEW.status IS DISTINCT FROM OLD.status
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
      OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
      OR NEW.before_image_url IS DISTINCT FROM OLD.before_image_url
      OR NEW.after_image_url IS DISTINCT FROM OLD.after_image_url THEN
      RAISE EXCEPTION 'Citizens cannot modify status or resolution fields';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Unauthorized issue update';
END;
$$;

DROP TRIGGER IF EXISTS trg_enforce_issue_update_permissions ON public.issues;
CREATE TRIGGER trg_enforce_issue_update_permissions
  BEFORE UPDATE ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_issue_update_permissions();

-- 12. RLS Policies

-- Departments
DROP POLICY IF EXISTS "Anyone can view departments" ON public.departments;
CREATE POLICY "Anyone can view departments"
  ON public.departments FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admins can manage departments" ON public.departments;
CREATE POLICY "Admins can manage departments"
  ON public.departments FOR ALL
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- Profiles
DROP POLICY IF EXISTS "Admins can view all profiles" ON public.profiles;
CREATE POLICY "Admins can view all profiles"
  ON public.profiles FOR SELECT
  USING (public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins can update any profile" ON public.profiles;
CREATE POLICY "Admins can update any profile"
  ON public.profiles FOR UPDATE
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- User Roles
DROP POLICY IF EXISTS "Users can view own role" ON public.user_roles;
CREATE POLICY "Users can view own role"
  ON public.user_roles FOR SELECT
  USING (auth.uid() = user_id OR public.is_admin(auth.uid()));

DROP POLICY IF EXISTS "Admins can manage roles" ON public.user_roles;
CREATE POLICY "Admins can manage roles"
  ON public.user_roles FOR ALL
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- Issues (replace permissive update/delete policies)
DROP POLICY IF EXISTS "Users can update their own issues" ON public.issues;
DROP POLICY IF EXISTS "Users can delete their own issues" ON public.issues;

CREATE POLICY "Citizens can update own submitted issues"
  ON public.issues FOR UPDATE
  USING (auth.uid() = created_by AND status = 'submitted'::public.issue_status)
  WITH CHECK (auth.uid() = created_by AND status = 'submitted'::public.issue_status);

CREATE POLICY "Field workers can update assigned issues"
  ON public.issues FOR UPDATE
  USING (public.is_field_worker(auth.uid()) AND assigned_to = auth.uid())
  WITH CHECK (public.is_field_worker(auth.uid()) AND assigned_to = auth.uid());

CREATE POLICY "Admins can update any issue"
  ON public.issues FOR UPDATE
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

CREATE POLICY "Citizens can delete own submitted issues or admins"
  ON public.issues FOR DELETE
  USING (
    (auth.uid() = created_by AND status = 'submitted'::public.issue_status)
    OR public.is_admin(auth.uid())
  );

-- Issue Updates
DROP POLICY IF EXISTS "Anyone can view issue updates" ON public.issue_updates;
CREATE POLICY "Anyone can view issue updates"
  ON public.issue_updates FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Authorized users can add issue updates" ON public.issue_updates;
CREATE POLICY "Authorized users can add issue updates"
  ON public.issue_updates FOR INSERT
  WITH CHECK (
    auth.uid() = author_id
    AND (
      public.is_admin(auth.uid())
      OR (
        public.is_field_worker(auth.uid())
        AND EXISTS (
          SELECT 1 FROM public.issues i
          WHERE i.id = issue_id AND i.assigned_to = auth.uid()
        )
      )
      OR EXISTS (
        SELECT 1 FROM public.issues i
        WHERE i.id = issue_id AND i.created_by = auth.uid()
      )
    )
  );

-- Issue Feedback
DROP POLICY IF EXISTS "Users can view relevant feedback" ON public.issue_feedback;
CREATE POLICY "Users can view relevant feedback"
  ON public.issue_feedback FOR SELECT
  USING (
    auth.uid() = citizen_id
    OR public.is_admin(auth.uid())
    OR (
      public.is_field_worker(auth.uid())
      AND EXISTS (
        SELECT 1 FROM public.issues i
        WHERE i.id = issue_id AND i.assigned_to = auth.uid()
      )
    )
  );

DROP POLICY IF EXISTS "Citizens can submit feedback on resolved own issues" ON public.issue_feedback;
CREATE POLICY "Citizens can submit feedback on resolved own issues"
  ON public.issue_feedback FOR INSERT
  WITH CHECK (
    auth.uid() = citizen_id
    AND EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = issue_id
        AND i.created_by = auth.uid()
        AND i.status = 'resolved'::public.issue_status
    )
  );

-- Harden Storage RLS for issue-images
DROP POLICY IF EXISTS "Authenticated users can upload issue images" ON storage.objects;
DROP POLICY IF EXISTS "Users can update their own images" ON storage.objects;
DROP POLICY IF EXISTS "Users can delete their own images" ON storage.objects;

CREATE POLICY "Authenticated users can upload to own folder"
  ON storage.objects FOR INSERT
  WITH CHECK (
    bucket_id = 'issue-images'
    AND auth.uid() IS NOT NULL
    AND (storage.foldername(name))[1] = auth.uid()::text
  );

CREATE POLICY "Users can update own issue images"
  ON storage.objects FOR UPDATE
  USING (
    bucket_id = 'issue-images'
    AND (owner = auth.uid() OR (storage.foldername(name))[1] = auth.uid()::text)
  );

CREATE POLICY "Users can delete own issue images or admins"
  ON storage.objects FOR DELETE
  USING (
    bucket_id = 'issue-images'
    AND (
      owner = auth.uid()
      OR (storage.foldername(name))[1] = auth.uid()::text
      OR public.is_admin(auth.uid())
    )
  );


-- ============================================================================
-- MIGRATION: 20261209210000_civictrack_complaint_lifecycle.sql
-- ============================================================================
-- CivicTrack Complete Complaint Lifecycle Migration
-- Adds: under_review, closed, reopened statuses; unique complaint_code;
-- location_address; rejection_reason; initial submission audit log; and reopen permissions.

-- 1. Extend issue_status enum
ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'under_review' AFTER 'submitted';
ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'closed' AFTER 'resolved';
ALTER TYPE public.issue_status ADD VALUE IF NOT EXISTS 'reopened' AFTER 'rejected';

-- 2. Sequence and unique complaint_code generator (e.g. CT-2026-0001)
CREATE SEQUENCE IF NOT EXISTS public.complaint_code_seq START 1;

ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS complaint_code TEXT,
  ADD COLUMN IF NOT EXISTS location_address TEXT,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

CREATE OR REPLACE FUNCTION public.generate_complaint_code()
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  seq_val BIGINT;
BEGIN
  seq_val := nextval('public.complaint_code_seq');
  RETURN 'CT-' || to_char(NOW(), 'YYYY') || '-' || lpad(seq_val::TEXT, 4, '0');
END;
$$;

-- Backfill existing issues without complaint_code
UPDATE public.issues
SET complaint_code = public.generate_complaint_code()
WHERE complaint_code IS NULL;

ALTER TABLE public.issues
  ALTER COLUMN complaint_code SET DEFAULT public.generate_complaint_code(),
  ALTER COLUMN complaint_code SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_issues_complaint_code ON public.issues(complaint_code);

-- 3. Ensure initial submission is automatically recorded in issue_updates
CREATE OR REPLACE FUNCTION public.log_initial_issue_submission()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.issue_updates (
    issue_id,
    author_id,
    author_role,
    status_from,
    status_to,
    comment
  ) VALUES (
    NEW.id,
    NEW.created_by,
    public.get_user_role(NEW.created_by),
    NULL,
    NEW.status,
    'Complaint submitted (' || NEW.complaint_code || ').'
  );
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_initial_issue_submission ON public.issues;
CREATE TRIGGER trg_log_initial_issue_submission
  AFTER INSERT ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.log_initial_issue_submission();

-- 4. Update insert defaults trigger so complaint_code cannot be spoofed
CREATE OR REPLACE FUNCTION public.enforce_issue_insert_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.complaint_code IS NULL OR char_length(trim(NEW.complaint_code)) = 0 THEN
    NEW.complaint_code := public.generate_complaint_code();
  END IF;

  IF NOT public.is_admin(auth.uid()) THEN
    NEW.complaint_code := public.generate_complaint_code();
    NEW.status := 'submitted'::public.issue_status;
    NEW.priority := 'medium'::public.issue_priority;
    NEW.upvotes := 0;
    NEW.department_id := NULL;
    NEW.assigned_to := NULL;
    NEW.deadline := NULL;
    NEW.verified_by := NULL;
    NEW.verified_at := NULL;
    NEW.resolved_at := NULL;
    NEW.resolution_notes := NULL;
    NEW.rejection_reason := NULL;
    NEW.before_image_url := NULL;
    NEW.after_image_url := NULL;
  END IF;
  RETURN NEW;
END;
$$;

-- 5. Update issue update permissions to support full lifecycle, rejection reason, and citizen reopen
CREATE OR REPLACE FUNCTION public.enforce_issue_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
BEGIN
  IF current_setting('civictrack.internal_vote_update', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.upvotes IS DISTINCT FROM OLD.upvotes THEN
    RAISE EXCEPTION 'upvotes cannot be modified directly';
  END IF;

  IF NEW.complaint_code IS DISTINCT FROM OLD.complaint_code THEN
    RAISE EXCEPTION 'complaint_code is immutable';
  END IF;

  NEW.updated_at := NOW();

  -- Administrators: full lifecycle management
  IF public.is_admin(caller_id) THEN
    IF NEW.status = 'rejected'::public.issue_status
      AND (NEW.rejection_reason IS NULL OR char_length(trim(NEW.rejection_reason)) < 5) THEN
      RAISE EXCEPTION 'A rejection reason (at least 5 characters) is required when rejecting a complaint';
    END IF;

    IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.verified_by := COALESCE(NEW.verified_by, caller_id);
      NEW.verified_at := COALESCE(NEW.verified_at, NOW());
    END IF;

    IF NEW.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Field Workers: update assigned complaints
  IF public.is_field_worker(caller_id) AND OLD.assigned_to = caller_id THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude
      OR NEW.location_address IS DISTINCT FROM OLD.location_address
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'Field workers cannot modify administrative or reporter fields';
    END IF;

    IF NEW.status NOT IN ('assigned'::public.issue_status, 'in_progress'::public.issue_status, 'resolved'::public.issue_status) THEN
      RAISE EXCEPTION 'Field workers can only set status to assigned, in_progress, or resolved';
    END IF;

    IF NEW.status = 'resolved'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := NOW();
    END IF;

    RETURN NEW;
  END IF;

  -- Citizens: edit own submitted issues OR reopen own resolved/closed issues
  IF OLD.created_by = caller_id THEN
    IF OLD.status = 'submitted'::public.issue_status AND NEW.status = 'submitted'::public.issue_status THEN
      IF NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
        OR NEW.deadline IS DISTINCT FROM OLD.deadline
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
        OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
        OR NEW.before_image_url IS DISTINCT FROM OLD.before_image_url
        OR NEW.after_image_url IS DISTINCT FROM OLD.after_image_url THEN
        RAISE EXCEPTION 'Citizens cannot modify status or resolution fields';
      END IF;
      RETURN NEW;
    END IF;

    IF OLD.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND NEW.status = 'reopened'::public.issue_status THEN
      IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Only status may change when reopening a complaint';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Unauthorized issue update';
END;
$$;

-- 6. Allow citizens to reopen their own resolved/closed issues via RLS
DROP POLICY IF EXISTS "Citizens can reopen own resolved or closed issues" ON public.issues;
CREATE POLICY "Citizens can reopen own resolved or closed issues"
  ON public.issues FOR UPDATE
  USING (
    auth.uid() = created_by
    AND status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
  )
  WITH CHECK (
    auth.uid() = created_by
    AND status = 'reopened'::public.issue_status
  );

-- 7. Allow citizens to submit feedback on resolved OR closed own issues
DROP POLICY IF EXISTS "Citizens can submit feedback on resolved own issues" ON public.issue_feedback;
CREATE POLICY "Citizens can submit feedback on resolved own issues"
  ON public.issue_feedback FOR INSERT
  WITH CHECK (
    auth.uid() = citizen_id
    AND EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = issue_id
        AND i.created_by = auth.uid()
        AND i.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
    )
  );


-- ============================================================================
-- MIGRATION: 20261209211000_civictrack_field_worker_module.sql
-- ============================================================================
-- CivicTrack Field Worker Management Module Migration
-- Adds: work_status enum & column, worker_availability, assignment_history table & trigger,
-- and updated permission enforcement for the 6-step field work status workflow.

-- 1. Work status and worker availability enums
DO $$ BEGIN
  CREATE TYPE public.work_status AS ENUM (
    'assigned',
    'accepted',
    'in_progress',
    'work_completed',
    'awaiting_verification',
    'verified'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE public.worker_availability AS ENUM (
    'available',
    'busy',
    'on_leave',
    'offline'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

-- 2. Extend profiles with worker availability
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS availability public.worker_availability NOT NULL DEFAULT 'available';

-- 3. Extend issues with work_status and work_status_updated_at
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS work_status public.work_status,
  ADD COLUMN IF NOT EXISTS work_status_updated_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_issues_work_status ON public.issues(work_status);

-- Backfill work_status for already-assigned issues
UPDATE public.issues
SET work_status = CASE
  WHEN status IN ('resolved', 'closed') THEN 'verified'::public.work_status
  WHEN status = 'in_progress' THEN 'in_progress'::public.work_status
  ELSE 'assigned'::public.work_status
END,
work_status_updated_at = COALESCE(work_status_updated_at, updated_at)
WHERE assigned_to IS NOT NULL AND work_status IS NULL;

-- 4. Assignment & Reassignment History table
CREATE TABLE IF NOT EXISTS public.assignment_history (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  previous_worker_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  new_worker_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  department_id UUID REFERENCES public.departments(id) ON DELETE SET NULL,
  assigned_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.assignment_history ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_assignment_history_issue_id ON public.assignment_history(issue_id);
CREATE INDEX IF NOT EXISTS idx_assignment_history_new_worker ON public.assignment_history(new_worker_id);

DROP POLICY IF EXISTS "Authorized users can view assignment history" ON public.assignment_history;
CREATE POLICY "Authorized users can view assignment history"
  ON public.assignment_history FOR SELECT
  USING (
    public.is_admin(auth.uid())
    OR new_worker_id = auth.uid()
    OR previous_worker_id = auth.uid()
  );

DROP POLICY IF EXISTS "Admins can insert assignment history" ON public.assignment_history;
CREATE POLICY "Admins can insert assignment history"
  ON public.assignment_history FOR INSERT
  WITH CHECK (public.is_admin(auth.uid()));

-- 5. Automatically record every assignment and reassignment
CREATE OR REPLACE FUNCTION public.log_issue_assignment_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
    INSERT INTO public.assignment_history (
      issue_id,
      previous_worker_id,
      new_worker_id,
      department_id,
      assigned_by,
      notes
    ) VALUES (
      NEW.id,
      OLD.assigned_to,
      NEW.assigned_to,
      NEW.department_id,
      auth.uid(),
      CASE
        WHEN OLD.assigned_to IS NULL AND NEW.assigned_to IS NOT NULL THEN 'Initial worker assignment'
        WHEN OLD.assigned_to IS NOT NULL AND NEW.assigned_to IS NOT NULL THEN 'Task reassigned to another field worker'
        ELSE 'Worker unassigned'
      END
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_issue_assignment_change ON public.issues;
CREATE TRIGGER trg_log_issue_assignment_change
  AFTER UPDATE ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.log_issue_assignment_change();

-- 6. Update issue update permissions to support work_status transitions & timestamps
CREATE OR REPLACE FUNCTION public.enforce_issue_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
BEGIN
  IF current_setting('civictrack.internal_vote_update', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.upvotes IS DISTINCT FROM OLD.upvotes THEN
    RAISE EXCEPTION 'upvotes cannot be modified directly';
  END IF;

  IF NEW.complaint_code IS DISTINCT FROM OLD.complaint_code THEN
    RAISE EXCEPTION 'complaint_code is immutable';
  END IF;

  NEW.updated_at := NOW();

  IF NEW.work_status IS DISTINCT FROM OLD.work_status THEN
    NEW.work_status_updated_at := NOW();
  END IF;

  -- Administrators: full lifecycle & work_status verification
  IF public.is_admin(caller_id) THEN
    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NEW.assigned_to IS NOT NULL THEN
      IF NEW.work_status IS NULL OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        NEW.work_status := 'assigned'::public.work_status;
        NEW.work_status_updated_at := NOW();
      END IF;
    END IF;

    IF NEW.status = 'rejected'::public.issue_status
      AND (NEW.rejection_reason IS NULL OR char_length(trim(NEW.rejection_reason)) < 5) THEN
      RAISE EXCEPTION 'A rejection reason (at least 5 characters) is required when rejecting a complaint';
    END IF;

    IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.verified_by := COALESCE(NEW.verified_by, caller_id);
      NEW.verified_at := COALESCE(NEW.verified_at, NOW());
    END IF;

    IF NEW.work_status = 'verified'::public.work_status AND OLD.work_status IS DISTINCT FROM NEW.work_status THEN
      NEW.status := 'resolved'::public.issue_status;
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    IF NEW.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Field Workers: update work_status, photos, and completion notes on assigned issues
  IF public.is_field_worker(caller_id) AND OLD.assigned_to = caller_id THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude
      OR NEW.location_address IS DISTINCT FROM OLD.location_address
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'Field workers cannot modify administrative or reporter fields';
    END IF;

    IF NEW.work_status IS NOT NULL AND NEW.work_status = 'verified'::public.work_status THEN
      RAISE EXCEPTION 'Only administrators can mark work_status as verified';
    END IF;

    IF NEW.status NOT IN ('assigned'::public.issue_status, 'in_progress'::public.issue_status, 'resolved'::public.issue_status) THEN
      RAISE EXCEPTION 'Field workers can only set status to assigned, in_progress, or resolved';
    END IF;

    IF NEW.work_status = 'in_progress'::public.work_status THEN
      NEW.status := 'in_progress'::public.issue_status;
    ELSIF NEW.work_status IN ('work_completed'::public.work_status, 'awaiting_verification'::public.work_status) THEN
      NEW.status := 'resolved'::public.issue_status;
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Citizens: edit own submitted issues OR reopen own resolved/closed issues
  IF OLD.created_by = caller_id THEN
    IF OLD.status = 'submitted'::public.issue_status AND NEW.status = 'submitted'::public.issue_status THEN
      IF NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
        OR NEW.work_status IS DISTINCT FROM OLD.work_status
        OR NEW.deadline IS DISTINCT FROM OLD.deadline
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
        OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
        OR NEW.before_image_url IS DISTINCT FROM OLD.before_image_url
        OR NEW.after_image_url IS DISTINCT FROM OLD.after_image_url THEN
        RAISE EXCEPTION 'Citizens cannot modify status or resolution fields';
      END IF;
      RETURN NEW;
    END IF;

    IF OLD.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND NEW.status = 'reopened'::public.issue_status THEN
      IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Only status may change when reopening a complaint';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Unauthorized issue update';
END;
$$;


-- ============================================================================
-- MIGRATION: 20261209212000_civictrack_prioritization_and_sla.sql
-- ============================================================================
-- CivicTrack Rule-Based Smart Prioritization & SLA Management Migration

-- 1. SLA Policies per priority (configurable by administrators)
CREATE TABLE IF NOT EXISTS public.sla_policies (
  priority public.issue_priority PRIMARY KEY,
  target_hours INTEGER NOT NULL CHECK (target_hours > 0),
  warning_threshold_pct INTEGER NOT NULL DEFAULT 75 CHECK (warning_threshold_pct BETWEEN 10 AND 95),
  updated_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sla_policies ENABLE ROW LEVEL SECURITY;

INSERT INTO public.sla_policies (priority, target_hours, warning_threshold_pct) VALUES
  ('critical', 12, 75),
  ('high', 24, 75),
  ('medium', 72, 75),
  ('low', 168, 75)
ON CONFLICT (priority) DO NOTHING;

DROP POLICY IF EXISTS "Anyone can view SLA policies" ON public.sla_policies;
CREATE POLICY "Anyone can view SLA policies"
  ON public.sla_policies FOR SELECT USING (true);

DROP POLICY IF EXISTS "Admins can update SLA policies" ON public.sla_policies;
CREATE POLICY "Admins can update SLA policies"
  ON public.sla_policies FOR UPDATE
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 2. Prioritization & SLA columns on issues
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS safety_impact TEXT NOT NULL DEFAULT 'moderate'
    CHECK (safety_impact IN ('none', 'low', 'moderate', 'high', 'critical')),
  ADD COLUMN IF NOT EXISTS severity_level TEXT NOT NULL DEFAULT 'moderate'
    CHECK (severity_level IN ('minor', 'moderate', 'major', 'severe')),
  ADD COLUMN IF NOT EXISTS affected_scale TEXT NOT NULL DEFAULT 'neighborhood'
    CHECK (affected_scale IN ('individual', 'neighborhood', 'ward', 'citywide')),
  ADD COLUMN IF NOT EXISTS location_importance TEXT NOT NULL DEFAULT 'residential'
    CHECK (location_importance IN ('residential', 'commercial', 'transit_hub', 'hospital_zone', 'school_zone')),
  ADD COLUMN IF NOT EXISTS duplicate_count INTEGER NOT NULL DEFAULT 0 CHECK (duplicate_count >= 0),
  ADD COLUMN IF NOT EXISTS priority_score INTEGER NOT NULL DEFAULT 40 CHECK (priority_score BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS priority_breakdown JSONB NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS priority_overridden BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS priority_override_reason TEXT,
  ADD COLUMN IF NOT EXISTS sla_target_hours INTEGER NOT NULL DEFAULT 72,
  ADD COLUMN IF NOT EXISTS sla_breached BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS sla_breached_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_issues_priority_score ON public.issues(priority_score DESC);
CREATE INDEX IF NOT EXISTS idx_issues_deadline ON public.issues(deadline);
CREATE INDEX IF NOT EXISTS idx_issues_sla_breached ON public.issues(sla_breached);

-- Backfill deadline and sla_target_hours for existing issues
UPDATE public.issues i
SET
  sla_target_hours = COALESCE((SELECT sp.target_hours FROM public.sla_policies sp WHERE sp.priority = i.priority), 72),
  deadline = COALESCE(
    i.deadline,
    i.created_at + (COALESCE((SELECT sp.target_hours FROM public.sla_policies sp WHERE sp.priority = i.priority), 72) || ' hours')::INTERVAL
  )
WHERE i.deadline IS NULL;

-- 3. SLA Escalation History table
CREATE TABLE IF NOT EXISTS public.sla_escalations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  escalation_level INTEGER NOT NULL DEFAULT 1,
  reason TEXT NOT NULL,
  previous_priority public.issue_priority,
  new_priority public.issue_priority,
  triggered_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.sla_escalations ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_sla_escalations_issue_id ON public.sla_escalations(issue_id);

DROP POLICY IF EXISTS "Admins and assigned workers can view SLA escalations" ON public.sla_escalations;
CREATE POLICY "Admins and assigned workers can view SLA escalations"
  ON public.sla_escalations FOR SELECT
  USING (
    public.is_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = issue_id AND (i.assigned_to = auth.uid() OR i.created_by = auth.uid())
    )
  );

DROP POLICY IF EXISTS "Admins can insert SLA escalations" ON public.sla_escalations;
CREATE POLICY "Admins can insert SLA escalations"
  ON public.sla_escalations FOR INSERT
  WITH CHECK (public.is_admin(auth.uid()));

-- 4. Rule-based priority score calculator in PostgreSQL
CREATE OR REPLACE FUNCTION public.compute_rule_priority_score(
  _safety_impact TEXT,
  _severity_level TEXT,
  _affected_scale TEXT,
  _location_importance TEXT,
  _upvotes INTEGER,
  _duplicate_count INTEGER,
  _created_at TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
AS $$
DECLARE
  safety_pts INTEGER;
  severity_pts INTEGER;
  affected_pts INTEGER;
  location_pts INTEGER;
  volume_pts INTEGER;
  age_pts INTEGER;
  age_hours DOUBLE PRECISION;
  total_pts INTEGER;
  computed_priority TEXT;
BEGIN
  safety_pts := CASE _safety_impact
    WHEN 'critical' THEN 30
    WHEN 'high' THEN 24
    WHEN 'moderate' THEN 15
    WHEN 'low' THEN 7
    ELSE 0
  END;

  severity_pts := CASE _severity_level
    WHEN 'severe' THEN 25
    WHEN 'major' THEN 18
    WHEN 'moderate' THEN 10
    ELSE 4
  END;

  affected_pts := CASE _affected_scale
    WHEN 'citywide' THEN 15
    WHEN 'ward' THEN 11
    WHEN 'neighborhood' THEN 7
    ELSE 3
  END;

  location_pts := CASE _location_importance
    WHEN 'school_zone' THEN 15
    WHEN 'hospital_zone' THEN 15
    WHEN 'transit_hub' THEN 12
    WHEN 'commercial' THEN 8
    ELSE 3
  END;

  volume_pts := LEAST(10, COALESCE(_upvotes, 0) + (COALESCE(_duplicate_count, 0) * 2));

  age_hours := GREATEST(0, EXTRACT(EPOCH FROM (NOW() - COALESCE(_created_at, NOW()))) / 3600.0);
  age_pts := LEAST(5, FLOOR(age_hours / 24.0)::INTEGER);

  total_pts := LEAST(100, safety_pts + severity_pts + affected_pts + location_pts + volume_pts + age_pts);

  computed_priority := CASE
    WHEN total_pts >= 75 THEN 'critical'
    WHEN total_pts >= 55 THEN 'high'
    WHEN total_pts >= 30 THEN 'medium'
    ELSE 'low'
  END;

  RETURN jsonb_build_object(
    'score', total_pts,
    'priority', computed_priority,
    'factors', jsonb_build_object(
      'safety_impact', safety_pts,
      'severity_level', severity_pts,
      'affected_scale', affected_pts,
      'location_importance', location_pts,
      'duplicate_and_votes', volume_pts,
      'complaint_age', age_pts
    )
  );
END;
$$;

-- 5. Update insert defaults trigger to compute rule-based priority & SLA deadline
CREATE OR REPLACE FUNCTION public.enforce_issue_insert_defaults()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  calc JSONB;
  calc_priority public.issue_priority;
  target_hrs INTEGER;
BEGIN
  IF NEW.complaint_code IS NULL OR char_length(trim(NEW.complaint_code)) = 0 THEN
    NEW.complaint_code := public.generate_complaint_code();
  END IF;

  calc := public.compute_rule_priority_score(
    COALESCE(NEW.safety_impact, 'moderate'),
    COALESCE(NEW.severity_level, 'moderate'),
    COALESCE(NEW.affected_scale, 'neighborhood'),
    COALESCE(NEW.location_importance, 'residential'),
    0,
    COALESCE(NEW.duplicate_count, 0),
    NOW()
  );

  calc_priority := (calc->>'priority')::public.issue_priority;
  SELECT target_hours INTO target_hrs FROM public.sla_policies WHERE priority = calc_priority;
  target_hrs := COALESCE(target_hrs, 72);

  NEW.priority_score := (calc->>'score')::INTEGER;
  NEW.priority_breakdown := calc->'factors';
  NEW.priority := calc_priority;
  NEW.sla_target_hours := target_hrs;
  NEW.deadline := NOW() + (target_hrs || ' hours')::INTERVAL;
  NEW.sla_breached := false;
  NEW.sla_breached_at := NULL;

  IF NOT public.is_admin(auth.uid()) THEN
    NEW.complaint_code := public.generate_complaint_code();
    NEW.status := 'submitted'::public.issue_status;
    NEW.upvotes := 0;
    NEW.department_id := NULL;
    NEW.assigned_to := NULL;
    NEW.verified_by := NULL;
    NEW.verified_at := NULL;
    NEW.resolved_at := NULL;
    NEW.resolution_notes := NULL;
    NEW.rejection_reason := NULL;
    NEW.before_image_url := NULL;
    NEW.after_image_url := NULL;
    NEW.priority_overridden := false;
    NEW.priority_override_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;

-- 6. Function to automatically flag SLA violations and record escalation history
CREATE OR REPLACE FUNCTION public.check_and_flag_sla_violations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  flagged_count INTEGER := 0;
  rec RECORD;
BEGIN
  FOR rec IN
    SELECT id, priority, complaint_code, deadline
    FROM public.issues
    WHERE status NOT IN ('resolved'::public.issue_status, 'closed'::public.issue_status, 'rejected'::public.issue_status)
      AND deadline IS NOT NULL
      AND deadline < NOW()
      AND sla_breached = false
  LOOP
    UPDATE public.issues
    SET sla_breached = true,
        sla_breached_at = NOW()
    WHERE id = rec.id;

    INSERT INTO public.sla_escalations (
      issue_id,
      escalation_level,
      reason,
      previous_priority,
      new_priority,
      triggered_by
    ) VALUES (
      rec.id,
      1,
      'Automatic SLA violation flagged: resolution deadline (' || to_char(rec.deadline, 'YYYY-MM-DD HH24:MI') || ' UTC) exceeded for ' || rec.complaint_code || '.',
      rec.priority,
      rec.priority,
      auth.uid()
    );

    flagged_count := flagged_count + 1;
  END LOOP;

  RETURN flagged_count;
END;
$$;

-- 7. Update enforce_issue_update_permissions to enforce mandatory priority override reason & SLA recalculation
CREATE OR REPLACE FUNCTION public.enforce_issue_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
  target_hrs INTEGER;
BEGIN
  IF current_setting('civictrack.internal_vote_update', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.upvotes IS DISTINCT FROM OLD.upvotes THEN
    RAISE EXCEPTION 'upvotes cannot be modified directly';
  END IF;

  IF NEW.complaint_code IS DISTINCT FROM OLD.complaint_code THEN
    RAISE EXCEPTION 'complaint_code is immutable';
  END IF;

  NEW.updated_at := NOW();

  IF NEW.work_status IS DISTINCT FROM OLD.work_status THEN
    NEW.work_status_updated_at := NOW();
  END IF;

  -- Administrators: full lifecycle, SLA, and priority override
  IF public.is_admin(caller_id) THEN
    IF NEW.priority IS DISTINCT FROM OLD.priority THEN
      IF NEW.priority_override_reason IS NULL OR char_length(trim(NEW.priority_override_reason)) < 5 THEN
        RAISE EXCEPTION 'A priority override explanation (at least 5 characters) is required';
      END IF;
      NEW.priority_overridden := true;

      SELECT target_hours INTO target_hrs FROM public.sla_policies WHERE priority = NEW.priority;
      IF target_hrs IS NOT NULL AND NEW.deadline IS NOT DISTINCT FROM OLD.deadline THEN
        NEW.sla_target_hours := target_hrs;
        NEW.deadline := OLD.created_at + (target_hrs || ' hours')::INTERVAL;
      END IF;
    END IF;

    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NEW.assigned_to IS NOT NULL THEN
      NEW.work_status := 'assigned'::public.work_status;
      NEW.work_status_updated_at := NOW();
    END IF;

    IF NEW.status = 'rejected'::public.issue_status
      AND (NEW.rejection_reason IS NULL OR char_length(trim(NEW.rejection_reason)) < 5) THEN
      RAISE EXCEPTION 'A rejection reason (at least 5 characters) is required when rejecting a complaint';
    END IF;

    IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.verified_by := COALESCE(NEW.verified_by, caller_id);
      NEW.verified_at := COALESCE(NEW.verified_at, NOW());
    END IF;

    IF NEW.work_status = 'verified'::public.work_status AND OLD.work_status IS DISTINCT FROM NEW.work_status THEN
      NEW.status := 'resolved'::public.issue_status;
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    IF NEW.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Field Workers
  IF public.is_field_worker(caller_id) AND OLD.assigned_to = caller_id THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude
      OR NEW.location_address IS DISTINCT FROM OLD.location_address
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'Field workers cannot modify administrative or reporter fields';
    END IF;

    IF NEW.work_status IS NOT NULL AND NEW.work_status = 'verified'::public.work_status THEN
      RAISE EXCEPTION 'Only administrators can mark work_status as verified';
    END IF;

    IF NEW.status NOT IN ('assigned'::public.issue_status, 'in_progress'::public.issue_status, 'resolved'::public.issue_status) THEN
      RAISE EXCEPTION 'Field workers can only set status to assigned, in_progress, or resolved';
    END IF;

    IF NEW.work_status = 'in_progress'::public.work_status THEN
      NEW.status := 'in_progress'::public.issue_status;
    ELSIF NEW.work_status IN ('work_completed'::public.work_status, 'awaiting_verification'::public.work_status) THEN
      NEW.status := 'resolved'::public.issue_status;
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Citizens
  IF OLD.created_by = caller_id THEN
    IF OLD.status = 'submitted'::public.issue_status AND NEW.status = 'submitted'::public.issue_status THEN
      IF NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
        OR NEW.work_status IS DISTINCT FROM OLD.work_status
        OR NEW.deadline IS DISTINCT FROM OLD.deadline
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
        OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
        OR NEW.before_image_url IS DISTINCT FROM OLD.before_image_url
        OR NEW.after_image_url IS DISTINCT FROM OLD.after_image_url THEN
        RAISE EXCEPTION 'Citizens cannot modify status or resolution fields';
      END IF;
      RETURN NEW;
    END IF;

    IF OLD.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND NEW.status = 'reopened'::public.issue_status THEN
      IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Only status may change when reopening a complaint';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Unauthorized issue update';
END;
$$;


-- ============================================================================
-- MIGRATION: 20261209213000_civictrack_verification_and_notifications.sql
-- ============================================================================
-- CivicTrack Complaint Resolution Verification & Citizen Notifications Migration

-- 1. Resolution Verifications table (official admin approve/reject decisions)
CREATE TABLE IF NOT EXISTS public.resolution_verifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  worker_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  notes TEXT NOT NULL CHECK (char_length(trim(notes)) >= 5 AND char_length(notes) <= 2000),
  before_image_url TEXT,
  after_image_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.resolution_verifications ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_resolution_verifications_issue_id
  ON public.resolution_verifications(issue_id);

DROP POLICY IF EXISTS "Anyone can view resolution verifications" ON public.resolution_verifications;
CREATE POLICY "Anyone can view resolution verifications"
  ON public.resolution_verifications FOR SELECT
  USING (true);

DROP POLICY IF EXISTS "Only admins can insert resolution verifications" ON public.resolution_verifications;
CREATE POLICY "Only admins can insert resolution verifications"
  ON public.resolution_verifications FOR INSERT
  WITH CHECK (public.is_admin(auth.uid()) AND auth.uid() = reviewed_by);

-- 2. Citizen Notifications table
CREATE TABLE IF NOT EXISTS public.notifications (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  is_read BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_notifications_user_id ON public.notifications(user_id, is_read);

DROP POLICY IF EXISTS "Users can view own notifications" ON public.notifications;
CREATE POLICY "Users can view own notifications"
  ON public.notifications FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can mark own notifications read" ON public.notifications;
CREATE POLICY "Users can mark own notifications read"
  ON public.notifications FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 3. Trigger to notify citizen when complaint is officially marked resolved
CREATE OR REPLACE FUNCTION public.notify_citizen_on_resolution()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.status = 'resolved'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, issue_id, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'Complaint ' || NEW.complaint_code || ' Resolved',
      'Your reported issue "' || NEW.title || '" has been verified as resolved. Please review the repair evidence and confirm or provide feedback.'
    );
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_citizen_on_resolution ON public.issues;
CREATE TRIGGER trg_notify_citizen_on_resolution
  AFTER UPDATE ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_citizen_on_resolution();

-- 4. Update enforce_issue_update_permissions:
--    - Field worker submitting work_completed / awaiting_verification keeps issue.status = 'in_progress' until admin verifies
--    - Admin marking work_status = 'verified' sets issue.status = 'resolved'
--    - Citizen can confirm fix (resolved -> closed) or reopen (resolved/closed -> reopened)
CREATE OR REPLACE FUNCTION public.enforce_issue_update_permissions()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
  target_hrs INTEGER;
BEGIN
  IF current_setting('civictrack.internal_vote_update', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF NEW.upvotes IS DISTINCT FROM OLD.upvotes THEN
    RAISE EXCEPTION 'upvotes cannot be modified directly';
  END IF;

  IF NEW.complaint_code IS DISTINCT FROM OLD.complaint_code THEN
    RAISE EXCEPTION 'complaint_code is immutable';
  END IF;

  NEW.updated_at := NOW();

  IF NEW.work_status IS DISTINCT FROM OLD.work_status THEN
    NEW.work_status_updated_at := NOW();
  END IF;

  -- Administrators: full lifecycle, SLA, priority override, and official verification
  IF public.is_admin(caller_id) THEN
    IF NEW.priority IS DISTINCT FROM OLD.priority THEN
      IF NEW.priority_override_reason IS NULL OR char_length(trim(NEW.priority_override_reason)) < 5 THEN
        RAISE EXCEPTION 'A priority override explanation (at least 5 characters) is required';
      END IF;
      NEW.priority_overridden := true;

      SELECT target_hours INTO target_hrs FROM public.sla_policies WHERE priority = NEW.priority;
      IF target_hrs IS NOT NULL AND NEW.deadline IS NOT DISTINCT FROM OLD.deadline THEN
        NEW.sla_target_hours := target_hrs;
        NEW.deadline := OLD.created_at + (target_hrs || ' hours')::INTERVAL;
      END IF;
    END IF;

    IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NEW.assigned_to IS NOT NULL THEN
      NEW.work_status := 'assigned'::public.work_status;
      NEW.work_status_updated_at := NOW();
    END IF;

    IF NEW.status = 'rejected'::public.issue_status
      AND (NEW.rejection_reason IS NULL OR char_length(trim(NEW.rejection_reason)) < 5) THEN
      RAISE EXCEPTION 'A rejection reason (at least 5 characters) is required when rejecting a complaint';
    END IF;

    IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.verified_by := COALESCE(NEW.verified_by, caller_id);
      NEW.verified_at := COALESCE(NEW.verified_at, NOW());
    END IF;

    IF NEW.work_status = 'verified'::public.work_status AND OLD.work_status IS DISTINCT FROM NEW.work_status THEN
      NEW.status := 'resolved'::public.issue_status;
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    IF NEW.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status)
      AND OLD.status IS DISTINCT FROM NEW.status THEN
      NEW.resolved_at := COALESCE(NEW.resolved_at, NOW());
    END IF;

    RETURN NEW;
  END IF;

  -- Field Workers: cannot self-verify; work_completed/awaiting_verification stays in_progress for admin review
  IF public.is_field_worker(caller_id) AND OLD.assigned_to = caller_id THEN
    IF NEW.title IS DISTINCT FROM OLD.title
      OR NEW.description IS DISTINCT FROM OLD.description
      OR NEW.latitude IS DISTINCT FROM OLD.latitude
      OR NEW.longitude IS DISTINCT FROM OLD.longitude
      OR NEW.location_address IS DISTINCT FROM OLD.location_address
      OR NEW.created_by IS DISTINCT FROM OLD.created_by
      OR NEW.priority IS DISTINCT FROM OLD.priority
      OR NEW.department_id IS DISTINCT FROM OLD.department_id
      OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
      OR NEW.deadline IS DISTINCT FROM OLD.deadline
      OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
      OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
      OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'Field workers cannot modify administrative or reporter fields';
    END IF;

    IF NEW.work_status IS NOT NULL AND NEW.work_status = 'verified'::public.work_status THEN
      RAISE EXCEPTION 'Only administrators can officially verify resolution';
    END IF;

    IF NEW.work_status IN ('in_progress'::public.work_status, 'work_completed'::public.work_status, 'awaiting_verification'::public.work_status) THEN
      NEW.status := 'in_progress'::public.issue_status;
    END IF;

    RETURN NEW;
  END IF;

  -- Citizens: edit own submitted issues, confirm resolution (resolved -> closed), or reopen (resolved/closed -> reopened)
  IF OLD.created_by = caller_id THEN
    IF OLD.status = 'submitted'::public.issue_status AND NEW.status = 'submitted'::public.issue_status THEN
      IF NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to
        OR NEW.work_status IS DISTINCT FROM OLD.work_status
        OR NEW.deadline IS DISTINCT FROM OLD.deadline
        OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
        OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
        OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at
        OR NEW.resolution_notes IS DISTINCT FROM OLD.resolution_notes
        OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason
        OR NEW.before_image_url IS DISTINCT FROM OLD.before_image_url
        OR NEW.after_image_url IS DISTINCT FROM OLD.after_image_url THEN
        RAISE EXCEPTION 'Citizens cannot modify status or resolution fields';
      END IF;
      RETURN NEW;
    END IF;

    IF (
      (OLD.status = 'resolved'::public.issue_status AND NEW.status = 'closed'::public.issue_status)
      OR (OLD.status IN ('resolved'::public.issue_status, 'closed'::public.issue_status) AND NEW.status = 'reopened'::public.issue_status)
    ) THEN
      IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.priority IS DISTINCT FROM OLD.priority
        OR NEW.department_id IS DISTINCT FROM OLD.department_id
        OR NEW.assigned_to IS DISTINCT FROM OLD.assigned_to THEN
        RAISE EXCEPTION 'Only status may change when confirming or reopening a complaint';
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  RAISE EXCEPTION 'Unauthorized issue update';
END;
$$;

-- 5. Allow citizens to close their own resolved issues via RLS
DROP POLICY IF EXISTS "Citizens can confirm own resolved issues" ON public.issues;
CREATE POLICY "Citizens can confirm own resolved issues"
  ON public.issues FOR UPDATE
  USING (auth.uid() = created_by AND status = 'resolved'::public.issue_status)
  WITH CHECK (auth.uid() = created_by AND status = 'closed'::public.issue_status);


-- ============================================================================
-- MIGRATION: 20261209214000_civictrack_duplicate_detection.sql
-- ============================================================================
-- CivicTrack Duplicate Civic Complaint Detection & Merge Audit Migration

-- 1. Add duplicate tracking columns to public.issues
ALTER TABLE public.issues
  ADD COLUMN IF NOT EXISTS is_duplicate BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS duplicate_of UUID REFERENCES public.issues(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS merged_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS merged_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_issues_is_duplicate ON public.issues(is_duplicate);
CREATE INDEX IF NOT EXISTS idx_issues_duplicate_of ON public.issues(duplicate_of);

-- 2. Duplicate candidates & admin review decisions
CREATE TABLE IF NOT EXISTS public.duplicate_candidates (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  primary_issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  duplicate_issue_id UUID NOT NULL REFERENCES public.issues(id) ON DELETE CASCADE,
  similarity_score INTEGER NOT NULL CHECK (similarity_score BETWEEN 0 AND 100),
  distance_meters INTEGER,
  match_reasons JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed_merged', 'rejected')),
  reviewed_by UUID REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (primary_issue_id <> duplicate_issue_id),
  UNIQUE (primary_issue_id, duplicate_issue_id)
);

ALTER TABLE public.duplicate_candidates ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_duplicate_candidates_status ON public.duplicate_candidates(status);

DROP POLICY IF EXISTS "Admins and reporters can view duplicate candidates" ON public.duplicate_candidates;
CREATE POLICY "Admins and reporters can view duplicate candidates"
  ON public.duplicate_candidates FOR SELECT
  USING (
    public.is_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = duplicate_issue_id AND i.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Authenticated users can record duplicate candidates" ON public.duplicate_candidates;
CREATE POLICY "Authenticated users can record duplicate candidates"
  ON public.duplicate_candidates FOR INSERT
  WITH CHECK (
    public.is_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = duplicate_issue_id AND i.created_by = auth.uid()
    )
  );

DROP POLICY IF EXISTS "Admins can update duplicate candidates" ON public.duplicate_candidates;
CREATE POLICY "Admins can update duplicate candidates"
  ON public.duplicate_candidates FOR UPDATE
  USING (public.is_admin(auth.uid()))
  WITH CHECK (public.is_admin(auth.uid()));

-- 3. Secure Administrator Merge RPC (preserves both records & logs audit trail)
CREATE OR REPLACE FUNCTION public.merge_duplicate_complaint(
  _duplicate_id UUID,
  _primary_id UUID,
  _notes TEXT DEFAULT NULL
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  caller_id UUID := auth.uid();
  dup_row public.issues%ROWTYPE;
  pri_row public.issues%ROWTYPE;
  new_dup_count INTEGER;
  calc JSONB;
  merge_note TEXT;
BEGIN
  IF NOT public.is_admin(caller_id) THEN
    RAISE EXCEPTION 'Only administrators can merge duplicate complaints';
  END IF;

  IF _duplicate_id = _primary_id THEN
    RAISE EXCEPTION 'Cannot merge a complaint into itself';
  END IF;

  SELECT * INTO dup_row FROM public.issues WHERE id = _duplicate_id FOR UPDATE;
  SELECT * INTO pri_row FROM public.issues WHERE id = _primary_id FOR UPDATE;

  IF dup_row.id IS NULL OR pri_row.id IS NULL THEN
    RAISE EXCEPTION 'Complaint not found';
  END IF;

  IF dup_row.is_duplicate THEN
    RAISE EXCEPTION 'Complaint % is already marked as a duplicate', dup_row.complaint_code;
  END IF;

  IF pri_row.is_duplicate THEN
    RAISE EXCEPTION 'Target primary complaint % is itself a duplicate', pri_row.complaint_code;
  END IF;

  merge_note := COALESCE(NULLIF(trim(_notes), ''), 'Confirmed duplicate of ' || pri_row.complaint_code);

  -- Mark duplicate issue as merged & closed (preserving original complaint_code & history)
  UPDATE public.issues
  SET is_duplicate = true,
      duplicate_of = pri_row.id,
      merged_at = NOW(),
      merged_by = caller_id,
      status = 'closed'::public.issue_status,
      resolution_notes = 'Merged as duplicate of ' || pri_row.complaint_code || '. ' || merge_note,
      updated_at = NOW()
  WHERE id = dup_row.id;

  -- Increment primary complaint's duplicate_count & recalculate priority_score
  new_dup_count := COALESCE(pri_row.duplicate_count, 0) + 1;
  calc := public.compute_rule_priority_score(
    pri_row.safety_impact,
    pri_row.severity_level,
    pri_row.affected_scale,
    pri_row.location_importance,
    pri_row.upvotes,
    new_dup_count,
    pri_row.created_at
  );

  UPDATE public.issues
  SET duplicate_count = new_dup_count,
      priority_score = (calc->>'score')::INTEGER,
      priority_breakdown = calc->'factors',
      updated_at = NOW()
  WHERE id = pri_row.id;

  -- Update candidate record if present
  INSERT INTO public.duplicate_candidates (
    primary_issue_id,
    duplicate_issue_id,
    similarity_score,
    status,
    reviewed_by,
    reviewed_at
  ) VALUES (
    pri_row.id,
    dup_row.id,
    100,
    'confirmed_merged',
    caller_id,
    NOW()
  )
  ON CONFLICT (primary_issue_id, duplicate_issue_id)
  DO UPDATE SET
    status = 'confirmed_merged',
    reviewed_by = caller_id,
    reviewed_at = NOW();

  -- Record audit trail on both complaints
  INSERT INTO public.issue_updates (
    issue_id, author_id, author_role, status_from, status_to, comment
  ) VALUES
  (
    dup_row.id,
    caller_id,
    'admin',
    dup_row.status,
    'closed',
    'Merged as duplicate into primary complaint ' || pri_row.complaint_code || ': ' || merge_note
  ),
  (
    pri_row.id,
    caller_id,
    'admin',
    pri_row.status,
    pri_row.status,
    'Linked duplicate complaint ' || dup_row.complaint_code || ' (' || new_dup_count || ' total duplicate report(s)).'
  );
END;
$$;


-- ============================================================================
-- MIGRATION: 20261209215000_civictrack_analytics_rpc.sql
-- ============================================================================
-- CivicTrack Civic Analytics & Reporting Aggregation RPC
-- Computes metrics, trends, category/department/priority breakdowns, worker stats,
-- and yearly summaries directly in PostgreSQL, restricted to administrators.

CREATE OR REPLACE FUNCTION public.get_civic_analytics(
  _start_date TIMESTAMPTZ DEFAULT NULL,
  _end_date TIMESTAMPTZ DEFAULT NULL,
  _category TEXT DEFAULT NULL,
  _department_id UUID DEFAULT NULL,
  _priority public.issue_priority DEFAULT NULL,
  _status public.issue_status DEFAULT NULL,
  _location_query TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSONB;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized: administrator access required';
  END IF;

  WITH filtered AS (
    SELECT i.*
    FROM public.issues i
    WHERE i.is_duplicate = false
      AND (_start_date IS NULL OR i.created_at >= _start_date)
      AND (_end_date IS NULL OR i.created_at <= _end_date)
      AND (_category IS NULL OR i.issue_type = _category)
      AND (_department_id IS NULL OR i.department_id = _department_id)
      AND (_priority IS NULL OR i.priority = _priority)
      AND (_status IS NULL OR i.status = _status)
      AND (
        _location_query IS NULL
        OR trim(_location_query) = ''
        OR COALESCE(i.location_address, '') ILIKE '%' || trim(_location_query) || '%'
        OR i.complaint_code ILIKE '%' || trim(_location_query) || '%'
      )
  ),
  metrics_cte AS (
    SELECT
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status = 'submitted')::INTEGER AS new_submitted,
      COUNT(*) FILTER (WHERE status = 'verified')::INTEGER AS verified,
      COUNT(*) FILTER (WHERE status = 'assigned')::INTEGER AS assigned,
      COUNT(*) FILTER (WHERE status = 'in_progress')::INTEGER AS in_progress,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COUNT(*) FILTER (WHERE status = 'reopened')::INTEGER AS reopened,
      COUNT(*) FILTER (
        WHERE status NOT IN ('resolved', 'closed', 'rejected')
          AND deadline IS NOT NULL
          AND (deadline < NOW() OR sla_breached = true)
      )::INTEGER AS overdue,
      ROUND(
        AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
        FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC,
        1
      ) AS avg_resolution_hours,
      CASE
        WHEN COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(*) FILTER (
              WHERE status IN ('resolved', 'closed')
                AND resolved_at IS NOT NULL
                AND sla_breached = false
                AND (deadline IS NULL OR resolved_at <= deadline)
            )::NUMERIC
            / COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM filtered
  ),
  monthly_cte AS (
    SELECT
      to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved
    FROM filtered
    GROUP BY date_trunc('month', created_at)
    ORDER BY date_trunc('month', created_at)
  ),
  yearly_cte AS (
    SELECT
      to_char(date_trunc('year', created_at), 'YYYY') AS year,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      CASE
        WHEN COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(*) FILTER (
              WHERE status IN ('resolved', 'closed')
                AND resolved_at IS NOT NULL
                AND sla_breached = false
                AND (deadline IS NULL OR resolved_at <= deadline)
            )::NUMERIC
            / COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM filtered
    GROUP BY date_trunc('year', created_at)
    ORDER BY date_trunc('year', created_at) DESC
  ),
  category_cte AS (
    SELECT
      COALESCE(issue_type, 'uncategorized') AS category,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COALESCE(
        ROUND(
          AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
          FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC,
          1
        ),
        0
      ) AS avg_resolution_hours
    FROM filtered
    GROUP BY COALESCE(issue_type, 'uncategorized')
    ORDER BY total DESC
  ),
  department_cte AS (
    SELECT
      d.id AS department_id,
      d.name AS department_name,
      COUNT(f.id)::INTEGER AS total,
      COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COUNT(f.id) FILTER (
        WHERE f.status NOT IN ('resolved', 'closed', 'rejected')
          AND f.deadline IS NOT NULL
          AND (f.deadline < NOW() OR f.sla_breached = true)
      )::INTEGER AS overdue,
      COALESCE(
        ROUND(
          AVG(EXTRACT(EPOCH FROM (f.resolved_at - f.created_at)) / 3600.0)
          FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL)::NUMERIC,
          1
        ),
        0
      ) AS avg_resolution_hours,
      CASE
        WHEN COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(f.id) FILTER (
              WHERE f.status IN ('resolved', 'closed')
                AND f.resolved_at IS NOT NULL
                AND f.sla_breached = false
                AND (f.deadline IS NULL OR f.resolved_at <= f.deadline)
            )::NUMERIC
            / COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM public.departments d
    LEFT JOIN filtered f ON f.department_id = d.id
    GROUP BY d.id, d.name
    ORDER BY total DESC, d.name
  ),
  priority_cte AS (
    SELECT
      priority::TEXT AS priority,
      COUNT(*)::INTEGER AS count
    FROM filtered
    GROUP BY priority
  ),
  worker_cte AS (
    SELECT
      p.id AS worker_id,
      COALESCE(p.name, p.email, left(p.id::TEXT, 8)) AS worker_name,
      COUNT(f.id)::INTEGER AS total_assigned,
      COUNT(f.id) FILTER (
        WHERE f.work_status IN ('work_completed', 'awaiting_verification', 'verified')
          OR f.status IN ('resolved', 'closed')
      )::INTEGER AS completed,
      COUNT(f.id) FILTER (WHERE f.work_status = 'in_progress')::INTEGER AS in_progress,
      COUNT(f.id) FILTER (
        WHERE f.status NOT IN ('resolved', 'closed', 'rejected')
          AND f.deadline IS NOT NULL
          AND (f.deadline < NOW() OR f.sla_breached = true)
      )::INTEGER AS overdue
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    LEFT JOIN filtered f ON f.assigned_to = p.id
    WHERE ur.role = 'field_worker'
    GROUP BY p.id, p.name, p.email
    ORDER BY completed DESC, total_assigned DESC
  )
  SELECT jsonb_build_object(
    'metrics', (SELECT row_to_json(metrics_cte) FROM metrics_cte),
    'monthly_trends', COALESCE((SELECT jsonb_agg(row_to_json(monthly_cte)) FROM monthly_cte), '[]'::jsonb),
    'yearly_summary', COALESCE((SELECT jsonb_agg(row_to_json(yearly_cte)) FROM yearly_cte), '[]'::jsonb),
    'by_category', COALESCE((SELECT jsonb_agg(row_to_json(category_cte)) FROM category_cte), '[]'::jsonb),
    'by_department', COALESCE((SELECT jsonb_agg(row_to_json(department_cte)) FROM department_cte), '[]'::jsonb),
    'by_priority', COALESCE((SELECT jsonb_agg(row_to_json(priority_cte)) FROM priority_cte), '[]'::jsonb),
    'worker_stats', COALESCE((SELECT jsonb_agg(row_to_json(worker_cte)) FROM worker_cte), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;


-- ============================================================================
-- MIGRATION: 20261209216000_civictrack_notification_center.sql
-- ============================================================================
-- CivicTrack Notification & Communication System Migration
-- Covers all 10 lifecycle & SLA notification events + Supabase Realtime.

-- 1. Add event_type to notifications
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS event_type TEXT NOT NULL DEFAULT 'general';

CREATE INDEX IF NOT EXISTS idx_notifications_event_type
  ON public.notifications(issue_id, event_type, user_id);

-- 2. Enable Supabase Realtime for notifications (idempotent)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'notifications'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.notifications;
  END IF;
END $$;

-- 3. Helper to notify all administrators
CREATE OR REPLACE FUNCTION public.notify_admins(
  _issue_id UUID,
  _event_type TEXT,
  _title TEXT,
  _message TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
  SELECT ur.user_id, _issue_id, _event_type, _title, _message
  FROM public.user_roles ur
  WHERE ur.role = 'admin'::public.app_role;
END;
$$;

-- 4. Notify citizen & admins on new complaint submission
CREATE OR REPLACE FUNCTION public.notify_on_issue_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
  VALUES (
    NEW.created_by,
    NEW.id,
    'submitted',
    'Complaint ' || NEW.complaint_code || ' Submitted',
    'Your complaint "' || NEW.title || '" has been received and is awaiting review.'
  );

  PERFORM public.notify_admins(
    NEW.id,
    'submitted',
    'New Complaint ' || NEW.complaint_code,
    'A new ' || NEW.priority::TEXT || '-priority complaint "' || NEW.title || '" was submitted.'
  );

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_on_issue_insert ON public.issues;
CREATE TRIGGER trg_notify_on_issue_insert
  AFTER INSERT ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_issue_insert();

-- 5. Comprehensive AFTER UPDATE notification trigger for all lifecycle events
DROP TRIGGER IF EXISTS trg_notify_citizen_on_resolution ON public.issues;

CREATE OR REPLACE FUNCTION public.notify_on_issue_update()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Verified
  IF NEW.status = 'verified'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'verified',
      'Complaint ' || NEW.complaint_code || ' Verified',
      'Your complaint "' || NEW.title || '" has been verified by an administrator.'
    );
  END IF;

  -- Rejected
  IF NEW.status = 'rejected'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'rejected',
      'Complaint ' || NEW.complaint_code || ' Rejected',
      'Your complaint "' || NEW.title || '" was rejected. Reason: ' || COALESCE(NEW.rejection_reason, 'See details.')
    );
  END IF;

  -- Assigned to a field worker
  IF NEW.assigned_to IS DISTINCT FROM OLD.assigned_to AND NEW.assigned_to IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.assigned_to,
      NEW.id,
      'assigned',
      'New Assignment: ' || NEW.complaint_code,
      'You have been assigned to "' || NEW.title || '" (' || NEW.priority::TEXT || ' priority).'
    );

    IF NEW.created_by <> NEW.assigned_to THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        NEW.created_by,
        NEW.id,
        'assigned',
        'Worker Assigned to ' || NEW.complaint_code,
        'A municipal field worker has been assigned to resolve "' || NEW.title || '".'
      );
    END IF;
  END IF;

  -- Priority changed
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'priority_changed',
      'Priority Updated: ' || NEW.complaint_code,
      'Priority changed from ' || OLD.priority::TEXT || ' to ' || NEW.priority::TEXT || '.'
    );

    IF NEW.assigned_to IS NOT NULL AND NEW.assigned_to <> NEW.created_by THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        NEW.assigned_to,
        NEW.id,
        'priority_changed',
        'Priority Updated: ' || NEW.complaint_code,
        'Assigned task priority changed from ' || OLD.priority::TEXT || ' to ' || NEW.priority::TEXT || '.'
      );
    END IF;
  END IF;

  -- Work started
  IF NEW.work_status = 'in_progress'::public.work_status AND OLD.work_status IS DISTINCT FROM NEW.work_status THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'work_started',
      'Work Started on ' || NEW.complaint_code,
      'Field repair work has started on "' || NEW.title || '".'
    );
  END IF;

  -- Work marked completed / awaiting verification -> notify admins
  IF NEW.work_status IN ('work_completed'::public.work_status, 'awaiting_verification'::public.work_status)
     AND OLD.work_status IS DISTINCT FROM NEW.work_status THEN
    PERFORM public.notify_admins(
      NEW.id,
      'work_completed',
      'Verification Needed: ' || NEW.complaint_code,
      'Field worker submitted completion evidence for "' || NEW.title || '".'
    );
  END IF;

  -- Resolution verified -> notify citizen and assigned worker
  IF NEW.status = 'resolved'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
    VALUES (
      NEW.created_by,
      NEW.id,
      'resolved',
      'Complaint ' || NEW.complaint_code || ' Resolved',
      'Your reported issue "' || NEW.title || '" has been verified as resolved. Please review the repair evidence.'
    );

    IF NEW.assigned_to IS NOT NULL AND NEW.assigned_to <> NEW.created_by THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        NEW.assigned_to,
        NEW.id,
        'resolved',
        'Work Verified: ' || NEW.complaint_code,
        'Your repair for "' || NEW.title || '" has been officially verified.'
      );
    END IF;
  END IF;

  -- Reopened -> notify admins and assigned worker
  IF NEW.status = 'reopened'::public.issue_status AND OLD.status IS DISTINCT FROM NEW.status THEN
    PERFORM public.notify_admins(
      NEW.id,
      'reopened',
      'Complaint Reopened: ' || NEW.complaint_code,
      'Citizen reopened "' || NEW.title || '" for further review.'
    );

    IF NEW.assigned_to IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        NEW.assigned_to,
        NEW.id,
        'reopened',
        'Complaint Reopened: ' || NEW.complaint_code,
        'Previously resolved task "' || NEW.title || '" has been reopened.'
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_notify_on_issue_update ON public.issues;
CREATE TRIGGER trg_notify_on_issue_update
  AFTER UPDATE ON public.issues
  FOR EACH ROW
  EXECUTE FUNCTION public.notify_on_issue_update();

-- 6. Extend check_and_flag_sla_violations() to also emit SLA approaching & overdue notifications
CREATE OR REPLACE FUNCTION public.check_and_flag_sla_violations()
RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  flagged_count INTEGER := 0;
  rec RECORD;
BEGIN
  -- Approaching SLA notifications (>= 75% elapsed, not yet overdue)
  FOR rec IN
    SELECT i.id, i.complaint_code, i.title, i.assigned_to, i.deadline
    FROM public.issues i
    WHERE i.is_duplicate = false
      AND i.status NOT IN ('resolved'::public.issue_status, 'closed'::public.issue_status, 'rejected'::public.issue_status)
      AND i.deadline IS NOT NULL
      AND i.deadline >= NOW()
      AND EXTRACT(EPOCH FROM (NOW() - i.created_at)) >= 0.75 * GREATEST(1, EXTRACT(EPOCH FROM (i.deadline - i.created_at)))
      AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.issue_id = i.id AND n.event_type = 'sla_approaching'
      )
  LOOP
    PERFORM public.notify_admins(
      rec.id,
      'sla_approaching',
      'SLA Deadline Approaching: ' || rec.complaint_code,
      'Complaint "' || rec.title || '" is approaching its resolution deadline.'
    );

    IF rec.assigned_to IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        rec.assigned_to,
        rec.id,
        'sla_approaching',
        'SLA Approaching: ' || rec.complaint_code,
        'Your assigned task "' || rec.title || '" is approaching its SLA deadline.'
      );
    END IF;
  END LOOP;

  -- Overdue / SLA breached
  FOR rec IN
    SELECT id, priority, complaint_code, title, assigned_to, deadline
    FROM public.issues
    WHERE is_duplicate = false
      AND status NOT IN ('resolved'::public.issue_status, 'closed'::public.issue_status, 'rejected'::public.issue_status)
      AND deadline IS NOT NULL
      AND deadline < NOW()
      AND sla_breached = false
  LOOP
    UPDATE public.issues
    SET sla_breached = true,
        sla_breached_at = NOW()
    WHERE id = rec.id;

    INSERT INTO public.sla_escalations (
      issue_id,
      escalation_level,
      reason,
      previous_priority,
      new_priority,
      triggered_by
    ) VALUES (
      rec.id,
      1,
      'Automatic SLA violation flagged: resolution deadline (' || to_char(rec.deadline, 'YYYY-MM-DD HH24:MI') || ' UTC) exceeded for ' || rec.complaint_code || '.',
      rec.priority,
      rec.priority,
      auth.uid()
    );

    PERFORM public.notify_admins(
      rec.id,
      'sla_overdue',
      'SLA Overdue: ' || rec.complaint_code,
      'Complaint "' || rec.title || '" has exceeded its SLA resolution deadline.'
    );

    IF rec.assigned_to IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, issue_id, event_type, title, message)
      VALUES (
        rec.assigned_to,
        rec.id,
        'sla_overdue',
        'Task Overdue: ' || rec.complaint_code,
        'Your assigned task "' || rec.title || '" has exceeded its SLA deadline.'
      );
    END IF;

    flagged_count := flagged_count + 1;
  END LOOP;

  RETURN flagged_count;
END;
$$;

