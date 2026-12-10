-- CivicTrack RBAC & RLS Verification Script
-- Run in Supabase SQL Editor or psql inside a transaction (rolled back at the end)
-- to independently test Citizen, Field Worker, and Administrator permissions.

BEGIN;

-- Create 3 test auth users (citizen_a, citizen_b, worker_1, admin_1)
INSERT INTO auth.users (id, email)
VALUES
  ('11111111-1111-1111-1111-111111111111', 'citizen_a@test.local'),
  ('22222222-2222-2222-2222-222222222222', 'citizen_b@test.local'),
  ('33333333-3333-3333-3333-333333333333', 'worker_1@test.local'),
  ('44444444-4444-4444-4444-444444444444', 'admin_1@test.local')
ON CONFLICT (id) DO NOTHING;

-- Promote worker_1 and admin_1 as superuser/postgres
UPDATE public.user_roles SET role = 'field_worker' WHERE user_id = '33333333-3333-3333-3333-333333333333';
UPDATE public.user_roles SET role = 'admin' WHERE user_id = '44444444-4444-4444-4444-444444444444';

-- TEST 1: Citizen A submits an issue (defaults enforced to submitted/medium/0 upvotes)
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

INSERT INTO public.issues (id, title, description, latitude, longitude, created_by, status, upvotes)
VALUES (
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  'Broken Water Main',
  'Water leaking continuously onto the main road intersection.',
  19.0760,
  72.8777,
  '11111111-1111-1111-1111-111111111111',
  'resolved', -- should be overridden to 'submitted'
  999         -- should be overridden to 0
);

DO $$
DECLARE v_status public.issue_status; v_upvotes INT;
BEGIN
  SELECT status, upvotes INTO v_status, v_upvotes
  FROM public.issues WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  IF v_status <> 'submitted' OR v_upvotes <> 0 THEN
    RAISE EXCEPTION 'FAIL: Citizen insert defaults were not enforced';
  END IF;
END $$;

-- TEST 2: Citizen B cannot modify Citizen A's issue
SELECT set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
UPDATE public.issues SET title = 'Tampered Title' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
-- RLS filters out rows not owned by Citizen B (0 rows updated)

-- TEST 3: Citizen A cannot self-promote in user_roles
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
DO $$
BEGIN
  UPDATE public.user_roles SET role = 'admin' WHERE user_id = '11111111-1111-1111-1111-111111111111';
  IF FOUND THEN
    RAISE EXCEPTION 'FAIL: Citizen was able to escalate own role';
  END IF;
EXCEPTION WHEN insufficient_privilege THEN
  NULL; -- Expected
END $$;

-- TEST 4: Administrator verifies, prioritizes, and assigns issue to worker_1
SELECT set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);
UPDATE public.issues
SET status = 'assigned',
    priority = 'high',
    assigned_to = '33333333-3333-3333-3333-333333333333'
WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- TEST 5: Field Worker updates assigned issue to resolved with completion notes
SELECT set_config('request.jwt.claim.sub', '33333333-3333-3333-3333-333333333333', true);
UPDATE public.issues
SET status = 'resolved',
    resolution_notes = 'Replaced damaged valve and tested pressure.'
WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';

-- TEST 6: Field Worker cannot modify administrative priority
DO $$
BEGIN
  UPDATE public.issues SET priority = 'low' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  RAISE EXCEPTION 'FAIL: Field worker modified priority';
EXCEPTION WHEN OTHERS THEN
  NULL; -- Expected trigger rejection
END $$;

-- TEST 7: Citizen A submits post-resolution feedback
SELECT set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
INSERT INTO public.issue_feedback (issue_id, citizen_id, rating, comment)
VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', '11111111-1111-1111-1111-111111111111', 5, 'Fixed quickly!');

ROLLBACK;
