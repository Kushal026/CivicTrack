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
