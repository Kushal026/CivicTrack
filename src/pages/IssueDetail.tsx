import { useEffect, useState, useCallback } from "react";
import { useParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import { getIssueCategoryLabel } from "@/data/issueTypes";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import BeforeAfterCompare from "@/components/BeforeAfterCompare";
import { StatusBadge, PriorityBadge } from "@/components/StatusBadge";
import { LoadingState, ErrorState } from "@/components/StateFeedback";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { validateFeedbackInput } from "@/lib/validation";
import { getSlaStatus } from "@/lib/prioritization";
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  Loader2,
  MapPin,
  MessageSquare,
  RotateCcw,
  Star,
  Tag,
  ThumbsUp,
} from "lucide-react";
import { format } from "date-fns";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type IssueUpdateRow = Database["public"]["Tables"]["issue_updates"]["Row"];
type FeedbackRow = Database["public"]["Tables"]["issue_feedback"]["Row"];
type SlaEscalationRow = Database["public"]["Tables"]["sla_escalations"]["Row"];

const roleDisplayMap: Record<string, string> = {
  citizen: "Citizen",
  admin: "Administrator",
  field_worker: "Field Worker",
};

const PUBLIC_REPORTER_ID = "00000000-0000-0000-0000-000000000001";

const IssueDetail = () => {
  const { id } = useParams<{ id: string }>();
  const { user } = useAuth();
  const actorId = user?.id ?? PUBLIC_REPORTER_ID;
  const { toast } = useToast();

  const [issue, setIssue] = useState<IssueRow | null>(null);
  const [departmentName, setDepartmentName] = useState<string | null>(null);
  const [updates, setUpdates] = useState<IssueUpdateRow[]>([]);
  const [escalations, setEscalations] = useState<SlaEscalationRow[]>([]);
  const [feedback, setFeedback] = useState<FeedbackRow | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Reopen & Confirm state
  const [reopenReason, setReopenReason] = useState("");
  const [reopening, setReopening] = useState(false);
  const [confirmingFixed, setConfirmingFixed] = useState(false);

  // Feedback state
  const [rating, setRating] = useState(5);
  const [feedbackComment, setFeedbackComment] = useState("");
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const fetchDetails = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    setError(null);

    const [issueRes, updatesRes, feedbackRes, escRes] = await Promise.all([
      supabase.from("issues").select("*").eq("id", id).maybeSingle(),
      supabase
        .from("issue_updates")
        .select("*")
        .eq("issue_id", id)
        .order("created_at", { ascending: true }),
      supabase.from("issue_feedback").select("*").eq("issue_id", id).maybeSingle(),
      supabase
        .from("sla_escalations")
        .select("*")
        .eq("issue_id", id)
        .order("created_at", { ascending: false }),
    ]);

    if (issueRes.error) {
      setError(issueRes.error.message);
      setLoading(false);
      return;
    }

    if (!issueRes.data) {
      setError("Complaint not found.");
      setLoading(false);
      return;
    }

    setIssue(issueRes.data);
    setUpdates(updatesRes.data ?? []);
    setFeedback(feedbackRes.data ?? null);
    setEscalations(escRes.data ?? []);

    if (issueRes.data.department_id) {
      const { data: deptData } = await supabase
        .from("departments")
        .select("name")
        .eq("id", issueRes.data.department_id)
        .maybeSingle();
      setDepartmentName(deptData?.name ?? null);
    } else {
      setDepartmentName(null);
    }

    setLoading(false);
  }, [id]);

  useEffect(() => {
    fetchDetails();
  }, [fetchDetails]);

  const handleReopen = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issue) return;

    if (reopenReason.trim().length < 5) {
      toast({
        title: "Reason required",
        description: "Please explain why the issue needs to be reopened (at least 5 characters).",
        variant: "destructive",
      });
      return;
    }

    setReopening(true);

    const { error: updateErr } = await supabase
      .from("issues")
      .update({ status: "reopened" })
      .eq("id", issue.id);

    if (updateErr) {
      setReopening(false);
      toast({
        title: "Could not reopen",
        description: updateErr.message,
        variant: "destructive",
      });
      return;
    }

    await supabase.from("issue_updates").insert({
      issue_id: issue.id,
      author_id: actorId,
      author_role: "citizen",
      status_from: issue.status,
      status_to: "reopened",
      comment: `Reopened by citizen: ${reopenReason.trim()}`,
    });

    setReopening(false);
    setReopenReason("");
    toast({
      title: "Complaint reopened",
      description: "Your complaint has been reopened for municipal review.",
    });
    fetchDetails();
  };

  const handleConfirmFixed = async () => {
    if (!issue) return;
    setConfirmingFixed(true);

    const { error: closeErr } = await supabase
      .from("issues")
      .update({ status: "closed" })
      .eq("id", issue.id);

    if (closeErr) {
      setConfirmingFixed(false);
      toast({
        title: "Could not confirm resolution",
        description: closeErr.message,
        variant: "destructive",
      });
      return;
    }

    await supabase.from("issue_updates").insert({
      issue_id: issue.id,
      author_id: actorId,
      author_role: "citizen",
      status_from: issue.status,
      status_to: "closed",
      comment: "Citizen confirmed the issue has been resolved and closed the complaint.",
    });

    setConfirmingFixed(false);
    toast({
      title: "Complaint closed",
      description: "Thank you for confirming that the issue has been fixed.",
    });
    fetchDetails();
  };

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issue) return;

    const validationErr = validateFeedbackInput({ rating, comment: feedbackComment });
    if (validationErr) {
      toast({
        title: "Validation error",
        description: validationErr,
        variant: "destructive",
      });
      return;
    }

    setSubmittingFeedback(true);

    const { error: fbErr } = await supabase.from("issue_feedback").insert({
      issue_id: issue.id,
      citizen_id: actorId,
      rating,
      comment: feedbackComment.trim() || null,
    });

    setSubmittingFeedback(false);

    if (fbErr) {
      toast({
        title: "Feedback error",
        description: fbErr.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Feedback recorded",
      description: "Thank you for rating the resolution.",
    });
    fetchDetails();
  };

  const isOwner = Boolean(
    issue && (user ? user.id === issue.created_by : issue.created_by === PUBLIC_REPORTER_ID)
  );
  const canReopenOrRate = Boolean(
    isOwner && issue && (issue.status === "resolved" || issue.status === "closed")
  );

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10">
        <div className="max-w-4xl mx-auto space-y-6">
          <div>
            <Button variant="ghost" size="sm" asChild className="-ml-2">
              <Link to="/leaderboard">
                <ArrowLeft className="h-4 w-4 mr-1.5" />
                Back to Issues
              </Link>
            </Button>
          </div>

          {loading ? (
            <LoadingState message="Loading complaint details and timeline..." />
          ) : error || !issue ? (
            <ErrorState description={error ?? "Complaint not found."} onRetry={fetchDetails} />
          ) : (
            <>
              {/* Main Complaint Summary */}
              <Card className="shadow-[var(--shadow-card)] border-t-4 border-t-primary">
                <CardHeader className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-secondary text-secondary-foreground text-xs font-mono font-semibold">
                      {issue.complaint_code}
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={issue.status} />
                      <PriorityBadge priority={issue.priority} />
                    </div>
                  </div>
                  <CardTitle className="text-2xl sm:text-3xl">{issue.title}</CardTitle>
                  <CardDescription className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs sm:text-sm">
                    <span className="inline-flex items-center gap-1.5">
                      <Tag className="h-4 w-4 text-primary" />
                      {getIssueCategoryLabel(issue.issue_type)}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Calendar className="h-4 w-4 text-primary" />
                      Submitted {format(new Date(issue.created_at), "MMM d, yyyy 'at' h:mm a")}
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <ThumbsUp className="h-4 w-4 text-accent" />
                      {issue.upvotes} upvotes
                    </span>
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-6">
                  {issue.is_duplicate && issue.duplicate_of && (
                    <div className="rounded-lg border border-amber-300 bg-amber-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-amber-900">
                          Merged Duplicate Complaint
                        </p>
                        <p className="text-sm text-amber-950">
                          This complaint was confirmed as a duplicate and linked to a primary complaint.
                        </p>
                      </div>
                      <Button size="sm" variant="outline" asChild className="shrink-0">
                        <Link to={`/issues/${issue.duplicate_of}`}>View Primary Complaint</Link>
                      </Button>
                    </div>
                  )}

                  {issue.duplicate_count > 0 && (
                    <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md bg-primary/10 text-primary text-xs font-semibold">
                      {issue.duplicate_count} additional duplicate report(s) linked to this primary issue
                    </div>
                  )}

                  <p className="text-foreground/90 leading-relaxed whitespace-pre-line">
                    {issue.description}
                  </p>

                  <div className="grid sm:grid-cols-2 gap-4 rounded-lg bg-muted/40 border p-4 text-sm">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Location
                      </p>
                      {issue.location_address && (
                        <p className="font-medium text-foreground">{issue.location_address}</p>
                      )}
                      <a
                        href={`https://www.openstreetmap.org/?mlat=${issue.latitude}&mlon=${issue.longitude}#map=17/${issue.latitude}/${issue.longitude}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-primary hover:underline text-xs font-medium"
                      >
                        <MapPin className="h-3.5 w-3.5 text-accent" />
                        {issue.latitude.toFixed(5)}, {issue.longitude.toFixed(5)}
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>

                    <div className="space-y-1">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Department &amp; Schedule
                      </p>
                      <p className="font-medium text-foreground">
                        {departmentName ?? "Pending department assignment"}
                      </p>
                      {(() => {
                        const sla = getSlaStatus(issue);
                        const colorCls =
                          sla.state === "overdue" || sla.state === "breached"
                            ? "text-destructive"
                            : sla.state === "approaching"
                            ? "text-amber-700"
                            : sla.state === "met"
                            ? "text-accent"
                            : "text-primary";
                        return (
                          <p className={`text-xs inline-flex items-center gap-1 font-semibold ${colorCls}`}>
                            <Clock className="h-3.5 w-3.5" />
                            SLA ({issue.sla_target_hours}h): {sla.label}
                          </p>
                        );
                      })()}
                    </div>
                  </div>

                  {/* Priority Score & Breakdown */}
                  <div className="rounded-lg border bg-card p-4 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                        Rule-Based Priority Score
                      </p>
                      <span className="text-sm font-mono font-bold text-primary">
                        {issue.priority_score}/100
                      </span>
                    </div>
                    {issue.priority_breakdown &&
                      typeof issue.priority_breakdown === "object" &&
                      !Array.isArray(issue.priority_breakdown) && (
                        <div className="flex flex-wrap gap-2 text-xs">
                          {Object.entries(issue.priority_breakdown).map(([key, val]) => (
                            <span
                              key={key}
                              className="px-2 py-0.5 rounded bg-muted text-muted-foreground"
                            >
                              {key.replace(/_/g, " ")}: <strong className="text-foreground">{String(val)}</strong>
                            </span>
                          ))}
                        </div>
                      )}
                    {issue.priority_overridden && issue.priority_override_reason && (
                      <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2.5 py-1.5">
                        <strong>Admin Priority Override:</strong> {issue.priority_override_reason}
                      </p>
                    )}
                  </div>

                  {issue.rejection_reason && (
                    <div className="rounded-lg border border-destructive/30 bg-destructive/5 p-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-destructive mb-1">
                        Rejection Reason
                      </p>
                      <p className="text-sm text-foreground">{issue.rejection_reason}</p>
                    </div>
                  )}

                  {issue.resolution_notes && (
                    <div className="rounded-lg border border-accent/30 bg-accent/5 p-4">
                      <p className="text-xs font-semibold uppercase tracking-wider text-accent mb-1">
                        Resolution Report
                      </p>
                      <p className="text-sm text-foreground">{issue.resolution_notes}</p>
                    </div>
                  )}

                  {(issue.before_image_url || issue.after_image_url) ? (
                    <BeforeAfterCompare
                      beforeImageUrl={issue.before_image_url}
                      afterImageUrl={issue.after_image_url}
                      submittedImageUrl={issue.image_url}
                    />
                  ) : (
                    issue.image_url && (
                      <div className="space-y-2">
                        <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                          Submitted Photograph
                        </p>
                        <a href={issue.image_url} target="_blank" rel="noopener noreferrer" className="block max-w-sm">
                          <img
                            src={issue.image_url}
                            alt="Citizen submitted issue"
                            className="h-48 w-full object-cover rounded-lg border"
                          />
                        </a>
                      </div>
                    )
                  )}
                </CardContent>
              </Card>

              {/* SLA Escalations if any */}
              {escalations.length > 0 && (
                <Card className="shadow-[var(--shadow-card)] border-destructive/30">
                  <CardHeader className="pb-3">
                    <CardTitle className="text-lg text-destructive">SLA Escalation History</CardTitle>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    {escalations.map((esc) => (
                      <div key={esc.id} className="text-sm border-b last:border-b-0 pb-2 last:pb-0">
                        <p className="font-medium text-foreground">{esc.reason}</p>
                        <p className="text-xs text-muted-foreground">
                          Level {esc.escalation_level} · {format(new Date(esc.created_at), "MMM d, yyyy 'at' h:mm a")}
                        </p>
                      </div>
                    ))}
                  </CardContent>
                </Card>
              )}

              {/* Complaint History Timeline */}
              <Card className="shadow-[var(--shadow-card)]">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-xl">
                    <History className="h-5 w-5 text-primary" />
                    Complaint History Timeline
                  </CardTitle>
                  <CardDescription>
                    Complete audit trail of status transitions and remarks recorded in the database.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  {updates.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No status updates recorded yet.</p>
                  ) : (
                    <ol className="relative border-l border-border ml-3 space-y-6">
                      {updates.map((upd) => (
                        <li key={upd.id} className="ml-6">
                          <span className="absolute -left-2.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground ring-4 ring-background">
                            <span className="h-2 w-2 rounded-full bg-white" />
                          </span>
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            {upd.status_from && (
                              <>
                                <StatusBadge status={upd.status_from} />
                                <span className="text-xs text-muted-foreground">→</span>
                              </>
                            )}
                            {upd.status_to && <StatusBadge status={upd.status_to} />}
                            <span className="text-xs font-medium px-2 py-0.5 rounded bg-muted text-muted-foreground">
                              {roleDisplayMap[upd.author_role] ?? upd.author_role}
                            </span>
                            <time className="text-xs text-muted-foreground ml-auto">
                              {format(new Date(upd.created_at), "MMM d, yyyy 'at' h:mm a")}
                            </time>
                          </div>
                          <p className="text-sm text-foreground/90 mt-1">{upd.comment}</p>
                        </li>
                      ))}
                    </ol>
                  )}
                </CardContent>
              </Card>

              {/* Citizen Actions: Confirm Fixed, Reopen & Feedback */}
              {canReopenOrRate && (
                <div className="space-y-6">
                  {issue.status === "resolved" && (
                    <Card className="shadow-[var(--shadow-card)] border-accent/40 bg-accent/5">
                      <CardContent className="pt-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <h3 className="font-semibold text-foreground">
                            Confirm Resolution
                          </h3>
                          <p className="text-sm text-muted-foreground">
                            Has this issue been fixed to your satisfaction? Confirm to officially close the complaint.
                          </p>
                        </div>
                        <Button
                          onClick={handleConfirmFixed}
                          disabled={confirmingFixed}
                          className="gap-2 bg-accent hover:bg-accent/90 text-accent-foreground shrink-0"
                        >
                          {confirmingFixed ? (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          ) : (
                            <CheckCircle2 className="h-4 w-4" />
                          )}
                          Confirm Issue is Fixed
                        </Button>
                      </CardContent>
                    </Card>
                  )}

                  <div className="grid md:grid-cols-2 gap-6">
                  <Card className="shadow-[var(--shadow-card)]">
                    <CardHeader>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <RotateCcw className="h-4 w-4 text-purple-600" />
                        Not Properly Resolved?
                      </CardTitle>
                      <CardDescription>
                        Reopen this complaint if the issue persists or requires additional work.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <form onSubmit={handleReopen} className="space-y-3">
                        <Label htmlFor="reopen-reason">Reason for Reopening</Label>
                        <Textarea
                          id="reopen-reason"
                          rows={3}
                          placeholder="Describe what remains unresolved..."
                          value={reopenReason}
                          onChange={(e) => setReopenReason(e.target.value)}
                          required
                        />
                        <Button type="submit" variant="outline" disabled={reopening} className="w-full">
                          {reopening && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                          Reopen Complaint
                        </Button>
                      </form>
                    </CardContent>
                  </Card>

                  <Card className="shadow-[var(--shadow-card)]">
                    <CardHeader>
                      <CardTitle className="text-lg flex items-center gap-2">
                        <MessageSquare className="h-4 w-4 text-accent" />
                        Resolution Feedback
                      </CardTitle>
                      <CardDescription>
                        Rate the quality and timeliness of the municipal resolution.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      {feedback ? (
                        <div className="space-y-2">
                          <p className="text-sm font-semibold text-accent">
                            Submitted Rating: {feedback.rating} / 5
                          </p>
                          {feedback.comment && (
                            <p className="text-sm text-muted-foreground">{feedback.comment}</p>
                          )}
                        </div>
                      ) : (
                        <form onSubmit={handleFeedbackSubmit} className="space-y-3">
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                aria-label={`Rate ${star} stars`}
                                onClick={() => setRating(star)}
                                className="p-1 rounded hover:bg-muted"
                              >
                                <Star
                                  className={`h-5 w-5 ${
                                    star <= rating
                                      ? "fill-amber-400 text-amber-500"
                                      : "text-muted-foreground"
                                  }`}
                                />
                              </button>
                            ))}
                          </div>
                          <Textarea
                            rows={2}
                            placeholder="Optional comments..."
                            value={feedbackComment}
                            onChange={(e) => setFeedbackComment(e.target.value)}
                          />
                          <Button type="submit" disabled={submittingFeedback} className="w-full">
                            {submittingFeedback && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                            Submit Feedback
                          </Button>
                        </form>
                      )}
                    </CardContent>
                  </Card>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default IssueDetail;
