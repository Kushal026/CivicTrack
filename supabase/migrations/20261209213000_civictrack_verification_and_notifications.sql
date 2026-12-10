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
