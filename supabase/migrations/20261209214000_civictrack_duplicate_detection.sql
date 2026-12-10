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
