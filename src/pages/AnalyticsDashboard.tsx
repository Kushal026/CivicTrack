import { useEffect, useState, useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import { issueTypes, getIssueCategoryLabel } from "@/data/issueTypes";
import { ISSUE_PRIORITY_OPTIONS, ISSUE_STATUS_OPTIONS } from "@/components/StatusBadge";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import HotspotMap from "@/components/HotspotMap";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { exportAnalyticsPdfReport, exportComplaintsCsv } from "@/lib/exportReports";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";
import { BarChart3, Download, FileSpreadsheet, FilterX, MapPin } from "lucide-react";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type DepartmentRow = Database["public"]["Tables"]["departments"]["Row"];
type IssuePriority = Database["public"]["Enums"]["issue_priority"];
type IssueStatus = Database["public"]["Enums"]["issue_status"];

interface AnalyticsPayload {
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
  monthly_trends: { month: string; total: number; resolved: number }[];
  yearly_summary: {
    year: string;
    total: number;
    resolved: number;
    sla_compliance_pct: number | null;
  }[];
  by_category: {
    category: string;
    total: number;
    resolved: number;
    avg_resolution_hours: number;
  }[];
  by_department: {
    department_id: string;
    department_name: string;
    total: number;
    resolved: number;
    overdue: number;
    avg_resolution_hours: number;
    sla_compliance_pct: number | null;
  }[];
  by_priority: { priority: string; count: number }[];
  worker_stats: {
    worker_id: string;
    worker_name: string;
    total_assigned: number;
    completed: number;
    in_progress: number;
    overdue: number;
  }[];
}

const PRIORITY_COLORS: Record<string, string> = {
  critical: "#dc2626",
  high: "#ea580c",
  medium: "#1d63dc",
  low: "#64748b",
};

const AnalyticsDashboard = () => {
  const { user } = useAuth();

  const [analytics, setAnalytics] = useState<AnalyticsPayload | null>(null);
  const [filteredIssues, setFilteredIssues] = useState<IssueRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [category, setCategory] = useState("all");
  const [departmentId, setDepartmentId] = useState("all");
  const [priority, setPriority] = useState("all");
  const [status, setStatus] = useState("all");
  const [locationQuery, setLocationQuery] = useState("");

  const fetchAnalytics = useCallback(async () => {
    setLoading(true);
    setError(null);

    const startIso = startDate ? new Date(startDate).toISOString() : null;
    const endIso = endDate ? new Date(`${endDate}T23:59:59`).toISOString() : null;
    const catParam = category === "all" ? null : category;
    const deptParam = departmentId === "all" ? null : departmentId;
    const prioParam = priority === "all" ? null : (priority as IssuePriority);
    const statusParam = status === "all" ? null : (status as IssueStatus);
    const locParam = locationQuery.trim() || null;

    let issuesQuery = supabase
      .from("issues")
      .select("*")
      .eq("is_duplicate", false)
      .order("created_at", { ascending: false });

    if (startIso) issuesQuery = issuesQuery.gte("created_at", startIso);
    if (endIso) issuesQuery = issuesQuery.lte("created_at", endIso);
    if (catParam) issuesQuery = issuesQuery.eq("issue_type", catParam);
    if (deptParam) issuesQuery = issuesQuery.eq("department_id", deptParam);
    if (prioParam) issuesQuery = issuesQuery.eq("priority", prioParam);
    if (statusParam) issuesQuery = issuesQuery.eq("status", statusParam);
    if (locParam) {
      issuesQuery = issuesQuery.or(
        `location_address.ilike.%${locParam}%,complaint_code.ilike.%${locParam}%`
      );
    }

    const [rpcRes, issuesRes, deptRes] = await Promise.all([
      supabase.rpc("get_civic_analytics", {
        _start_date: startIso,
        _end_date: endIso,
        _category: catParam,
        _department_id: deptParam,
        _priority: prioParam,
        _status: statusParam,
        _location_query: locParam,
      }),
      issuesQuery,
      supabase.from("departments").select("*").order("name"),
    ]);

    if (rpcRes.error || issuesRes.error || deptRes.error) {
      setError(
        rpcRes.error?.message ||
          issuesRes.error?.message ||
          deptRes.error?.message ||
          "Failed to load civic analytics."
      );
      setLoading(false);
      return;
    }

    setAnalytics(rpcRes.data as unknown as AnalyticsPayload);
    setFilteredIssues(issuesRes.data ?? []);
    setDepartments(deptRes.data ?? []);
    setLoading(false);
  }, [startDate, endDate, category, departmentId, priority, status, locationQuery]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics]);

  const resetFilters = () => {
    setStartDate("");
    setEndDate("");
    setCategory("all");
    setDepartmentId("all");
    setPriority("all");
    setStatus("all");
    setLocationQuery("");
  };

  const departmentMap = new Map(departments.map((d) => [d.id, d.name]));

  const filterSummary = [
    startDate ? `From ${startDate}` : null,
    endDate ? `To ${endDate}` : null,
    category !== "all" ? `Category: ${getIssueCategoryLabel(category)}` : null,
    departmentId !== "all" ? `Dept: ${departmentMap.get(departmentId) ?? departmentId}` : null,
    priority !== "all" ? `Priority: ${priority}` : null,
    status !== "all" ? `Status: ${status}` : null,
    locationQuery.trim() ? `Location: ${locationQuery.trim()}` : null,
  ]
    .filter(Boolean)
    .join(", ") || "All records";

  const metrics = analytics?.metrics;
  const resolvedVsUnresolved = metrics
    ? [
        { name: "Resolved / Closed", value: metrics.resolved },
        { name: "Unresolved", value: Math.max(0, metrics.total - metrics.resolved) },
      ].filter((d) => d.value > 0)
    : [];

  const categoryChartData = (analytics?.by_category ?? []).map((c) => ({
    ...c,
    label: getIssueCategoryLabel(c.category),
  }));

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10 space-y-8">
        {/* Header + Export Actions */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-foreground flex items-center gap-2.5">
              <BarChart3 className="h-7 w-7 text-primary" aria-hidden="true" />
              Civic Analytics &amp; Reporting
            </h1>
            <p className="text-muted-foreground mt-1">
              Real-time municipal insights, SLA compliance, department performance, and exportable reports.
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!analytics || filteredIssues.length === 0}
              onClick={() => exportComplaintsCsv(filteredIssues, departmentMap)}
              className="gap-1.5"
            >
              <FileSpreadsheet className="h-4 w-4 text-accent" />
              Export CSV
            </Button>
            <Button
              size="sm"
              disabled={!analytics}
              onClick={() => {
                if (!analytics) return;
                exportAnalyticsPdfReport({
                  metrics: analytics.metrics,
                  monthlyTrends: analytics.monthly_trends,
                  yearlySummary: analytics.yearly_summary,
                  departmentStats: analytics.by_department,
                  issues: filteredIssues,
                  filterSummary,
                });
              }}
              className="gap-1.5"
            >
              <Download className="h-4 w-4" />
              Download PDF Report
            </Button>
          </div>
        </div>

        {/* Filters */}
        <Card className="shadow-sm">
          <CardContent className="pt-5 pb-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="space-y-1">
                <Label className="text-xs">Start Date</Label>
                <Input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">End Date</Label>
                <Input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Category</Label>
                <Select value={category} onValueChange={setCategory}>
                  <SelectTrigger>
                    <SelectValue placeholder="All Categories" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {issueTypes.map((t) => (
                      <SelectItem key={t.id} value={t.id}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Department</Label>
                <Select value={departmentId} onValueChange={setDepartmentId}>
                  <SelectTrigger>
                    <SelectValue placeholder="All Departments" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Departments</SelectItem>
                    {departments.map((d) => (
                      <SelectItem key={d.id} value={d.id}>
                        {d.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Priority</Label>
                <Select value={priority} onValueChange={setPriority}>
                  <SelectTrigger>
                    <SelectValue placeholder="All Priorities" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Priorities</SelectItem>
                    {ISSUE_PRIORITY_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Status</Label>
                <Select value={status} onValueChange={setStatus}>
                  <SelectTrigger>
                    <SelectValue placeholder="All Statuses" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Statuses</SelectItem>
                    {ISSUE_STATUS_OPTIONS.map((o) => (
                      <SelectItem key={o.value} value={o.value}>
                        {o.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1">
                <Label className="text-xs">Location / ID</Label>
                <Input
                  placeholder="Ward, street, or CT-ID..."
                  value={locationQuery}
                  onChange={(e) => setLocationQuery(e.target.value)}
                />
              </div>
              <div className="flex items-end">
                <Button variant="ghost" size="sm" onClick={resetFilters} className="gap-1.5">
                  <FilterX className="h-4 w-4" />
                  Reset Filters
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        {loading ? (
          <LoadingState message="Aggregating civic analytics from database..." />
        ) : error ? (
          <ErrorState description={error} onRetry={fetchAnalytics} />
        ) : !analytics || !metrics ? (
          <EmptyState
            title="No analytics available"
            description="No complaint records were found for the selected filters."
          />
        ) : (
          <>
            {/* 10 Dashboard Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
              {[
                { label: "Total Complaints", value: metrics.total, cls: "text-foreground" },
                { label: "New Complaints", value: metrics.new_submitted, cls: "text-primary" },
                { label: "Verified", value: metrics.verified, cls: "text-blue-700" },
                { label: "Assigned", value: metrics.assigned, cls: "text-indigo-700" },
                { label: "In Progress", value: metrics.in_progress, cls: "text-amber-600" },
                { label: "Resolved / Closed", value: metrics.resolved, cls: "text-accent" },
                { label: "Reopened", value: metrics.reopened, cls: "text-purple-700" },
                { label: "Overdue", value: metrics.overdue, cls: "text-destructive" },
                {
                  label: "Avg Resolution Time",
                  value:
                    metrics.avg_resolution_hours !== null
                      ? `${metrics.avg_resolution_hours}h`
                      : "N/A",
                  cls: "text-primary",
                },
                {
                  label: "SLA Compliance",
                  value:
                    metrics.sla_compliance_pct !== null
                      ? `${metrics.sla_compliance_pct}%`
                      : "N/A",
                  cls: "text-accent",
                },
              ].map((kpi) => (
                <Card key={kpi.label} className="shadow-[var(--shadow-card)]">
                  <CardContent className="pt-5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      {kpi.label}
                    </p>
                    <p className={`text-2xl sm:text-3xl font-bold mt-1 ${kpi.cls}`}>
                      {kpi.value}
                    </p>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Charts Grid */}
            <div className="grid lg:grid-cols-2 gap-6">
              {/* 1. Monthly Complaint Trends */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Monthly Complaint Trends</CardTitle>
                  <CardDescription>Submitted vs. resolved complaints per month</CardDescription>
                </CardHeader>
                <CardContent className="h-72">
                  {analytics.monthly_trends.length === 0 ? (
                    <EmptyState title="No trend data" description="No complaints in this range." />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={analytics.monthly_trends}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" fontSize={12} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Legend />
                        <Area
                          type="monotone"
                          dataKey="total"
                          name="Total"
                          stroke="#1D63DC"
                          fill="#1D63DC"
                          fillOpacity={0.2}
                        />
                        <Area
                          type="monotone"
                          dataKey="resolved"
                          name="Resolved"
                          stroke="#14B8A6"
                          fill="#14B8A6"
                          fillOpacity={0.25}
                        />
                      </AreaChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* 2. Category-wise Distribution */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Category-Wise Distribution</CardTitle>
                  <CardDescription>Total vs. resolved by civic issue category</CardDescription>
                </CardHeader>
                <CardContent className="h-72">
                  {categoryChartData.length === 0 ? (
                    <EmptyState title="No category data" description="No complaints recorded." />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={categoryChartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="label" fontSize={11} interval={0} angle={-15} textAnchor="end" height={60} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="total" name="Total" fill="#0F2544" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="resolved" name="Resolved" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* 3. Department-wise Performance */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Department-Wise Performance</CardTitle>
                  <CardDescription>Assigned, resolved, and overdue complaints by department</CardDescription>
                </CardHeader>
                <CardContent className="h-72">
                  {analytics.by_department.length === 0 ? (
                    <EmptyState title="No department data" description="No departments found." />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.by_department}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="department_name" fontSize={11} interval={0} angle={-12} textAnchor="end" height={55} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="total" name="Total" fill="#1D63DC" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="resolved" name="Resolved" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="overdue" name="Overdue" fill="#dc2626" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* 4 & 5. Priority Distribution + Resolved vs Unresolved */}
              <div className="grid sm:grid-cols-2 gap-6">
                <Card className="shadow-[var(--shadow-card)]">
                  <CardHeader>
                    <CardTitle className="text-base">Priority Distribution</CardTitle>
                  </CardHeader>
                  <CardContent className="h-60">
                    {analytics.by_priority.length === 0 ? (
                      <EmptyState title="No data" description="No complaints." />
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={analytics.by_priority}
                            dataKey="count"
                            nameKey="priority"
                            cx="50%"
                            cy="50%"
                            outerRadius={70}
                            label
                          >
                            {analytics.by_priority.map((entry) => (
                              <Cell
                                key={entry.priority}
                                fill={PRIORITY_COLORS[entry.priority] ?? "#1D63DC"}
                              />
                            ))}
                          </Pie>
                          <Tooltip />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>

                <Card className="shadow-[var(--shadow-card)]">
                  <CardHeader>
                    <CardTitle className="text-base">Resolved vs. Unresolved</CardTitle>
                  </CardHeader>
                  <CardContent className="h-60">
                    {resolvedVsUnresolved.length === 0 ? (
                      <EmptyState title="No data" description="No complaints." />
                    ) : (
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={resolvedVsUnresolved}
                            dataKey="value"
                            nameKey="name"
                            cx="50%"
                            cy="50%"
                            outerRadius={70}
                            label
                          >
                            <Cell fill="#14B8A6" />
                            <Cell fill="#0F2544" />
                          </Pie>
                          <Tooltip />
                          <Legend />
                        </PieChart>
                      </ResponsiveContainer>
                    )}
                  </CardContent>
                </Card>
              </div>

              {/* 6. Average Resolution Time by Category */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Avg Resolution Time by Category (Hours)</CardTitle>
                  <CardDescription>Mean hours from submission to resolution</CardDescription>
                </CardHeader>
                <CardContent className="h-72">
                  {categoryChartData.length === 0 ? (
                    <EmptyState title="No resolution data" description="No resolved complaints yet." />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={categoryChartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="label" fontSize={11} interval={0} angle={-15} textAnchor="end" height={60} />
                        <YAxis fontSize={12} />
                        <Tooltip />
                        <Bar
                          dataKey="avg_resolution_hours"
                          name="Avg Hours"
                          fill="#1D63DC"
                          radius={[4, 4, 0, 0]}
                        />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>

              {/* 7. Field Worker Task Completion Statistics */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Field Worker Task Completion</CardTitle>
                  <CardDescription>Assigned, in-progress, completed, and overdue tasks</CardDescription>
                </CardHeader>
                <CardContent className="h-72">
                  {analytics.worker_stats.length === 0 ? (
                    <EmptyState
                      title="No field worker data"
                      description="Assign field workers to view task completion statistics."
                    />
                  ) : (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.worker_stats}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="worker_name" fontSize={11} />
                        <YAxis allowDecimals={false} fontSize={12} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="total_assigned" name="Assigned" fill="#0F2544" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="completed" name="Completed" fill="#14B8A6" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="overdue" name="Overdue" fill="#dc2626" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                </CardContent>
              </Card>
            </div>

            {/* 8. Geographic Complaint Hotspots */}
            <Card className="shadow-[var(--shadow-card)]">
              <CardHeader>
                <CardTitle className="text-lg flex items-center gap-2">
                  <MapPin className="h-5 w-5 text-accent" />
                  Geographic Complaint Hotspots
                </CardTitle>
                <CardDescription>
                  Spatial density heatmap weighted by complaint priority score
                </CardDescription>
              </CardHeader>
              <CardContent>
                <HotspotMap issues={filteredIssues} />
              </CardContent>
            </Card>

            {/* Department-wise & Yearly Summary Tables */}
            <div className="grid lg:grid-cols-2 gap-6">
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Department Performance Report</CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  <table className="w-full text-sm text-left">
                    <thead className="border-b text-xs uppercase text-muted-foreground">
                      <tr>
                        <th className="py-2 pr-3">Department</th>
                        <th className="py-2 px-2 text-right">Total</th>
                        <th className="py-2 px-2 text-right">Resolved</th>
                        <th className="py-2 px-2 text-right">Avg (h)</th>
                        <th className="py-2 pl-2 text-right">SLA %</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {analytics.by_department.map((d) => (
                        <tr key={d.department_id}>
                          <td className="py-2.5 pr-3 font-medium">{d.department_name}</td>
                          <td className="py-2.5 px-2 text-right">{d.total}</td>
                          <td className="py-2.5 px-2 text-right text-accent font-semibold">{d.resolved}</td>
                          <td className="py-2.5 px-2 text-right">{d.avg_resolution_hours}</td>
                          <td className="py-2.5 pl-2 text-right font-semibold">
                            {d.sla_compliance_pct !== null ? `${d.sla_compliance_pct}%` : "N/A"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>

              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="text-lg">Yearly Summary</CardTitle>
                </CardHeader>
                <CardContent className="overflow-x-auto">
                  {analytics.yearly_summary.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No yearly summary data available.</p>
                  ) : (
                    <table className="w-full text-sm text-left">
                      <thead className="border-b text-xs uppercase text-muted-foreground">
                        <tr>
                          <th className="py-2 pr-3">Year</th>
                          <th className="py-2 px-2 text-right">Total</th>
                          <th className="py-2 px-2 text-right">Resolved</th>
                          <th className="py-2 pl-2 text-right">SLA Compliance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {analytics.yearly_summary.map((y) => (
                          <tr key={y.year}>
                            <td className="py-2.5 pr-3 font-semibold">{y.year}</td>
                            <td className="py-2.5 px-2 text-right">{y.total}</td>
                            <td className="py-2.5 px-2 text-right text-accent font-semibold">{y.resolved}</td>
                            <td className="py-2.5 pl-2 text-right font-semibold">
                              {y.sla_compliance_pct !== null ? `${y.sla_compliance_pct}%` : "N/A"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </CardContent>
              </Card>
            </div>
          </>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default AnalyticsDashboard;
