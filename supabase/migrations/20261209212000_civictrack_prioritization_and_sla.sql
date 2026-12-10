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
