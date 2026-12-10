-- PART 5: Seed 3 Field Workers per Department (15 Workers Total)
-- Run this in Supabase SQL Editor: https://supabase.com/dashboard/project/qsdrpfdpxstbqxocxodf/sql/new

DO $$
DECLARE
  dept_roads UUID;
  dept_sanitation UUID;
  dept_lighting UUID;
  dept_water UUID;
  dept_safety UUID;
BEGIN
  SELECT id INTO dept_roads FROM public.departments WHERE name = 'Roads & Infrastructure' LIMIT 1;
  SELECT id INTO dept_sanitation FROM public.departments WHERE name = 'Sanitation & Waste' LIMIT 1;
  SELECT id INTO dept_lighting FROM public.departments WHERE name = 'Street Lighting' LIMIT 1;
  SELECT id INTO dept_water FROM public.departments WHERE name = 'Water & Drainage' LIMIT 1;
  SELECT id INTO dept_safety FROM public.departments WHERE name = 'Public Safety' LIMIT 1;

  -- Insert 15 auth.users rows for the 3 workers in each of the 5 departments
  INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    -- Roads & Infrastructure (3)
    ('10000000-0000-0000-0000-000000000101', 'aarav.roads@civictrack.local', '{"name": "Aarav Sharma"}'),
    ('10000000-0000-0000-0000-000000000102', 'rohan.roads@civictrack.local', '{"name": "Rohan Verma"}'),
    ('10000000-0000-0000-0000-000000000103', 'vikram.roads@civictrack.local', '{"name": "Vikram Nair"}'),
    -- Sanitation & Waste (3)
    ('10000000-0000-0000-0000-000000000201', 'priya.sanitation@civictrack.local', '{"name": "Priya Patel"}'),
    ('10000000-0000-0000-0000-000000000202', 'deepak.sanitation@civictrack.local', '{"name": "Deepak Joshi"}'),
    ('10000000-0000-0000-0000-000000000203', 'suresh.sanitation@civictrack.local', '{"name": "Suresh Yadav"}'),
    -- Street Lighting (3)
    ('10000000-0000-0000-0000-000000000301', 'karan.lighting@civictrack.local', '{"name": "Karan Mehta"}'),
    ('10000000-0000-0000-0000-000000000302', 'ananya.lighting@civictrack.local', '{"name": "Ananya Iyer"}'),
    ('10000000-0000-0000-0000-000000000303', 'manish.lighting@civictrack.local', '{"name": "Manish Kulkarni"}'),
    -- Water & Drainage (3)
    ('10000000-0000-0000-0000-000000000401', 'rajesh.water@civictrack.local', '{"name": "Rajesh Gupta"}'),
    ('10000000-0000-0000-0000-000000000402', 'neha.water@civictrack.local', '{"name": "Neha Deshmukh"}'),
    ('10000000-0000-0000-0000-000000000403', 'amit.water@civictrack.local', '{"name": "Amit Tiwari"}'),
    -- Public Safety (3)
    ('10000000-0000-0000-0000-000000000501', 'sanjay.safety@civictrack.local', '{"name": "Sanjay Rao"}'),
    ('10000000-0000-0000-0000-000000000502', 'kavita.safety@civictrack.local', '{"name": "Kavita Reddy"}'),
    ('10000000-0000-0000-0000-000000000503', 'arjun.safety@civictrack.local', '{"name": "Arjun Malhotra"}')
  ON CONFLICT (id) DO NOTHING;

  -- Ensure profiles with department assignments and phone numbers
  INSERT INTO public.profiles (id, name, email, phone, department_id, availability) VALUES
    ('10000000-0000-0000-0000-000000000101', 'Aarav Sharma', 'aarav.roads@civictrack.local', '+91 98201 10101', dept_roads, 'available'),
    ('10000000-0000-0000-0000-000000000102', 'Rohan Verma', 'rohan.roads@civictrack.local', '+91 98201 10102', dept_roads, 'available'),
    ('10000000-0000-0000-0000-000000000103', 'Vikram Nair', 'vikram.roads@civictrack.local', '+91 98201 10103', dept_roads, 'available'),
    ('10000000-0000-0000-0000-000000000201', 'Priya Patel', 'priya.sanitation@civictrack.local', '+91 98201 20201', dept_sanitation, 'available'),
    ('10000000-0000-0000-0000-000000000202', 'Deepak Joshi', 'deepak.sanitation@civictrack.local', '+91 98201 20202', dept_sanitation, 'available'),
    ('10000000-0000-0000-0000-000000000203', 'Suresh Yadav', 'suresh.sanitation@civictrack.local', '+91 98201 20203', dept_sanitation, 'available'),
    ('10000000-0000-0000-0000-000000000301', 'Karan Mehta', 'karan.lighting@civictrack.local', '+91 98201 30301', dept_lighting, 'available'),
    ('10000000-0000-0000-0000-000000000302', 'Ananya Iyer', 'ananya.lighting@civictrack.local', '+91 98201 30302', dept_lighting, 'available'),
    ('10000000-0000-0000-0000-000000000303', 'Manish Kulkarni', 'manish.lighting@civictrack.local', '+91 98201 30303', dept_lighting, 'available'),
    ('10000000-0000-0000-0000-000000000401', 'Rajesh Gupta', 'rajesh.water@civictrack.local', '+91 98201 40401', dept_water, 'available'),
    ('10000000-0000-0000-0000-000000000402', 'Neha Deshmukh', 'neha.water@civictrack.local', '+91 98201 40402', dept_water, 'available'),
    ('10000000-0000-0000-0000-000000000403', 'Amit Tiwari', 'amit.water@civictrack.local', '+91 98201 40403', dept_water, 'available'),
    ('10000000-0000-0000-0000-000000000501', 'Sanjay Rao', 'sanjay.safety@civictrack.local', '+91 98201 50501', dept_safety, 'available'),
    ('10000000-0000-0000-0000-000000000502', 'Kavita Reddy', 'kavita.safety@civictrack.local', '+91 98201 50502', dept_safety, 'available'),
    ('10000000-0000-0000-0000-000000000503', 'Arjun Malhotra', 'arjun.safety@civictrack.local', '+91 98201 50503', dept_safety, 'available')
  ON CONFLICT (id) DO UPDATE SET
    name = EXCLUDED.name,
    phone = EXCLUDED.phone,
    department_id = EXCLUDED.department_id,
    availability = EXCLUDED.availability;

  -- Assign field_worker role to all 15 workers
  INSERT INTO public.user_roles (user_id, role) VALUES
    ('10000000-0000-0000-0000-000000000101', 'field_worker'),
    ('10000000-0000-0000-0000-000000000102', 'field_worker'),
    ('10000000-0000-0000-0000-000000000103', 'field_worker'),
    ('10000000-0000-0000-0000-000000000201', 'field_worker'),
    ('10000000-0000-0000-0000-000000000202', 'field_worker'),
    ('10000000-0000-0000-0000-000000000203', 'field_worker'),
    ('10000000-0000-0000-0000-000000000301', 'field_worker'),
    ('10000000-0000-0000-0000-000000000302', 'field_worker'),
    ('10000000-0000-0000-0000-000000000303', 'field_worker'),
    ('10000000-0000-0000-0000-000000000401', 'field_worker'),
    ('10000000-0000-0000-0000-000000000402', 'field_worker'),
    ('10000000-0000-0000-0000-000000000403', 'field_worker'),
    ('10000000-0000-0000-0000-000000000501', 'field_worker'),
    ('10000000-0000-0000-0000-000000000502', 'field_worker'),
    ('10000000-0000-0000-0000-000000000503', 'field_worker')
  ON CONFLICT (user_id) DO UPDATE SET role = 'field_worker';
END $$;
