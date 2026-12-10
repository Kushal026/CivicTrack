-- PART 3: Enable direct public complaint submission without requiring login
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard/project/qsdrpfdpxstbqxocxodf/sql/new

-- 1. Create a dedicated public citizen record in auth.users, profiles, and user_roles
INSERT INTO auth.users (id, email, raw_user_meta_data)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'public-reporter@civictrack.local',
  '{"name": "Public Citizen"}'::jsonb
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.profiles (id, name, email)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'Public Citizen',
  'public-reporter@civictrack.local'
)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.user_roles (user_id, role)
VALUES ('00000000-0000-0000-0000-000000000001', 'citizen'::public.app_role)
ON CONFLICT (user_id) DO NOTHING;

-- 2. Ensure anon & authenticated roles have table/sequence permissions
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT ON public.issues TO anon, authenticated;
GRANT SELECT, INSERT ON public.duplicate_candidates TO anon, authenticated;

-- 3. Allow public (unauthenticated) complaint submissions using the public citizen ID
DROP POLICY IF EXISTS "Public or authenticated users can create issues" ON public.issues;
CREATE POLICY "Public or authenticated users can create issues"
  ON public.issues
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    auth.uid() = created_by
    OR created_by = '00000000-0000-0000-0000-000000000001'::uuid
  );

-- 4. Allow public photo uploads into the 'public/' folder of issue-images
DROP POLICY IF EXISTS "Public or authenticated users can upload issue images" ON storage.objects;
CREATE POLICY "Public or authenticated users can upload issue images"
  ON storage.objects
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    bucket_id = 'issue-images'
    AND (
      (auth.uid() IS NOT NULL AND (storage.foldername(name))[1] = auth.uid()::text)
      OR (storage.foldername(name))[1] = 'public'
    )
  );

-- 5. Allow recording duplicate suggestions for public submissions
DROP POLICY IF EXISTS "Public or authenticated users can record duplicate candidates" ON public.duplicate_candidates;
CREATE POLICY "Public or authenticated users can record duplicate candidates"
  ON public.duplicate_candidates
  FOR INSERT
  TO anon, authenticated
  WITH CHECK (
    public.is_admin(auth.uid())
    OR EXISTS (
      SELECT 1 FROM public.issues i
      WHERE i.id = duplicate_issue_id
        AND (
          i.created_by = auth.uid()
          OR i.created_by = '00000000-0000-0000-0000-000000000001'::uuid
        )
    )
  );
