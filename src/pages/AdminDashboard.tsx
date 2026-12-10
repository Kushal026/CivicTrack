import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, AppRole } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import { issueTypes, getIssueCategoryLabel } from "@/data/issueTypes";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import BeforeAfterCompare from "@/components/BeforeAfterCompare";
import {
  StatusBadge,
  PriorityBadge,
  WorkStatusBadge,
  ISSUE_STATUS_OPTIONS,
  ISSUE_PRIORITY_OPTIONS,
  WORKER_AVAILABILITY_OPTIONS,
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
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  ExternalLink,
  GitMerge,
  Loader2,
  MapPin,
  Search,
  Shield,
  Users,
} from "lucide-react";
import { computeSlaAnalytics, getSlaStatus } from "@/lib/prioritization";
import { scoreDuplicateCandidate } from "@/lib/duplicateDetection";
import { format } from "date-fns";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type DepartmentRow = Database["public"]["Tables"]["departments"]["Row"];
type SlaPolicyRow = Database["public"]["Tables"]["sla_policies"]["Row"];
type SlaEscalationRow = Database["public"]["Tables"]["sla_escalations"]["Row"];
type DuplicateCandidateRow = Database["public"]["Tables"]["duplicate_candidates"]["Row"];
type IssueStatus = Database["public"]["Enums"]["issue_status"];
type IssuePriority = Database["public"]["Enums"]["issue_priority"];

interface UserWithRole {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  department_id: string | null;
  availability: WorkerAvailability;
  role: AppRole;
}

const PUBLIC_ADMIN_ID = "00000000-0000-0000-0000-000000000001";

