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
