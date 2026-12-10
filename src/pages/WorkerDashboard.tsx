import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import { getIssueCategoryLabel } from "@/data/issueTypes";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import {
  WorkStatusBadge,
  PriorityBadge,
  WORK_STATUS_OPTIONS,
  WORKER_AVAILABILITY_OPTIONS,
  WorkStatus,
  WorkerAvailability,
} from "@/components/StatusBadge";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { buildUserStoragePath, validateImageFile } from "@/lib/validation";
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  ExternalLink,
  History,
  Loader2,
  MapPin,
  Wrench,
} from "lucide-react";
import { format } from "date-fns";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type VerificationRow = Database["public"]["Tables"]["resolution_verifications"]["Row"];

const WORKER_UPDATABLE_STATUSES = WORK_STATUS_OPTIONS.filter(
  (s) => s.value !== "verified"
);

const isCompletedWorkStatus = (ws: WorkStatus | null) =>
  ws === "work_completed" || ws === "awaiting_verification" || ws === "verified";

const isTaskOverdue = (issue: IssueRow) =>
  Boolean(
    issue.deadline &&
      new Date(issue.deadline).getTime() < Date.now() &&
      !isCompletedWorkStatus(issue.work_status) &&
      issue.status !== "resolved" &&
      issue.status !== "closed"
  );

const PUBLIC_WORKER_ID = "00000000-0000-0000-0000-000000000002";

