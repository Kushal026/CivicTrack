import type { Database } from "@/integrations/supabase/types";
import { getIssueCategoryLabel } from "@/data/issueTypes";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

function escapeCsvCell(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportComplaintsCsv(
  issues: IssueRow[],
  departmentMap: Map<string, string>
) {
  const headers = [
    "Complaint ID",
    "Title",
    "Category",
    "Status",
    "Priority",
    "Priority Score",
    "Department",
    "Location Address",
    "Latitude",
    "Longitude",
    "Upvotes",
    "SLA Target (Hours)",
    "SLA Breached",
    "Submitted At",
    "Deadline",
    "Resolved At",
  ];

  const rows = issues.map((i) => [
    i.complaint_code,
    i.title,
    getIssueCategoryLabel(i.issue_type),
    i.status,
    i.priority,
    i.priority_score,
    i.department_id ? departmentMap.get(i.department_id) ?? "" : "Unassigned",
    i.location_address ?? "",
    i.latitude,
    i.longitude,
    i.upvotes,
    i.sla_target_hours,
    i.sla_breached ? "Yes" : "No",
    i.created_at,
    i.deadline ?? "",
    i.resolved_at ?? "",
  ]);

  const csvContent = [
    headers.map(escapeCsvCell).join(","),
    ...rows.map((r) => r.map(escapeCsvCell).join(",")),
  ].join("\r\n");

  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  const dateStr = new Date().toISOString().slice(0, 10);
  link.href = url;
  link.setAttribute("download", `civictrack-complaints-${dateStr}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function escapeHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function exportAnalyticsPdfReport(params: {
  metrics: {
    total: number;
    new_submitted: number;
    verified: number;
    assigned: number;
    in_progress: number;
    resolved: number;
    reopened: number;
    overdue: number;
    avg_resolution_hours: number | null;
    sla_compliance_pct: number | null;
  };
  monthlyTrends: { month: string; total: number; resolved: number }[];
  yearlySummary: { year: string; total: number; resolved: number; sla_compliance_pct: number | null }[];
  departmentStats: {
    department_name: string;
    total: number;
    resolved: number;
    overdue: number;
    avg_resolution_hours: number;
    sla_compliance_pct: number | null;
  }[];
  issues: IssueRow[];
  filterSummary: string;
}) {
  const win = window.open("", "_blank", "width=1024,height=768");
  if (!win) return;

  const { metrics, monthlyTrends, yearlySummary, departmentStats, issues, filterSummary } = params;

  const html = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>CivicTrack — Municipal Analytics Report</title>
  <style>
    body { font-family: Inter, system-ui, -apple-system, sans-serif; color: #0f2544; margin: 32px; line-height: 1.45; }
    h1 { font-size: 22px; margin: 0 0 4px; color: #0f2544; }
    h2 { font-size: 15px; margin: 24px 0 8px; border-bottom: 2px solid #1d63dc; padding-bottom: 4px; }
    .meta { font-size: 12px; color: #475569; margin-bottom: 20px; }
    .grid { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; margin-bottom: 16px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 6px; padding: 10px; background: #f8fafc; }
    .kpi-label { font-size: 10px; text-transform: uppercase; color: #64748b; font-weight: 600; }
    .kpi-val { font-size: 20px; font-weight: 700; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; font-size: 11px; margin-top: 6px; }
    th, td { border: 1px solid #e2e8f0; padding: 6px 8px; text-align: left; }
    th { background: #f1f5f9; font-weight: 600; }
    @media print { body { margin: 16px; } }
  </style>
</head>
<body>
  <h1>CivicTrack — Public Issue Reporting &amp; Resolution Report</h1>
  <div class="meta">
    Generated: ${escapeHtml(new Date().toLocaleString())} &nbsp;|&nbsp; Filters: ${escapeHtml(filterSummary)}
  </div>

  <h2>Executive Summary</h2>
  <div class="grid">
    <div class="kpi"><div class="kpi-label">Total</div><div class="kpi-val">${metrics.total}</div></div>
    <div class="kpi"><div class="kpi-label">New / Submitted</div><div class="kpi-val">${metrics.new_submitted}</div></div>
    <div class="kpi"><div class="kpi-label">Verified</div><div class="kpi-val">${metrics.verified}</div></div>
    <div class="kpi"><div class="kpi-label">Assigned</div><div class="kpi-val">${metrics.assigned}</div></div>
    <div class="kpi"><div class="kpi-label">In Progress</div><div class="kpi-val">${metrics.in_progress}</div></div>
    <div class="kpi"><div class="kpi-label">Resolved / Closed</div><div class="kpi-val">${metrics.resolved}</div></div>
    <div class="kpi"><div class="kpi-label">Reopened</div><div class="kpi-val">${metrics.reopened}</div></div>
    <div class="kpi"><div class="kpi-label">Overdue</div><div class="kpi-val">${metrics.overdue}</div></div>
    <div class="kpi"><div class="kpi-label">Avg Resolution</div><div class="kpi-val">${metrics.avg_resolution_hours !== null ? `${metrics.avg_resolution_hours}h` : "N/A"}</div></div>
    <div class="kpi"><div class="kpi-label">SLA Compliance</div><div class="kpi-val">${metrics.sla_compliance_pct !== null ? `${metrics.sla_compliance_pct}%` : "N/A"}</div></div>
  </div>

  <h2>Department-Wise Performance</h2>
  <table>
    <thead><tr><th>Department</th><th>Total</th><th>Resolved</th><th>Overdue</th><th>Avg Resolution (h)</th><th>SLA Compliance</th></tr></thead>
    <tbody>
      ${departmentStats
        .map(
          (d) =>
            `<tr><td>${escapeHtml(d.department_name)}</td><td>${d.total}</td><td>${d.resolved}</td><td>${d.overdue}</td><td>${d.avg_resolution_hours}</td><td>${d.sla_compliance_pct !== null ? `${d.sla_compliance_pct}%` : "N/A"}</td></tr>`
        )
        .join("")}
    </tbody>
  </table>

  <h2>Monthly &amp; Yearly Summaries</h2>
  <table>
    <thead><tr><th>Year</th><th>Total Complaints</th><th>Resolved</th><th>SLA Compliance</th></tr></thead>
    <tbody>
      ${yearlySummary
        .map(
          (y) =>
            `<tr><td>${escapeHtml(y.year)}</td><td>${y.total}</td><td>${y.resolved}</td><td>${y.sla_compliance_pct !== null ? `${y.sla_compliance_pct}%` : "N/A"}</td></tr>`
        )
        .join("")}
    </tbody>
  </table>
  <br />
  <table>
    <thead><tr><th>Month</th><th>Total Complaints</th><th>Resolved</th></tr></thead>
    <tbody>
      ${monthlyTrends
        .map((m) => `<tr><td>${escapeHtml(m.month)}</td><td>${m.total}</td><td>${m.resolved}</td></tr>`)
        .join("")}
    </tbody>
  </table>

  <h2>Complaint Records (${issues.length})</h2>
  <table>
    <thead><tr><th>ID</th><th>Title</th><th>Category</th><th>Status</th><th>Priority</th><th>Score</th><th>Submitted</th></tr></thead>
    <tbody>
      ${issues
        .slice(0, 100)
        .map(
          (i) =>
            `<tr><td>${escapeHtml(i.complaint_code)}</td><td>${escapeHtml(i.title)}</td><td>${escapeHtml(getIssueCategoryLabel(i.issue_type))}</td><td>${escapeHtml(i.status)}</td><td>${escapeHtml(i.priority)}</td><td>${i.priority_score}</td><td>${escapeHtml(i.created_at.slice(0, 10))}</td></tr>`
        )
        .join("")}
    </tbody>
  </table>
  <script>window.onload = () => { window.print(); };</script>
</body>
</html>`;

  win.document.open();
  win.document.write(html);
  win.document.close();
}
