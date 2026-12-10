-- CivicTrack Civic Analytics & Reporting Aggregation RPC
-- Computes metrics, trends, category/department/priority breakdowns, worker stats,
-- and yearly summaries directly in PostgreSQL, restricted to administrators.

CREATE OR REPLACE FUNCTION public.get_civic_analytics(
  _start_date TIMESTAMPTZ DEFAULT NULL,
  _end_date TIMESTAMPTZ DEFAULT NULL,
  _category TEXT DEFAULT NULL,
  _department_id UUID DEFAULT NULL,
  _priority public.issue_priority DEFAULT NULL,
  _status public.issue_status DEFAULT NULL,
  _location_query TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  result JSONB;
BEGIN
  IF NOT public.is_admin(auth.uid()) THEN
    RAISE EXCEPTION 'Unauthorized: administrator access required';
  END IF;

  WITH filtered AS (
    SELECT i.*
    FROM public.issues i
    WHERE i.is_duplicate = false
      AND (_start_date IS NULL OR i.created_at >= _start_date)
      AND (_end_date IS NULL OR i.created_at <= _end_date)
      AND (_category IS NULL OR i.issue_type = _category)
      AND (_department_id IS NULL OR i.department_id = _department_id)
      AND (_priority IS NULL OR i.priority = _priority)
      AND (_status IS NULL OR i.status = _status)
      AND (
        _location_query IS NULL
        OR trim(_location_query) = ''
        OR COALESCE(i.location_address, '') ILIKE '%' || trim(_location_query) || '%'
        OR i.complaint_code ILIKE '%' || trim(_location_query) || '%'
      )
  ),
  metrics_cte AS (
    SELECT
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status = 'submitted')::INTEGER AS new_submitted,
      COUNT(*) FILTER (WHERE status = 'verified')::INTEGER AS verified,
      COUNT(*) FILTER (WHERE status = 'assigned')::INTEGER AS assigned,
      COUNT(*) FILTER (WHERE status = 'in_progress')::INTEGER AS in_progress,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COUNT(*) FILTER (WHERE status = 'reopened')::INTEGER AS reopened,
      COUNT(*) FILTER (
        WHERE status NOT IN ('resolved', 'closed', 'rejected')
          AND deadline IS NOT NULL
          AND (deadline < NOW() OR sla_breached = true)
      )::INTEGER AS overdue,
      ROUND(
        AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
        FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC,
        1
      ) AS avg_resolution_hours,
      CASE
        WHEN COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(*) FILTER (
              WHERE status IN ('resolved', 'closed')
                AND resolved_at IS NOT NULL
                AND sla_breached = false
                AND (deadline IS NULL OR resolved_at <= deadline)
            )::NUMERIC
            / COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM filtered
  ),
  monthly_cte AS (
    SELECT
      to_char(date_trunc('month', created_at), 'YYYY-MM') AS month,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved
    FROM filtered
    GROUP BY date_trunc('month', created_at)
    ORDER BY date_trunc('month', created_at)
  ),
  yearly_cte AS (
    SELECT
      to_char(date_trunc('year', created_at), 'YYYY') AS year,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      CASE
        WHEN COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(*) FILTER (
              WHERE status IN ('resolved', 'closed')
                AND resolved_at IS NOT NULL
                AND sla_breached = false
                AND (deadline IS NULL OR resolved_at <= deadline)
            )::NUMERIC
            / COUNT(*) FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM filtered
    GROUP BY date_trunc('year', created_at)
    ORDER BY date_trunc('year', created_at) DESC
  ),
  category_cte AS (
    SELECT
      COALESCE(issue_type, 'uncategorized') AS category,
      COUNT(*)::INTEGER AS total,
      COUNT(*) FILTER (WHERE status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COALESCE(
        ROUND(
          AVG(EXTRACT(EPOCH FROM (resolved_at - created_at)) / 3600.0)
          FILTER (WHERE status IN ('resolved', 'closed') AND resolved_at IS NOT NULL)::NUMERIC,
          1
        ),
        0
      ) AS avg_resolution_hours
    FROM filtered
    GROUP BY COALESCE(issue_type, 'uncategorized')
    ORDER BY total DESC
  ),
  department_cte AS (
    SELECT
      d.id AS department_id,
      d.name AS department_name,
      COUNT(f.id)::INTEGER AS total,
      COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed'))::INTEGER AS resolved,
      COUNT(f.id) FILTER (
        WHERE f.status NOT IN ('resolved', 'closed', 'rejected')
          AND f.deadline IS NOT NULL
          AND (f.deadline < NOW() OR f.sla_breached = true)
      )::INTEGER AS overdue,
      COALESCE(
        ROUND(
          AVG(EXTRACT(EPOCH FROM (f.resolved_at - f.created_at)) / 3600.0)
          FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL)::NUMERIC,
          1
        ),
        0
      ) AS avg_resolution_hours,
      CASE
        WHEN COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL) = 0 THEN NULL
        ELSE ROUND(
          (
            COUNT(f.id) FILTER (
              WHERE f.status IN ('resolved', 'closed')
                AND f.resolved_at IS NOT NULL
                AND f.sla_breached = false
                AND (f.deadline IS NULL OR f.resolved_at <= f.deadline)
            )::NUMERIC
            / COUNT(f.id) FILTER (WHERE f.status IN ('resolved', 'closed') AND f.resolved_at IS NOT NULL)::NUMERIC
          ) * 100
        )::INTEGER
      END AS sla_compliance_pct
    FROM public.departments d
    LEFT JOIN filtered f ON f.department_id = d.id
    GROUP BY d.id, d.name
    ORDER BY total DESC, d.name
  ),
  priority_cte AS (
    SELECT
      priority::TEXT AS priority,
      COUNT(*)::INTEGER AS count
    FROM filtered
    GROUP BY priority
  ),
  worker_cte AS (
    SELECT
      p.id AS worker_id,
      COALESCE(p.name, p.email, left(p.id::TEXT, 8)) AS worker_name,
      COUNT(f.id)::INTEGER AS total_assigned,
      COUNT(f.id) FILTER (
        WHERE f.work_status IN ('work_completed', 'awaiting_verification', 'verified')
          OR f.status IN ('resolved', 'closed')
      )::INTEGER AS completed,
      COUNT(f.id) FILTER (WHERE f.work_status = 'in_progress')::INTEGER AS in_progress,
      COUNT(f.id) FILTER (
        WHERE f.status NOT IN ('resolved', 'closed', 'rejected')
          AND f.deadline IS NOT NULL
          AND (f.deadline < NOW() OR f.sla_breached = true)
      )::INTEGER AS overdue
    FROM public.user_roles ur
    JOIN public.profiles p ON p.id = ur.user_id
    LEFT JOIN filtered f ON f.assigned_to = p.id
    WHERE ur.role = 'field_worker'
    GROUP BY p.id, p.name, p.email
    ORDER BY completed DESC, total_assigned DESC
  )
  SELECT jsonb_build_object(
    'metrics', (SELECT row_to_json(metrics_cte) FROM metrics_cte),
    'monthly_trends', COALESCE((SELECT jsonb_agg(row_to_json(monthly_cte)) FROM monthly_cte), '[]'::jsonb),
    'yearly_summary', COALESCE((SELECT jsonb_agg(row_to_json(yearly_cte)) FROM yearly_cte), '[]'::jsonb),
    'by_category', COALESCE((SELECT jsonb_agg(row_to_json(category_cte)) FROM category_cte), '[]'::jsonb),
    'by_department', COALESCE((SELECT jsonb_agg(row_to_json(department_cte)) FROM department_cte), '[]'::jsonb),
    'by_priority', COALESCE((SELECT jsonb_agg(row_to_json(priority_cte)) FROM priority_cte), '[]'::jsonb),
    'worker_stats', COALESCE((SELECT jsonb_agg(row_to_json(worker_cte)) FROM worker_cte), '[]'::jsonb)
  ) INTO result;

  RETURN result;
END;
$$;