const AdminDashboard = () => {
  const { user } = useAuth();
  const actorId = user?.id ?? PUBLIC_ADMIN_ID;
  const { toast } = useToast();

  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [departments, setDepartments] = useState<DepartmentRow[]>([]);
  const [slaPolicies, setSlaPolicies] = useState<SlaPolicyRow[]>([]);
  const [escalations, setEscalations] = useState<SlaEscalationRow[]>([]);
  const [duplicateCandidates, setDuplicateCandidates] = useState<DuplicateCandidateRow[]>([]);
  const [users, setUsers] = useState<UserWithRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Filters
  const [activeTab, setActiveTab] = useState("complaints");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [locationQuery, setLocationQuery] = useState<string>("");

  const [savingIssueId, setSavingIssueId] = useState<string | null>(null);
  const [savingUserId, setSavingUserId] = useState<string | null>(null);
  const [verifyDrafts, setVerifyDrafts] = useState<
    Record<string, { notes: string; reassign_to: string }>
  >({});

  const [drafts, setDrafts] = useState<
    Record<
      string,
      {
        status: IssueStatus;
        priority: IssuePriority;
        department_id: string;
        assigned_to: string;
        deadline: string;
        rejection_reason: string;
        priority_override_reason: string;
        admin_notes: string;
      }
    >
  >({});

  const fetchAdminData = useCallback(async () => {
    setLoading(true);
    setError(null);

    // Flag any newly breached SLAs in PostgreSQL before loading
    await supabase.rpc("check_and_flag_sla_violations");

    const [issuesRes, deptRes, profilesRes, rolesRes, policiesRes, escRes, dupRes] = await Promise.all([
      supabase
        .from("issues")
        .select("*")
        .order("priority_score", { ascending: false })
        .order("created_at", { ascending: false }),
      supabase.from("departments").select("*").order("name"),
      supabase
        .from("profiles")
        .select("id, name, email, phone, department_id, availability")
        .order("created_at", { ascending: false }),
      supabase.from("user_roles").select("user_id, role"),
      supabase.from("sla_policies").select("*"),
      supabase.from("sla_escalations").select("*").order("created_at", { ascending: false }).limit(50),
      supabase
        .from("duplicate_candidates")
        .select("*")
        .order("similarity_score", { ascending: false }),
    ]);

    if (issuesRes.error || deptRes.error || profilesRes.error || rolesRes.error) {
      setError(
        issuesRes.error?.message ||
          deptRes.error?.message ||
          profilesRes.error?.message ||
          rolesRes.error?.message ||
          "Failed to load administration data."
      );
      setLoading(false);
      return;
    }

    const issueList = issuesRes.data ?? [];
    setIssues(issueList);
    setDepartments(deptRes.data ?? []);
    setSlaPolicies(policiesRes.data ?? []);
    setEscalations(escRes.data ?? []);
    setDuplicateCandidates(dupRes.data ?? []);

    const roleMap = new Map<string, AppRole>();
    (rolesRes.data ?? []).forEach((r) => roleMap.set(r.user_id, r.role));

    const mergedUsers: UserWithRole[] = (profilesRes.data ?? []).map((p) => ({
      id: p.id,
      name: p.name,
      email: p.email,
      phone: p.phone,
      department_id: p.department_id,
      availability: p.availability ?? "available",
      role: roleMap.get(p.id) ?? "citizen",
    }));
    setUsers(mergedUsers);

    const nextDrafts: typeof drafts = {};
    const nextVerifyDrafts: typeof verifyDrafts = {};
    issueList.forEach((issue) => {
      nextDrafts[issue.id] = {
        status: issue.status,
        priority: issue.priority,
        department_id: issue.department_id ?? "none",
        assigned_to: issue.assigned_to ?? "none",
        deadline: issue.deadline ? issue.deadline.slice(0, 10) : "",
        rejection_reason: issue.rejection_reason ?? "",
        priority_override_reason: issue.priority_override_reason ?? "",
        admin_notes: "",
      };
      nextVerifyDrafts[issue.id] = {
        notes: "",
        reassign_to: issue.assigned_to ?? "keep",
      };
    });
    setDrafts(nextDrafts);
    setVerifyDrafts(nextVerifyDrafts);
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchAdminData();
  }, [fetchAdminData]);

  const fieldWorkers = users.filter((u) => u.role === "field_worker");

  const handleIssueUpdate = async (issue: IssueRow) => {
    const draft = drafts[issue.id];
    if (!draft) return;

    if (draft.status === "rejected" && draft.rejection_reason.trim().length < 5) {
      toast({
        title: "Rejection reason required",
        description: "Please provide a clear rejection reason (at least 5 characters).",
        variant: "destructive",
      });
      return;
    }

    const priorityChanged = draft.priority !== issue.priority;
    if (priorityChanged && draft.priority_override_reason.trim().length < 5) {
      toast({
        title: "Override explanation required",
        description: "Please provide an explanation (at least 5 characters) when overriding priority.",
        variant: "destructive",
      });
      return;
    }

    setSavingIssueId(issue.id);

    const nextAssignedTo = draft.assigned_to === "none" ? null : draft.assigned_to;
    const nextDepartmentId = draft.department_id === "none" ? null : draft.department_id;
    const nextStatus: IssueStatus =
      nextAssignedTo && (draft.status === "submitted" || draft.status === "verified")
        ? "assigned"
        : draft.status;

    const { error: updateError } = await supabase
      .from("issues")
      .update({
        status: nextStatus,
        priority: draft.priority,
        priority_override_reason: priorityChanged
          ? draft.priority_override_reason.trim()
          : issue.priority_override_reason,
        department_id: nextDepartmentId,
        assigned_to: nextAssignedTo,
        deadline: draft.deadline ? new Date(draft.deadline).toISOString() : null,
        rejection_reason: nextStatus === "rejected" ? draft.rejection_reason.trim() : issue.rejection_reason,
      })
      .eq("id", issue.id);

    if (updateError) {
      setSavingIssueId(null);
      toast({
        title: "Update failed",
        description: updateError.message,
        variant: "destructive",
      });
      return;
    }

    if (priorityChanged) {
      await supabase.from("sla_escalations").insert({
        issue_id: issue.id,
        escalation_level: 1,
        previous_priority: issue.priority,
        new_priority: draft.priority,
        reason: `Admin priority override: ${draft.priority_override_reason.trim()}`,
        triggered_by: actorId,
      });
    }

    const remarks = draft.admin_notes.trim()
      ? draft.admin_notes.trim()
      : nextStatus === "rejected"
      ? `Rejected: ${draft.rejection_reason.trim()}`
      : `Status updated to ${nextStatus.replace("_", " ")} (priority: ${draft.priority}).`;

    await supabase.from("issue_updates").insert({
      issue_id: issue.id,
      author_id: actorId,
      author_role: "admin",
      status_from: issue.status,
      status_to: nextStatus,
      comment: remarks,
    });

    setSavingIssueId(null);
    toast({
      title: `Complaint ${issue.complaint_code} updated`,
      description: `Status is now "${nextStatus.replace("_", " ")}".`,
    });
    fetchAdminData();
  };

  const handleVerifyFieldWork = async (issue: IssueRow) => {
    const vNotes =
      verifyDrafts[issue.id]?.notes.trim() || "Administrator verified completed field work.";
    setSavingIssueId(issue.id);

    const { error: verifyErr } = await supabase
      .from("issues")
      .update({ work_status: "verified" })
      .eq("id", issue.id);

    if (verifyErr) {
      setSavingIssueId(null);
      toast({
        title: "Verification failed",
        description: verifyErr.message,
        variant: "destructive",
      });
      return;
    }

    await Promise.all([
      supabase.from("resolution_verifications").insert({
        issue_id: issue.id,
        worker_id: issue.assigned_to,
        reviewed_by: actorId,
        decision: "approved",
        notes: vNotes,
        before_image_url: issue.before_image_url,
        after_image_url: issue.after_image_url,
      }),
      supabase.from("issue_updates").insert({
        issue_id: issue.id,
        author_id: actorId,
        author_role: "admin",
        status_from: issue.status,
        status_to: "resolved",
        comment: `Resolution verified: ${vNotes}`,
        before_image_url: issue.before_image_url,
        after_image_url: issue.after_image_url,
      }),
    ]);

    setSavingIssueId(null);
    toast({
      title: `Resolution approved for ${issue.complaint_code}`,
      description: "Complaint marked as Resolved and citizen notified.",
    });
    fetchAdminData();
  };

  const handleRejectFieldWork = async (issue: IssueRow) => {
    const vDraft = verifyDrafts[issue.id] ?? { notes: "", reassign_to: "keep" };
    if (vDraft.notes.trim().length < 5) {
      toast({
        title: "Rejection reason required",
        description: "Please provide a reason (at least 5 characters) for rejecting the resolution.",
        variant: "destructive",
      });
      return;
    }

    setSavingIssueId(issue.id);
    const reassignWorker =
      vDraft.reassign_to && vDraft.reassign_to !== "keep" ? vDraft.reassign_to : issue.assigned_to;
    const isReassigned = reassignWorker !== issue.assigned_to;

    const { error: rejectErr } = await supabase
      .from("issues")
      .update({
        status: isReassigned ? "assigned" : "in_progress",
        work_status: isReassigned ? "assigned" : "in_progress",
        assigned_to: reassignWorker,
      })
      .eq("id", issue.id);

    if (rejectErr) {
      setSavingIssueId(null);
      toast({
        title: "Rejection failed",
        description: rejectErr.message,
        variant: "destructive",
      });
      return;
    }

    await Promise.all([
      supabase.from("resolution_verifications").insert({
        issue_id: issue.id,
        worker_id: issue.assigned_to,
        reviewed_by: actorId,
        decision: "rejected",
        notes: vDraft.notes.trim(),
        before_image_url: issue.before_image_url,
        after_image_url: issue.after_image_url,
      }),
      supabase.from("issue_updates").insert({
        issue_id: issue.id,
        author_id: actorId,
        author_role: "admin",
        status_from: issue.status,
        status_to: isReassigned ? "assigned" : "in_progress",
        comment: `Resolution rejected by admin: ${vDraft.notes.trim()}${
          isReassigned ? " (Task reassigned)" : ""
        }`,
      }),
    ]);

    setSavingIssueId(null);
    toast({
      title: `Resolution rejected for ${issue.complaint_code}`,
      description: isReassigned
        ? "Task reassigned to another field worker."
        : "Returned to field worker for rework.",
    });
    fetchAdminData();
  };

  const handleRoleChange = async (targetUserId: string, nextRole: AppRole) => {
    setSavingUserId(targetUserId);

    const { error: roleError } = await supabase
      .from("user_roles")
      .upsert(
        {
          user_id: targetUserId,
          role: nextRole,
          assigned_by: actorId,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

    setSavingUserId(null);

    if (roleError) {
      toast({
        title: "Role update failed",
        description: roleError.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "User role updated",
      description: `Assigned role "${nextRole.replace("_", " ")}".`,
    });
    fetchAdminData();
  };

  const handleUserDepartmentChange = async (targetUserId: string, deptId: string) => {
    setSavingUserId(targetUserId);

    const { error: deptError } = await supabase
      .from("profiles")
      .update({
        department_id: deptId === "none" ? null : deptId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUserId);

    setSavingUserId(null);

    if (deptError) {
      toast({
        title: "Department update failed",
        description: deptError.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Department updated",
      description: "Worker department assignment saved.",
    });
    fetchAdminData();
  };

  const handleUserAvailabilityChange = async (
    targetUserId: string,
    availability: WorkerAvailability
  ) => {
    setSavingUserId(targetUserId);

    const { error: availErr } = await supabase
      .from("profiles")
      .update({
        availability,
        updated_at: new Date().toISOString(),
      })
      .eq("id", targetUserId);

    setSavingUserId(null);

    if (availErr) {
      toast({
        title: "Availability update failed",
        description: availErr.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Availability updated",
      description: `Worker availability set to "${availability.replace("_", " ")}".`,
    });
    fetchAdminData();
  };

  const filteredIssues = issues.filter((issue) => {
    if (statusFilter !== "all" && issue.status !== statusFilter) return false;
    if (categoryFilter !== "all" && issue.issue_type !== categoryFilter) return false;
    if (priorityFilter !== "all" && issue.priority !== priorityFilter) return false;
    if (locationQuery.trim()) {
      const q = locationQuery.trim().toLowerCase();
      const addr = (issue.location_address ?? "").toLowerCase();
      const coords = `${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)}`;
      const code = (issue.complaint_code ?? "").toLowerCase();
      if (!addr.includes(q) && !coords.includes(q) && !code.includes(q)) return false;
    }
    return true;
  });

  const slaMetrics = computeSlaAnalytics(issues);

  const handleSaveSlaTarget = async (priority: IssuePriority, targetHours: number) => {
    if (!Number.isFinite(targetHours) || targetHours < 1) return;
    const { error: slaErr } = await supabase
      .from("sla_policies")
      .update({
        target_hours: targetHours,
        updated_by: actorId,
        updated_at: new Date().toISOString(),
      })
      .eq("priority", priority);

    if (slaErr) {
      toast({
        title: "SLA update failed",
        description: slaErr.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "SLA policy updated",
      description: `${priority.toUpperCase()} target set to ${targetHours} hours.`,
    });
    fetchAdminData();
  };

  const handleMergeDuplicate = async (duplicateId: string, primaryId: string) => {
    setSavingIssueId(duplicateId);
    const { error: mergeErr } = await supabase.rpc("merge_duplicate_complaint", {
      _duplicate_id: duplicateId,
      _primary_id: primaryId,
      _notes: "Confirmed duplicate by administrator",
    });
    setSavingIssueId(null);

    if (mergeErr) {
      toast({
        title: "Merge failed",
        description: mergeErr.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Duplicates merged",
      description: "Duplicate linked to primary complaint and history preserved.",
    });
    fetchAdminData();
  };

  const handleRejectDuplicate = async (candidateId: string) => {
    const { error: rejErr } = await supabase
      .from("duplicate_candidates")
      .update({
        status: "rejected",
        reviewed_by: actorId,
        reviewed_at: new Date().toISOString(),
      })
      .eq("id", candidateId);

    if (rejErr) {
      toast({
        title: "Action failed",
        description: rejErr.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Duplicate suggestion dismissed",
      description: "Marked as separate complaints.",
    });
    fetchAdminData();
  };

  const handleScanDuplicates = async () => {
    const open = issues.filter(
      (i) => !i.is_duplicate && i.status !== "closed" && i.status !== "rejected"
    );
    const toInsert: Database["public"]["Tables"]["duplicate_candidates"]["Insert"][] = [];

    for (let i = 0; i < open.length; i++) {
      for (let j = i + 1; j < open.length; j++) {
        const a = open[i];
        const b = open[j];
        const older = new Date(a.created_at).getTime() <= new Date(b.created_at).getTime() ? a : b;
        const newer = older.id === a.id ? b : a;
        const match = scoreDuplicateCandidate(
          {
            title: newer.title,
            description: newer.description,
            issue_type: newer.issue_type ?? "",
            latitude: newer.latitude,
            longitude: newer.longitude,
            hasImage: Boolean(newer.image_url),
            created_at: newer.created_at,
          },
          older
        );
        if (match.score >= 50 && match.distanceMeters <= 500) {
          toInsert.push({
            primary_issue_id: older.id,
            duplicate_issue_id: newer.id,
            similarity_score: match.score,
            distance_meters: match.distanceMeters,
            match_reasons: match.reasons,
            status: "pending",
          });
        }
      }
    }

    if (toInsert.length === 0) {
      toast({ title: "Scan complete", description: "No new duplicate pairs detected." });
      return;
    }

    await supabase
      .from("duplicate_candidates")
      .upsert(toInsert, { onConflict: "primary_issue_id,duplicate_issue_id", ignoreDuplicates: true });

    toast({
      title: "Duplicate scan complete",
      description: `Evaluated ${open.length} open complaints.`,
    });
    fetchAdminData();
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10 space-y-8">
        <div>
          <h1 className="text-3xl font-bold text-foreground">Municipal Administration</h1>
          <p className="text-muted-foreground mt-1">
            Review complaints, verify photographs, assign departments &amp; field workers, and manage resolution workflows.
          </p>
        </div>

        {/* SLA & Priority KPIs */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Critical</p>
              <p className="text-3xl font-bold text-destructive mt-1">{slaMetrics.criticalCount}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">High Priority</p>
              <p className="text-3xl font-bold text-orange-600 mt-1">{slaMetrics.highCount}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Approaching SLA</p>
              <p className="text-3xl font-bold text-amber-600 mt-1">{slaMetrics.approachingCount}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Overdue</p>
              <p className="text-3xl font-bold text-destructive mt-1">{slaMetrics.overdueCount}</p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">Avg Resolution</p>
              <p className="text-3xl font-bold text-primary mt-1">
                {slaMetrics.avgResolutionHours !== null ? `${slaMetrics.avgResolutionHours}h` : "N/A"}
              </p>
            </CardContent>
          </Card>
          <Card className="shadow-[var(--shadow-card)]">
            <CardContent className="pt-5">
              <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">SLA Compliance</p>
              <p className="text-3xl font-bold text-accent mt-1">
                {slaMetrics.slaCompliancePct !== null ? `${slaMetrics.slaCompliancePct}%` : "N/A"}
              </p>
            </CardContent>
          </Card>
        </div>

        {loading ? (
          <LoadingState message="Loading administration workspace..." />
        ) : error ? (
          <ErrorState description={error} onRetry={fetchAdminData} />
        ) : (
          <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
            <TabsList className="flex-wrap h-auto">
              <TabsTrigger value="complaints" className="gap-2">
                <ClipboardList className="h-4 w-4" />
                Complaints ({issues.length})
              </TabsTrigger>
              <TabsTrigger value="verifications" className="gap-2">
                <CheckCircle2 className="h-4 w-4" />
                Verifications (
                {
                  issues.filter(
                    (i) =>
                      i.work_status === "work_completed" ||
                      i.work_status === "awaiting_verification"
                  ).length
                }
                )
              </TabsTrigger>
              <TabsTrigger value="users" className="gap-2">
                <Users className="h-4 w-4" />
                Users &amp; Workers ({users.length})
              </TabsTrigger>
              <TabsTrigger value="sla" className="gap-2">
                <Clock className="h-4 w-4" />
                SLA &amp; Escalations ({escalations.length})
              </TabsTrigger>
              <TabsTrigger value="duplicates" className="gap-2">
                <Copy className="h-4 w-4" />
                Duplicates ({duplicateCandidates.filter((d) => d.status === "pending").length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="complaints" className="space-y-4">
              {(() => {
                const pendingCount = issues.filter(
                  (i) =>
                    i.work_status === "work_completed" ||
                    i.work_status === "awaiting_verification"
                ).length;
                if (pendingCount === 0) return null;
                return (
                  <Card className="border-accent/40 bg-accent/5 shadow-sm">
                    <CardContent className="py-3.5 px-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <p className="text-sm font-medium text-foreground">
                        <strong>{pendingCount}</strong> completed field task(s) are waiting for your verification review.
                      </p>
                      <Button
                        size="sm"
                        onClick={() => setActiveTab("verifications")}
                        className="bg-accent hover:bg-accent/90 text-accent-foreground self-start sm:self-auto"
                      >
                        Review &amp; Approve Completed Work
                      </Button>
                    </CardContent>
                  </Card>
                );
              })()}
              {/* Multi-criteria Filters */}
              <Card className="shadow-sm">
                <CardContent className="pt-5 pb-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div className="relative">
                      <Search className="h-4 w-4 text-muted-foreground absolute left-3 top-3" />
                      <Input
                        placeholder="Search location or CT-ID..."
                        value={locationQuery}
                        onChange={(e) => setLocationQuery(e.target.value)}
                        className="pl-9"
                        aria-label="Filter by location or complaint ID"
                      />
                    </div>

                    <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                      <SelectTrigger aria-label="Filter by category">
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

                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger aria-label="Filter by status">
                        <SelectValue placeholder="All Statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Statuses</SelectItem>
                        {ISSUE_STATUS_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>

                    <Select value={priorityFilter} onValueChange={setPriorityFilter}>
                      <SelectTrigger aria-label="Filter by priority">
                        <SelectValue placeholder="All Priorities" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All Priorities</SelectItem>
                        {ISSUE_PRIORITY_OPTIONS.map((opt) => (
                          <SelectItem key={opt.value} value={opt.value}>
                            {opt.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </CardContent>
              </Card>

              <p className="text-sm text-muted-foreground">
                Showing {filteredIssues.length} of {issues.length} complaints
              </p>

              {filteredIssues.length === 0 ? (
                <EmptyState
                  title="No matching complaints"
                  description="Try adjusting your category, location, status, or priority filters."
                />
              ) : (
                <div className="space-y-4">
                  {filteredIssues.map((issue) => {
                    const draft = drafts[issue.id];
                    if (!draft) return null;

                    return (
                      <Card key={issue.id} className="shadow-[var(--shadow-card)]">
                        <CardHeader className="pb-3">
                          <div className="flex flex-col md:flex-row md:items-start justify-between gap-3">
                            <div className="space-y-1.5">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-secondary text-secondary-foreground">
                                  {issue.complaint_code}
                                </span>
                                <CardTitle className="text-lg">{issue.title}</CardTitle>
                                <StatusBadge status={issue.status} />
                                {issue.work_status && <WorkStatusBadge status={issue.work_status} />}
                                <PriorityBadge priority={issue.priority} />
                                <span className="text-xs font-mono font-semibold text-primary">
                                  Score: {issue.priority_score}/100
                                </span>
                              </div>
                              <CardDescription className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
                                <span className="font-medium text-primary">
                                  {getIssueCategoryLabel(issue.issue_type)}
                                </span>
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="h-3.5 w-3.5 text-accent" />
                                  {issue.location_address
                                    ? `${issue.location_address} (${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)})`
                                    : `${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)}`}
                                </span>
                                <span>Reported {format(new Date(issue.created_at), "MMM d, yyyy")}</span>
                                <span>{issue.upvotes} upvotes</span>
                                {(() => {
                                  const sla = getSlaStatus(issue);
                                  const cls =
                                    sla.state === "overdue" || sla.state === "breached"
                                      ? "text-destructive font-semibold"
                                      : sla.state === "approaching"
                                      ? "text-amber-700 font-semibold"
                                      : "text-muted-foreground";
                                  return (
                                    <span className={`inline-flex items-center gap-1 ${cls}`}>
                                      <Clock className="h-3.5 w-3.5" />
                                      {sla.label}
                                    </span>
                                  );
                                })()}
                              </CardDescription>
                            </div>

                            <Button variant="outline" size="sm" asChild className="self-start shrink-0">
                              <Link to={`/issues/${issue.id}`} className="gap-1.5">
                                Timeline
                                <ExternalLink className="h-3.5 w-3.5" />
                              </Link>
                            </Button>
                          </div>
                        </CardHeader>

                        <CardContent className="space-y-4">
                          <div className="flex flex-col sm:flex-row gap-4">
                            {issue.image_url && (
                              <a
                                href={issue.image_url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="shrink-0"
                              >
                                <img
                                  src={issue.image_url}
                                  alt={issue.title}
                                  className="h-28 w-full sm:w-44 object-cover rounded-lg border hover:opacity-90 transition-opacity"
                                />
                              </a>
                            )}
                            <p className="text-sm text-foreground/85">{issue.description}</p>
                          </div>

                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t">
                            <div className="space-y-1.5">
                              <Label className="text-xs">Status</Label>
                              <Select
                                value={draft.status}
                                onValueChange={(val: IssueStatus) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: { ...prev[issue.id], status: val },
                                  }))
                                }
                              >
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {ISSUE_STATUS_OPTIONS.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs">Priority</Label>
                              <Select
                                value={draft.priority}
                                onValueChange={(val: IssuePriority) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: { ...prev[issue.id], priority: val },
                                  }))
                                }
                              >
                                <SelectTrigger>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {ISSUE_PRIORITY_OPTIONS.map((opt) => (
                                    <SelectItem key={opt.value} value={opt.value}>
                                      {opt.label}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs">Department</Label>
                              <Select
                                value={draft.department_id}
                                onValueChange={(val) =>
                                  setDrafts((prev) => {
                                    const currentWorker = fieldWorkers.find(
                                      (w) => w.id === prev[issue.id].assigned_to
                                    );
                                    const keepWorker =
                                      val === "none" ||
                                      currentWorker?.department_id === val;
                                    return {
                                      ...prev,
                                      [issue.id]: {
                                        ...prev[issue.id],
                                        department_id: val,
                                        assigned_to: keepWorker
                                          ? prev[issue.id].assigned_to
                                          : "none",
                                      },
                                    };
                                  })
                                }
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Unassigned" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">Unassigned</SelectItem>
                                  {departments.map((d) => (
                                    <SelectItem key={d.id} value={d.id}>
                                      {d.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs">Field Worker</Label>
                              <Select
                                value={draft.assigned_to}
                                onValueChange={(val) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: { ...prev[issue.id], assigned_to: val },
                                  }))
                                }
                              >
                                <SelectTrigger>
                                  <SelectValue placeholder="Unassigned" />
                                </SelectTrigger>
                                <SelectContent>
                                  <SelectItem value="none">Unassigned</SelectItem>
                                  {fieldWorkers
                                    .filter(
                                      (w) =>
                                        draft.department_id === "none" ||
                                        w.department_id === draft.department_id
                                    )
                                    .map((w) => {
                                      const dept = departments.find(
                                        (d) => d.id === w.department_id
                                      )?.name;
                                      return (
                                        <SelectItem key={w.id} value={w.id}>
                                          {w.name || w.email || w.id.slice(0, 8)}
                                          {dept && draft.department_id === "none"
                                            ? ` (${dept})`
                                            : ""}
                                        </SelectItem>
                                      );
                                    })}
                                </SelectContent>
                              </Select>
                            </div>

                            <div className="space-y-1.5">
                              <Label className="text-xs">Deadline</Label>
                              <Input
                                type="date"
                                value={draft.deadline}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: { ...prev[issue.id], deadline: e.target.value },
                                  }))
                                }
                              />
                            </div>
                          </div>

                          {draft.priority !== issue.priority && (
                            <div className="space-y-1.5">
                              <Label className="text-xs text-amber-800">
                                Priority Override Explanation (Required)
                              </Label>
                              <Input
                                placeholder="Explain why you are overriding the rule-based priority..."
                                value={draft.priority_override_reason}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: {
                                      ...prev[issue.id],
                                      priority_override_reason: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}

                          {draft.status === "rejected" && (
                            <div className="space-y-1.5">
                              <Label className="text-xs text-destructive">
                                Rejection Reason (Required)
                              </Label>
                              <Input
                                placeholder="Explain why this complaint is being rejected..."
                                value={draft.rejection_reason}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [issue.id]: {
                                      ...prev[issue.id],
                                      rejection_reason: e.target.value,
                                    },
                                  }))
                                }
                              />
                            </div>
                          )}

                          <div className="space-y-1.5">
                            <Label className="text-xs">Administrative Notes / Remarks (Recorded in Timeline)</Label>
                            <Textarea
                              rows={2}
                              placeholder="Optional remarks for this status change..."
                              value={draft.admin_notes}
                              onChange={(e) =>
                                setDrafts((prev) => ({
                                  ...prev,
                                  [issue.id]: {
                                    ...prev[issue.id],
                                    admin_notes: e.target.value,
                                  },
                                }))
                              }
                            />
                          </div>

                          <div className="flex flex-wrap justify-end gap-2">
                            {(issue.work_status === "work_completed" ||
                              issue.work_status === "awaiting_verification") && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleVerifyFieldWork(issue)}
                                disabled={savingIssueId === issue.id}
                                className="gap-1.5 border-accent text-accent hover:bg-accent/10"
                              >
                                <CheckCircle2 className="h-4 w-4" />
                                Verify Field Work
                              </Button>
                            )}
                            <Button
                              size="sm"
                              onClick={() => handleIssueUpdate(issue)}
                              disabled={savingIssueId === issue.id}
                              className="gap-1.5"
                            >
                              {savingIssueId === issue.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <CheckCircle2 className="h-4 w-4" />
                              )}
                              Save &amp; Log Update
                            </Button>
                          </div>
                        </CardContent>
                      </Card>
                    );
                  })}
                </div>
              )}
            </TabsContent>

            <TabsContent value="verifications" className="space-y-4">
              {(() => {
                const pendingVerifications = issues.filter(
                  (i) =>
                    i.work_status === "work_completed" ||
                    i.work_status === "awaiting_verification"
                );
                if (pendingVerifications.length === 0) {
                  return (
                    <EmptyState
                      title="No resolutions awaiting verification"
                      description="Completed field work submitted for verification will appear here for before-and-after inspection."
                    />
                  );
                }
                return pendingVerifications.map((issue) => {
                  const vDraft = verifyDrafts[issue.id] ?? { notes: "", reassign_to: "keep" };
                  return (
                    <Card key={issue.id} className="shadow-[var(--shadow-card)] border-t-4 border-t-accent">
                      <CardHeader>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-secondary text-secondary-foreground">
                              {issue.complaint_code}
                            </span>
                            <CardTitle className="text-lg">{issue.title}</CardTitle>
                            <WorkStatusBadge status={issue.work_status} />
                          </div>
                          <Button variant="outline" size="sm" asChild>
                            <Link to={`/issues/${issue.id}`}>View Full Timeline</Link>
                          </Button>
                        </div>
                        <CardDescription>
                          {issue.resolution_notes
                            ? `Worker Report: ${issue.resolution_notes}`
                            : "No completion notes provided."}
                        </CardDescription>
                      </CardHeader>
                      <CardContent className="space-y-5">
                        <BeforeAfterCompare
                          beforeImageUrl={issue.before_image_url}
                          afterImageUrl={issue.after_image_url}
                          submittedImageUrl={issue.image_url}
                        />

                        <div className="grid sm:grid-cols-2 gap-4 pt-3 border-t">
                          <div className="space-y-1.5">
                            <Label className="text-xs">
                              Verification Notes / Rejection Reason (Required if rejecting)
                            </Label>
                            <Textarea
                              rows={2}
                              placeholder="Enter verification remarks or reason for rejection..."
                              value={vDraft.notes}
                              onChange={(e) =>
                                setVerifyDrafts((prev) => ({
                                  ...prev,
                                  [issue.id]: { ...vDraft, notes: e.target.value },
                                }))
                              }
                            />
                          </div>
                          <div className="space-y-1.5">
                            <Label className="text-xs">Reassign on Rejection (Optional)</Label>
                            <Select
                              value={vDraft.reassign_to}
                              onValueChange={(val) =>
                                setVerifyDrafts((prev) => ({
                                  ...prev,
                                  [issue.id]: { ...vDraft, reassign_to: val },
                                }))
                              }
                            >
                              <SelectTrigger>
                                <SelectValue placeholder="Keep current worker" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="keep">Return to current worker</SelectItem>
                                {fieldWorkers
                                  .filter((w) => w.id !== issue.assigned_to)
                                  .map((w) => (
                                    <SelectItem key={w.id} value={w.id}>
                                      Reassign: {w.name || w.email}
                                    </SelectItem>
                                  ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </div>

                        <div className="flex flex-wrap justify-end gap-2">
                          <Button
                            size="sm"
                            variant="destructive"
                            disabled={savingIssueId === issue.id}
                            onClick={() => handleRejectFieldWork(issue)}
                          >
                            Reject &amp; Return for Rework
                          </Button>
                          <Button
                            size="sm"
                            disabled={savingIssueId === issue.id}
                            onClick={() => handleVerifyFieldWork(issue)}
                            className="gap-1.5 bg-accent hover:bg-accent/90 text-accent-foreground"
                          >
                            <CheckCircle2 className="h-4 w-4" />
                            Approve &amp; Mark Completed
                          </Button>
                        </div>
                      </CardContent>
                    </Card>
                  );
                });
              })()}
            </TabsContent>

            <TabsContent value="users" className="space-y-6">
              {/* Worker Performance Report */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Users className="h-5 w-5 text-primary" />
                    Field Worker Performance &amp; Workload
                  </CardTitle>
                  <CardDescription>
                    Live workload and completion metrics across all registered field workers.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {fieldWorkers.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No field workers assigned yet. Promote a user below to the Field Worker role.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="border-b text-xs uppercase text-muted-foreground">
                          <tr>
                            <th className="py-2.5 pr-4">Worker</th>
                            <th className="py-2.5 px-3">Department</th>
                            <th className="py-2.5 px-3">Availability</th>
                            <th className="py-2.5 px-3 text-right">Assigned</th>
                            <th className="py-2.5 px-3 text-right">In Progress</th>
                            <th className="py-2.5 px-3 text-right">Completed</th>
                            <th className="py-2.5 px-3 text-right">Overdue</th>
                            <th className="py-2.5 pl-3 text-right">Completion Rate</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {fieldWorkers.map((w) => {
                            const wIssues = issues.filter((i) => i.assigned_to === w.id);
                            const completed = wIssues.filter(
                              (i) =>
                                i.work_status === "work_completed" ||
                                i.work_status === "awaiting_verification" ||
                                i.work_status === "verified" ||
                                i.status === "resolved" ||
                                i.status === "closed"
                            ).length;
                            const inProg = wIssues.filter((i) => i.work_status === "in_progress").length;
                            const overdue = wIssues.filter(
                              (i) =>
                                i.deadline &&
                                new Date(i.deadline).getTime() < Date.now() &&
                                i.status !== "resolved" &&
                                i.status !== "closed"
                            ).length;
                            const rate = wIssues.length > 0 ? Math.round((completed / wIssues.length) * 100) : 0;
                            const deptName =
                              departments.find((d) => d.id === w.department_id)?.name ?? "Unassigned";

                            return (
                              <tr key={w.id}>
                                <td className="py-3 pr-4">
                                  <p className="font-medium text-foreground">{w.name || "Unnamed Worker"}</p>
                                  <p className="text-xs text-muted-foreground">{w.phone || w.email}</p>
                                </td>
                                <td className="py-3 px-3 text-muted-foreground">{deptName}</td>
                                <td className="py-3 px-3 capitalize">{w.availability.replace("_", " ")}</td>
                                <td className="py-3 px-3 text-right font-medium">{wIssues.length}</td>
                                <td className="py-3 px-3 text-right text-amber-700 font-medium">{inProg}</td>
                                <td className="py-3 px-3 text-right text-accent font-semibold">{completed}</td>
                                <td className="py-3 px-3 text-right text-destructive font-semibold">{overdue}</td>
                                <td className="py-3 pl-3 text-right font-semibold">{rate}%</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </CardContent>
              </Card>

              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Shield className="h-5 w-5 text-primary" />
                    Authorized Users &amp; Field Workers
                  </CardTitle>
                  <CardDescription>
                    Assign roles, municipal departments, and worker availability. Enforced immediately by Supabase RLS.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="divide-y">
                    {users.map((u) => (
                      <div
                        key={u.id}
                        className="py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                      >
                        <div>
                          <p className="font-semibold text-foreground">
                            {u.name || "Unnamed User"}
                            {u.id === user?.id && (
                              <span className="ml-2 text-xs font-medium text-primary">(You)</span>
                            )}
                          </p>
                          <p className="text-sm text-muted-foreground">
                            {u.email}
                            {u.phone ? ` · ${u.phone}` : ""}
                          </p>
                        </div>

                        <div className="flex flex-col sm:flex-row gap-3 sm:items-center">
                          <div className="w-full sm:w-40">
                            <Select
                              value={u.role}
                              disabled={savingUserId === u.id}
                              onValueChange={(val: AppRole) => handleRoleChange(u.id, val)}
                            >
                              <SelectTrigger aria-label={`Role for ${u.email || u.id}`}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="citizen">Citizen</SelectItem>
                                <SelectItem value="field_worker">Field Worker</SelectItem>
                                <SelectItem value="admin">Administrator</SelectItem>
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="w-full sm:w-48">
                            <Select
                              value={u.department_id ?? "none"}
                              disabled={savingUserId === u.id}
                              onValueChange={(val) => handleUserDepartmentChange(u.id, val)}
                            >
                              <SelectTrigger aria-label={`Department for ${u.email || u.id}`}>
                                <SelectValue placeholder="No Department" />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="none">No Department</SelectItem>
                                {departments.map((d) => (
                                  <SelectItem key={d.id} value={d.id}>
                                    {d.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>

                          <div className="w-full sm:w-36">
                            <Select
                              value={u.availability}
                              disabled={savingUserId === u.id}
                              onValueChange={(val: WorkerAvailability) =>
                                handleUserAvailabilityChange(u.id, val)
                              }
                            >
                              <SelectTrigger aria-label={`Availability for ${u.email || u.id}`}>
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
                    ))}
                  </div>
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="sla" className="space-y-6">
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Clock className="h-5 w-5 text-primary" />
                    SLA Resolution Targets
                  </CardTitle>
                  <CardDescription>
                    Configure resolution target hours per priority level. New and overridden complaints calculate deadlines from these policies.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    {slaPolicies.map((pol) => (
                      <div key={pol.priority} className="rounded-lg border p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <PriorityBadge priority={pol.priority} />
                          <span className="text-xs text-muted-foreground">
                            Warn at {pol.warning_threshold_pct}%
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Input
                            type="number"
                            min={1}
                            defaultValue={pol.target_hours}
                            aria-label={`${pol.priority} SLA target hours`}
                            onBlur={(e) => {
                              const val = parseInt(e.target.value, 10);
                              if (val && val !== pol.target_hours) {
                                handleSaveSlaTarget(pol.priority, val);
                              }
                            }}
                          />
                          <span className="text-xs text-muted-foreground shrink-0">hours</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </CardContent>
              </Card>

              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <AlertTriangle className="h-5 w-5 text-destructive" />
                    SLA Escalation &amp; Violation History
                  </CardTitle>
                  <CardDescription>
                    Automatically flagged SLA breaches and administrator priority overrides.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {escalations.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      No SLA violations or escalations recorded.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {escalations.map((esc) => (
                        <div key={esc.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-medium text-foreground">{esc.reason}</p>
                            <p className="text-xs text-muted-foreground">
                              Level {esc.escalation_level} · {format(new Date(esc.created_at), "MMM d, yyyy 'at' h:mm a")}
                            </p>
                          </div>
                          <Button variant="outline" size="sm" asChild className="self-start sm:self-auto">
                            <Link to={`/issues/${esc.issue_id}`}>View Complaint</Link>
                          </Button>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            <TabsContent value="duplicates" className="space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-foreground">
                    Duplicate Complaint Detection &amp; Merge Queue
                  </h2>
                  <p className="text-xs text-muted-foreground">
                    Administrator confirmation is required before merging. Original complaint IDs and histories are preserved.
                  </p>
                </div>
                <Button variant="outline" size="sm" onClick={handleScanDuplicates} className="gap-1.5 self-start sm:self-auto">
                  <Search className="h-4 w-4" />
                  Scan Open Complaints
                </Button>
              </div>

              {(() => {
                const pendingDups = duplicateCandidates.filter((d) => d.status === "pending");
                const issueMap = new Map(issues.map((i) => [i.id, i]));

                if (pendingDups.length === 0) {
                  return (
                    <EmptyState
                      title="No pending duplicate suggestions"
                      description="Run a scan or wait for new reports that match existing open complaints."
                    />
                  );
                }

                return (
                  <div className="space-y-4">
                    {pendingDups.map((cand) => {
                      const primary = issueMap.get(cand.primary_issue_id);
                      const dup = issueMap.get(cand.duplicate_issue_id);
                      if (!primary || !dup) return null;

                      return (
                        <Card key={cand.id} className="shadow-[var(--shadow-card)] border-t-4 border-t-amber-500">
                          <CardHeader className="pb-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-amber-100 text-amber-900">
                                  {cand.similarity_score}% Match
                                </span>
                                {cand.distance_meters !== null && (
                                  <span className="text-xs text-muted-foreground">
                                    {cand.distance_meters}m apart
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {Array.isArray(cand.match_reasons) &&
                                  cand.match_reasons.map((r, idx) => (
                                    <span
                                      key={idx}
                                      className="text-[11px] px-2 py-0.5 rounded bg-muted text-muted-foreground"
                                    >
                                      {String(r)}
                                    </span>
                                  ))}
                              </div>
                            </div>
                          </CardHeader>
                          <CardContent className="space-y-4">
                            <div className="grid md:grid-cols-2 gap-4">
                              <div className="rounded-lg border p-3.5 bg-muted/20 space-y-1.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-primary">
                                  Primary Complaint
                                </p>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground">
                                    {primary.complaint_code}
                                  </span>
                                  <Link to={`/issues/${primary.id}`} className="font-semibold text-sm hover:underline">
                                    {primary.title}
                                  </Link>
                                </div>
                                <p className="text-xs text-muted-foreground line-clamp-2">
                                  {primary.description}
                                </p>
                              </div>

                              <div className="rounded-lg border p-3.5 bg-amber-50/40 space-y-1.5">
                                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-800">
                                  Suspected Duplicate
                                </p>
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-secondary text-secondary-foreground">
                                    {dup.complaint_code}
                                  </span>
                                  <Link to={`/issues/${dup.id}`} className="font-semibold text-sm hover:underline">
                                    {dup.title}
                                  </Link>
                                </div>
                                <p className="text-xs text-muted-foreground line-clamp-2">
                                  {dup.description}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap justify-end gap-2">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => handleRejectDuplicate(cand.id)}
                                disabled={savingIssueId === dup.id}
                              >
                                Reject Suggestion
                              </Button>
                              <Button
                                size="sm"
                                onClick={() => handleMergeDuplicate(dup.id, primary.id)}
                                disabled={savingIssueId === dup.id}
                                className="gap-1.5"
                              >
                                <GitMerge className="h-4 w-4" />
                                Confirm &amp; Merge into {primary.complaint_code}
                              </Button>
                            </div>
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                );
              })()}

              {/* Merged Duplicate Groups */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-lg">
                    <GitMerge className="h-5 w-5 text-primary" />
                    Duplicate Complaint Groups
                  </CardTitle>
                  <CardDescription>
                    Primary complaints with confirmed linked duplicate reports.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {(() => {
                    const groups = issues.filter(
                      (i) => !i.is_duplicate && (i.duplicate_count > 0 || issues.some((c) => c.duplicate_of === i.id))
                    );
                    if (groups.length === 0) {
                      return (
                        <p className="text-sm text-muted-foreground">
                          No merged duplicate groups yet.
                        </p>
                      );
                    }
                    return (
                      <div className="divide-y">
                        {groups.map((primary) => {
                          const children = issues.filter((c) => c.duplicate_of === primary.id);
                          return (
                            <div key={primary.id} className="py-3 space-y-1.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded bg-secondary text-secondary-foreground">
                                    {primary.complaint_code}
                                  </span>
                                  <Link to={`/issues/${primary.id}`} className="font-semibold text-sm hover:underline">
                                    {primary.title}
                                  </Link>
                                </div>
                                <span className="text-xs font-semibold text-primary">
                                  {Math.max(primary.duplicate_count, children.length)} linked duplicate(s)
                                </span>
                              </div>
                              {children.length > 0 && (
                                <div className="flex flex-wrap gap-2 pl-2">
                                  {children.map((c) => (
                                    <Link
                                      key={c.id}
                                      to={`/issues/${c.id}`}
                                      className="text-xs font-mono px-2 py-0.5 rounded border bg-muted hover:bg-muted/80"
                                    >
                                      {c.complaint_code}
                                    </Link>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default AdminDashboard;
