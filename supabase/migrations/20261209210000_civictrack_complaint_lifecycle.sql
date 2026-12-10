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