const WorkerDashboard = () => {
  const { user, profile, refreshAuthData } = useAuth();
  const actorId = user?.id ?? PUBLIC_WORKER_ID;
  const { toast } = useToast();

  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [workersMap, setWorkersMap] = useState<Record<string, { name: string; department: string }>>({});
  const [selectedWorkerFilter, setSelectedWorkerFilter] = useState<string>("all");
  const [rejectedMap, setRejectedMap] = useState<Record<string, VerificationRow>>({});
  const [availability, setAvailability] = useState<WorkerAvailability>("available");
  const [updatingAvailability, setUpdatingAvailability] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);

  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        work_status: WorkStatus;
        resolution_notes: string;
        beforeFile: File | null;
        afterFile: File | null;
      }
    >
  >({});

  useEffect(() => {
    if (profile?.availability) {
      setAvailability(profile.availability);
    }
  }, [profile]);

  const fetchAssignedIssues = useCallback(async () => {
    setLoading(true);
    setError(null);

    let query = supabase
      .from("issues")
      .select("*")
      .order("deadline", { ascending: true, nullsFirst: false });

    if (user) {
      query = query.eq("assigned_to", user.id);
    } else {
      query = query.not("assigned_to", "is", null);
    }

    const [issuesRes, rolesRes, profilesRes, deptsRes] = await Promise.all([
      query,
      supabase.from("user_roles").select("user_id, role").eq("role", "field_worker"),
      supabase.from("profiles").select("id, name, email, department_id"),
      supabase.from("departments").select("id, name"),
    ]);

    if (issuesRes.error) {
      setError(issuesRes.error.message);
      setLoading(false);
      return;
    }

    const deptMap = new Map((deptsRes.data ?? []).map((d) => [d.id, d.name]));
    const workerIds = new Set((rolesRes.data ?? []).map((r) => r.user_id));
    const nextWorkersMap: Record<string, { name: string; department: string }> = {};
    (profilesRes.data ?? []).forEach((p) => {
      if (workerIds.has(p.id)) {
        nextWorkersMap[p.id] = {
          name: p.name || p.email || p.id.slice(0, 8),
          department: p.department_id ? deptMap.get(p.department_id) ?? "General" : "General",
        };
      }
    });
    setWorkersMap(nextWorkersMap);

    const list = issuesRes.data ?? [];
    setIssues(list);

    if (list.length > 0) {
      const { data: verifs } = await supabase
        .from("resolution_verifications")
        .select("*")
        .in("issue_id", list.map((i) => i.id))
        .eq("decision", "rejected")
        .order("created_at", { ascending: false });

      const nextRejected: Record<string, VerificationRow> = {};
      (verifs ?? []).forEach((v) => {
        if (!nextRejected[v.issue_id]) {
          nextRejected[v.issue_id] = v;
        }
      });
      setRejectedMap(nextRejected);
    } else {
      setRejectedMap({});
    }

    const nextDrafts: typeof drafts = {};
    list.forEach((issue) => {
      nextDrafts[issue.id] = {
        work_status: issue.work_status ?? "assigned",
        resolution_notes: issue.resolution_notes ?? "",
        beforeFile: null,
        afterFile: null,
      };
    });
    setDrafts(nextDrafts);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchAssignedIssues();
  }, [fetchAssignedIssues]);

  const handleAvailabilityChange = async (nextVal: WorkerAvailability) => {
    setUpdatingAvailability(true);
    const { error: availErr } = await supabase
      .from("profiles")
      .update({ availability: nextVal, updated_at: new Date().toISOString() })
      .eq("id", actorId);

    setUpdatingAvailability(false);

    if (availErr) {
      toast({
        title: "Update failed",
        description: availErr.message,
        variant: "destructive",
      });
      return;
    }

    setAvailability(nextVal);
    await refreshAuthData();
    toast({
      title: "Availability updated",
      description: `Status set to "${nextVal.replace("_", " ")}".`,
    });
  };

  const uploadWorkerPhoto = async (file: File, prefix: "before" | "after") => {
    const fileErr = validateImageFile(file);
    if (fileErr) throw new Error(fileErr);

    const folder = user?.id ?? "public";
    const path = buildUserStoragePath(folder, file.name, prefix);
    const { error: uploadError } = await supabase.storage
      .from("issue-images")
      .upload(path, file);

    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from("issue-images").getPublicUrl(path);
    return data.publicUrl;
  };

  const handleAcceptAssignment = async (issue: IssueRow) => {
    setSavingId(issue.id);

    const { error: acceptErr } = await supabase
      .from("issues")
      .update({ work_status: "accepted" })
      .eq("id", issue.id);

    if (acceptErr) {
      setSavingId(null);
      toast({
        title: "Could not accept assignment",
        description: acceptErr.message,
        variant: "destructive",
      });
      return;
    }

    await supabase.from("issue_updates").insert({
      issue_id: issue.id,
      author_id: issue.assigned_to ?? actorId,
      author_role: "field_worker",
      status_from: issue.status,
      status_to: issue.status,
      comment: "Field worker accepted and acknowledged the assignment.",
    });

    setSavingId(null);
    toast({
      title: "Assignment accepted",
      description: `Acknowledged ${issue.complaint_code}.`,
    });
    fetchAssignedIssues();
  };

  const handleSubmitUpdate = async (issue: IssueRow) => {
    const draft = drafts[issue.id];
    if (!draft) return;

    if (
      (draft.work_status === "work_completed" || draft.work_status === "awaiting_verification") &&
      draft.resolution_notes.trim().length < 5
    ) {
      toast({
        title: "Completion report required",
        description: "Please enter work notes / completion report (at least 5 characters).",
        variant: "destructive",
      });
      return;
    }

    setSavingId(issue.id);

    try {
      let beforeUrl = issue.before_image_url;
      let afterUrl = issue.after_image_url;

      if (draft.beforeFile) {
        beforeUrl = await uploadWorkerPhoto(draft.beforeFile, "before");
      }
      if (draft.afterFile) {
        afterUrl = await uploadWorkerPhoto(draft.afterFile, "after");
      }

      const nextIssueStatus =
        draft.work_status === "in_progress"
          ? "in_progress"
          : draft.work_status === "work_completed" || draft.work_status === "awaiting_verification"
          ? "resolved"
          : issue.status;

      const { error: updateError } = await supabase
        .from("issues")
        .update({
          work_status: draft.work_status,
          resolution_notes: draft.resolution_notes.trim() || null,
          before_image_url: beforeUrl,
          after_image_url: afterUrl,
        })
        .eq("id", issue.id);

      if (updateError) throw updateError;

      const noteText =
        draft.resolution_notes.trim() ||
        `Field worker updated work status to ${draft.work_status.replace("_", " ")}.`;

      const { error: logError } = await supabase.from("issue_updates").insert({
        issue_id: issue.id,
        author_id: issue.assigned_to ?? actorId,
        author_role: "field_worker",
        status_from: issue.status,
        status_to: nextIssueStatus,
        comment: noteText,
        before_image_url: beforeUrl,
        after_image_url: afterUrl,
      });

      if (logError) throw logError;

      toast({
        title: `Updated ${issue.complaint_code}`,
        description: `Work status set to "${draft.work_status.replace("_", " ")}".`,
      });
      fetchAssignedIssues();
    } catch (err: unknown) {
      toast({
        title: "Update failed",
        description: err instanceof Error ? err.message : "Failed to update work status.",
        variant: "destructive",
      });
    } finally {
      setSavingId(null);
    }
  };

  const filteredByWorker =
    selectedWorkerFilter === "all"
      ? issues
      : issues.filter((i) => i.assigned_to === selectedWorkerFilter);

  const activeTasks = filteredByWorker.filter((i) => !isCompletedWorkStatus(i.work_status));
  const previousTasks = filteredByWorker.filter((i) => isCompletedWorkStatus(i.work_status));

  const workload = {
    total: filteredByWorker.length,
    pending: filteredByWorker.filter(
      (i) => (i.work_status ?? "assigned") === "assigned" || i.work_status === "accepted"
    ).length,
    inProgress: filteredByWorker.filter((i) => i.work_status === "in_progress").length,
    completed: previousTasks.length,
    overdue: filteredByWorker.filter(isTaskOverdue).length,
  };

  const renderIssueCard = (issue: IssueRow, readOnly: boolean) => {
    const draft = drafts[issue.id];
    if (!draft) return null;
    const overdue = isTaskOverdue(issue);

    return (
      <Card
        key={issue.id}
        className={`shadow-[var(--shadow-card)] border-t-4 ${
          overdue ? "border-t-destructive" : "border-t-primary"
        }`}
      >
        <CardHeader>
          <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-secondary text-secondary-foreground">
                  {issue.complaint_code}
                </span>
                <CardTitle className="text-xl">{issue.title}</CardTitle>
                <WorkStatusBadge status={issue.work_status} />
                <PriorityBadge priority={issue.priority} />
                {overdue && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-destructive/10 text-destructive border border-destructive/30">
                    <AlertTriangle className="h-3 w-3" />
                    Overdue
                  </span>
                )}
              </div>
              <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                {issue.assigned_to && workersMap[issue.assigned_to] && (
                  <span className="font-semibold text-secondary dark:text-foreground">
                    Assigned Team: {workersMap[issue.assigned_to].name} ({workersMap[issue.assigned_to].department})
                  </span>
                )}
                <span className="font-medium text-primary">
                  {getIssueCategoryLabel(issue.issue_type)}
                </span>
                <a
                  href={`https://www.openstreetmap.org/?mlat=${issue.latitude}&mlon=${issue.longitude}#map=17/${issue.latitude}/${issue.longitude}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline font-medium"
                >
                  <MapPin className="h-3.5 w-3.5 text-accent" />
                  {issue.location_address ||
                    `${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)}`}
                  <ExternalLink className="h-3 w-3" />
                </a>
                {issue.deadline && (
                  <span
                    className={`inline-flex items-center gap-1 font-medium ${
                      overdue ? "text-destructive" : "text-amber-700"
                    }`}
                  >
                    <CalendarClock className="h-3.5 w-3.5" />
                    Due {format(new Date(issue.deadline), "MMM d, yyyy")}
                  </span>
                )}
              </CardDescription>
            </div>

            <div className="flex items-center gap-2 self-start">
              {!readOnly && (issue.work_status ?? "assigned") === "assigned" && (
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingId === issue.id}
                  onClick={() => handleAcceptAssignment(issue)}
                  className="gap-1.5"
                >
                  <Check className="h-4 w-4" />
                  Accept Assignment
                </Button>
              )}
              <Button variant="outline" size="sm" asChild>
                <Link to={`/issues/${issue.id}`} className="gap-1.5">
                  <History className="h-3.5 w-3.5" />
                  Timeline
                </Link>
              </Button>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-5">
          {rejectedMap[issue.id] && !readOnly && (
            <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-sm">
              <p className="text-xs font-semibold uppercase tracking-wider text-destructive mb-1">
                Previous Verification Rejected
              </p>
              <p className="text-foreground">{rejectedMap[issue.id].notes}</p>
            </div>
          )}

          <p className="text-sm text-foreground/85">{issue.description}</p>

          {(issue.image_url || issue.before_image_url || issue.after_image_url) && (
            <div className="grid sm:grid-cols-3 gap-3">
              {issue.image_url && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Citizen Photo</p>
                  <img
                    src={issue.image_url}
                    alt={issue.title}
                    className="h-36 w-full object-cover rounded-lg border"
                  />
                </div>
              )}
              {issue.before_image_url && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">Before Work</p>
                  <img
                    src={issue.before_image_url}
                    alt="Before repair"
                    className="h-36 w-full object-cover rounded-lg border"
                  />
                </div>
              )}
              {issue.after_image_url && (
                <div>
                  <p className="text-xs font-medium text-muted-foreground mb-1">After Work</p>
                  <img
                    src={issue.after_image_url}
                    alt="After repair"
                    className="h-36 w-full object-cover rounded-lg border"
                  />
                </div>
              )}
            </div>
          )}

          {readOnly ? (
            issue.resolution_notes && (
              <div className="rounded-lg border bg-muted/30 p-3.5 text-sm">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                  Completion Report
                </p>
                <p className="text-foreground/90">{issue.resolution_notes}</p>
              </div>
            )
          ) : (
            <>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-4 border-t">
                <div className="space-y-2">
                  <Label htmlFor={`status-${issue.id}`}>Work Status</Label>
                  <Select
                    value={draft.work_status}
                    onValueChange={(val: WorkStatus) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [issue.id]: { ...prev[issue.id], work_status: val },
                      }))
                    }
                  >
                    <SelectTrigger id={`status-${issue.id}`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {WORKER_UPDATABLE_STATUSES.map((opt) => (
                        <SelectItem key={opt.value} value={opt.value}>
                          {opt.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`before-${issue.id}`}>Before Photo (Optional)</Label>
                  <Input
                    id={`before-${issue.id}`}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [issue.id]: {
                          ...prev[issue.id],
                          beforeFile: e.target.files?.[0] ?? null,
                        },
                      }))
                    }
                  />
                </div>

                <div className="space-y-2">
                  <Label htmlFor={`after-${issue.id}`}>After Photo (Optional)</Label>
                  <Input
                    id={`after-${issue.id}`}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [issue.id]: {
                          ...prev[issue.id],
                          afterFile: e.target.files?.[0] ?? null,
                        },
                      }))
                    }
                  />
                </div>
              </div>

              <div className="space-y-2">
                <Label htmlFor={`notes-${issue.id}`}>Work Notes / Completion Report</Label>
                <Textarea
                  id={`notes-${issue.id}`}
                  rows={3}
                  placeholder="Describe work completed, materials used, or site observations..."
                  value={draft.resolution_notes}
                  onChange={(e) =>
                    setDrafts((prev) => ({
                      ...prev,
                      [issue.id]: {
                        ...prev[issue.id],
                        resolution_notes: e.target.value,
                      },
                    }))
                  }
                />
              </div>

              <div className="flex justify-end">
                <Button
                  onClick={() => handleSubmitUpdate(issue)}
                  disabled={savingId === issue.id}
                  className="gap-2"
                >
                  {savingId === issue.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-4 w-4" />
                  )}
                  Submit Work Update
                </Button>
              </div>
            </>
          )}
        </CardContent>
      </Card>
    );
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10 space-y-8">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h1 className="text-3xl font-bold text-foreground flex items-center gap-2.5">
              <Wrench className="h-7 w-7 text-primary" aria-hidden="true" />
              Field Worker Workspace
            </h1>
            <p className="text-muted-foreground mt-1">
              Manage assigned repairs, update field work status, upload before/after photos, and submit completion reports.
            </p>
          </div>

          <div className="flex flex-wrap gap-3">
            {!user && (
              <div className="w-full sm:w-64 space-y-1">
                <Label className="text-xs text-muted-foreground">Filter by Worker / Team</Label>
                <Select value={selectedWorkerFilter} onValueChange={setSelectedWorkerFilter}>
                  <SelectTrigger aria-label="Filter by field worker">
                    <SelectValue placeholder="All Assigned Workers" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Assigned Workers</SelectItem>
                    {Object.entries(workersMap).map(([id, info]) => (
                      <SelectItem key={id} value={id}>
                        {info.name} ({info.department})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div className="w-full sm:w-48 space-y-1">
              <Label className="text-xs text-muted-foreground">My Availability</Label>
            <Select
              value={availability}
              disabled={updatingAvailability}
              onValueChange={(v: WorkerAvailability) => handleAvailabilityChange(v)}
            >
              <SelectTrigger aria-label="Worker availability">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {WORKER_AVAILABILITY_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          </div>
        </div>

        {/* Workload Dashboard */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Total Assigned</p>
              <p className="text-3xl font-bold text-foreground mt-1">{workload.total}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Pending</p>
              <p className="text-3xl font-bold text-primary mt-1">{workload.pending}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">In Progress</p>
              <p className="text-3xl font-bold text-amber-600 mt-1">{workload.inProgress}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Completed</p>
              <p className="text-3xl font-bold text-accent mt-1">{workload.completed}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)] col-span-2 sm:col-span-1">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Overdue</p>
              <p className="text-3xl font-bold text-destructive mt-1">{workload.overdue}</p>
            </CardContent>
          </Card>
        </div>

        {loading ? (
          <LoadingState message="Loading your assignments..." />
        ) : error ? (
          <ErrorState description={error} onRetry={fetchAssignedIssues} />
        ) : (
          <Tabs defaultValue="active" className="space-y-6">
            <TabsList>
              <TabsTrigger value="active">
                Active Assignments ({activeTasks.length})
              </TabsTrigger>
              <TabsTrigger value="previous">
                Previous Assignments ({previousTasks.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="active" className="space-y-6">
              {activeTasks.length === 0 ? (
                <EmptyState
                  title="No active assignments"
                  description="You have no pending or in-progress complaints assigned to you."
                />
              ) : (
                activeTasks.map((issue) => renderIssueCard(issue, false))
              )}
            </TabsContent>

            <TabsContent value="previous" className="space-y-6">
              {previousTasks.length === 0 ? (
                <EmptyState
                  title="No completed assignments yet"
                  description="Completed and verified field assignments will appear here."
                />
              ) : (
                previousTasks.map((issue) => renderIssueCard(issue, true))
              )}
            </TabsContent>
          </Tabs>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default WorkerDashboard;
