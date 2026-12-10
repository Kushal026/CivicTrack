-- PART 4: Full Open-Access Demo Mode (No Login Required)
-- Fixes "permission denied for table departments" and enables Citizen, Worker, Admin,
-- Upvotes, Storage, and Analytics operations directly without requiring login.
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard/project/qsdrpfdpxstbqxocxodf/sql/new

-- 1. Grant schema, table, sequence, and function privileges to anon & authenticated
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO anon, authenticated;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO anon, authenticated;

-- 2. Ensure Public Citizen & Demo Field Worker profiles exist
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'public-reporter@civictrack.local', '{"name": "Public Citizen"}'::jsonb),
  ('00000000-0000-0000-0000-000000000002', 'field-worker@civictrack.local', '{"name": "Municipal Field Worker"}'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, name, email)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'Public Citizen', 'public-reporter@civictrack.local'),
  ('00000000-0000-0000-0000-000000000002', 'Municipal Field Worker', 'field-worker@civictrack.local')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES
  ('00000000-0000-0000-0000-000000000001', 'citizen'::public.app_role),
  ('00000000-0000-0000-0000-000000000002', 'field_worker'::public.app_role)
ON CONFLICT (user_id) DO NOTHING;

-- 3. Allow unauthenticated (anon) demo sessions to act in Admin & Worker views
CREATE OR REPLACE FUNCTION public.is_admin(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NULL OR public.has_role(_user_id, 'admin'::public.app_role);
$$;

CREATE OR REPLACE FUNCTION public.is_field_worker(_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT _user_id IS NULL OR public.has_role(_user_id, 'field_worker'::public.app_role);
$$;

-- 4. Open RLS policies for demo mode without login
DROP POLICY IF EXISTS "Demo open access votes" ON public.votes;
CREATE POLICY "Demo open access votes"
  ON public.votes FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access issues" ON public.issues;
CREATE POLICY "Demo open access issues"
  ON public.issues FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access issue_updates" ON public.issue_updates;
CREATE POLICY "Demo open access issue_updates"
  ON public.issue_updates FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access issue_feedback" ON public.issue_feedback;
CREATE POLICY "Demo open access issue_feedback"
  ON public.issue_feedback FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access resolution_verifications" ON public.resolution_verifications;
CREATE POLICY "Demo open access resolution_verifications"
  ON public.resolution_verifications FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access duplicate_candidates" ON public.duplicate_candidates;
CREATE POLICY "Demo open access duplicate_candidates"
  ON public.duplicate_candidates FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access sla_escalations" ON public.sla_escalations;
CREATE POLICY "Demo open access sla_escalations"
  ON public.sla_escalations FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access profiles" ON public.profiles;
CREATE POLICY "Demo open access profiles"
  ON public.profiles FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access user_roles" ON public.user_roles;
CREATE POLICY "Demo open access user_roles"
  ON public.user_roles FOR ALL TO anon, authenticated
  USING (true) WITH CHECK (true);

DROP POLICY IF EXISTS "Demo open access storage" ON storage.objects;
CREATE POLICY "Demo open access storage"
  ON storage.objects FOR ALL TO anon, authenticated
  USING (bucket_id = 'issue-images')
  WITH CHECK (bucket_id = 'issue-images');

-- 5. Update triggers so unauthenticated demo mode can also run admin/worker updates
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
  NEW.status := 'submitted'::public.issue_status;
  NEW.upvotes := 0;

  RETURN NEW;
END;
$$;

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

  -- In open demo mode (caller_id IS NULL) or Admin: allow full workflow transitions
  IF caller_id IS NULL OR public.is_admin(caller_id) THEN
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

  RETURN NEW;
END;
$$;
