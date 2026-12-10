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
