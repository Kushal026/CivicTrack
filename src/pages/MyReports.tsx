import { useEffect, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import IssueCard from "@/components/IssueCard";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import { validateFeedbackInput } from "@/lib/validation";
import { Trash2, Star, MessageSquare, Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type FeedbackRow = Database["public"]["Tables"]["issue_feedback"]["Row"];

const PUBLIC_REPORTER_ID = "00000000-0000-0000-0000-000000000001";

const MyReports = () => {
  const { user } = useAuth();
  const actorId = user?.id ?? PUBLIC_REPORTER_ID;
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [feedbackMap, setFeedbackMap] = useState<Record<string, FeedbackRow>>({});
  const [feedbackDrafts, setFeedbackDrafts] = useState<
    Record<string, { rating: number; comment: string }>
  >({});
  const [submittingFeedbackId, setSubmittingFeedbackId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();
  const { toast } = useToast();

  const fetchMyIssues = useCallback(async () => {
    setLoading(true);
    setError(null);

    const [issuesRes, feedbackRes] = await Promise.all([
      supabase
        .from("issues")
        .select("*")
        .eq("created_by", actorId)
        .order("created_at", { ascending: false }),
      supabase
        .from("issue_feedback")
        .select("*")
        .eq("citizen_id", actorId),
    ]);

    if (issuesRes.error) {
      setError(issuesRes.error.message);
      setLoading(false);
      return;
    }

    setIssues(issuesRes.data ?? []);

    const nextFeedbackMap: Record<string, FeedbackRow> = {};
    (feedbackRes.data ?? []).forEach((fb) => {
      nextFeedbackMap[fb.issue_id] = fb;
    });
    setFeedbackMap(nextFeedbackMap);
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchMyIssues();
  }, [fetchMyIssues]);

  const handleDelete = async (issueId: string) => {
    const { error: deleteError } = await supabase
      .from("issues")
      .delete()
      .eq("id", issueId);

    if (!deleteError) {
      toast({
        title: "Issue deleted",
        description: "Your report has been removed.",
      });
      fetchMyIssues();
    } else {
      toast({
        title: "Delete failed",
        description: deleteError.message || "Only unverified reports can be deleted.",
        variant: "destructive",
      });
    }
  };

  const handleSubmitFeedback = async (issueId: string) => {
    const draft = feedbackDrafts[issueId] ?? { rating: 5, comment: "" };

    const validationError = validateFeedbackInput(draft);
    if (validationError) {
      toast({
        title: "Validation error",
        description: validationError,
        variant: "destructive",
      });
      return;
    }

    setSubmittingFeedbackId(issueId);

    const { error: fbError } = await supabase.from("issue_feedback").insert({
      issue_id: issueId,
      citizen_id: actorId,
      rating: draft.rating,
      comment: draft.comment.trim() || null,
    });

    setSubmittingFeedbackId(null);

    if (fbError) {
      toast({
        title: "Feedback error",
        description: fbError.message,
        variant: "destructive",
      });
      return;
    }

    toast({
      title: "Feedback submitted",
      description: "Thank you for rating the resolution of your complaint.",
    });
    fetchMyIssues();
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">My Reports</h1>
            <p className="text-muted-foreground">
              Track progress on your submitted civic issues and provide post-resolution feedback
            </p>
          </div>
          <Button onClick={() => navigate("/report")} className="self-start sm:self-auto">
            Report New Issue
          </Button>
        </div>

        {loading ? (
          <LoadingState message="Loading your reports..." />
        ) : error ? (
          <ErrorState description={error} onRetry={fetchMyIssues} />
        ) : issues.length === 0 ? (
          <EmptyState
            title="No reports submitted yet"
            description="You haven't reported any civic issues yet. Submit your first report to help improve your neighborhood."
            actionLabel="Report Your First Issue"
            onAction={() => navigate("/report")}
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {issues.map((issue) => {
              const existingFeedback = feedbackMap[issue.id];
              const draft = feedbackDrafts[issue.id] ?? { rating: 5, comment: "" };

              return (
                <div key={issue.id} className="relative flex flex-col gap-3">
                  <div className="relative">
                    <IssueCard issue={issue} showUpvote={false} />
                    {issue.status === "submitted" && (
                      <div className="absolute top-3 right-3">
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="destructive"
                              size="icon"
                              className="shadow-md"
                              aria-label={`Delete ${issue.title}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Delete Issue?</AlertDialogTitle>
                              <AlertDialogDescription>
                                This action cannot be undone. This will permanently delete your
                                reported issue.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction onClick={() => handleDelete(issue.id)}>
                                Delete
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </div>
                    )}
                  </div>

                  {issue.resolution_notes && (
                    <div className="rounded-lg border bg-card p-3.5 text-sm space-y-2 shadow-sm">
                      <p className="font-semibold text-foreground text-xs uppercase tracking-wider">
                        Resolution Notes
                      </p>
                      <p className="text-muted-foreground">{issue.resolution_notes}</p>
                      {(issue.before_image_url || issue.after_image_url) && (
                        <div className="grid grid-cols-2 gap-2 pt-1">
                          {issue.before_image_url && (
                            <a href={issue.before_image_url} target="_blank" rel="noopener noreferrer">
                              <img
                                src={issue.before_image_url}
                                alt="Before repair"
                                className="h-20 w-full object-cover rounded border"
                              />
                            </a>
                          )}
                          {issue.after_image_url && (
                            <a href={issue.after_image_url} target="_blank" rel="noopener noreferrer">
                              <img
                                src={issue.after_image_url}
                                alt="After repair"
                                className="h-20 w-full object-cover rounded border"
                              />
                            </a>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {issue.status === "resolved" && (
                    <div className="rounded-lg border bg-card p-4 space-y-3 shadow-sm">
                      {existingFeedback ? (
                        <div className="space-y-1">
                          <div className="flex items-center gap-1.5 text-sm font-semibold text-accent">
                            <MessageSquare className="h-4 w-4" />
                            Feedback Submitted ({existingFeedback.rating}/5)
                          </div>
                          {existingFeedback.comment && (
                            <p className="text-xs text-muted-foreground">{existingFeedback.comment}</p>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="space-y-1.5">
                            <Label className="text-xs font-semibold">Rate Resolution</Label>
                            <div className="flex items-center gap-1">
                              {[1, 2, 3, 4, 5].map((star) => (
                                <button
                                  key={star}
                                  type="button"
                                  aria-label={`Rate ${star} stars`}
                                  onClick={() =>
                                    setFeedbackDrafts((prev) => ({
                                      ...prev,
                                      [issue.id]: { ...draft, rating: star },
                                    }))
                                  }
                                  className="p-1 rounded hover:bg-muted"
                                >
                                  <Star
                                    className={`h-4 w-4 ${
                                      star <= draft.rating
                                        ? "fill-amber-400 text-amber-500"
                                        : "text-muted-foreground"
                                    }`}
                                  />
                                </button>
                              ))}
                            </div>
                          </div>
                          <Textarea
                            rows={2}
                            placeholder="Optional feedback on the resolution..."
                            value={draft.comment}
                            onChange={(e) =>
                              setFeedbackDrafts((prev) => ({
                                ...prev,
                                [issue.id]: { ...draft, comment: e.target.value },
                              }))
                            }
                          />
                          <Button
                            size="sm"
                            className="w-full"
                            disabled={submittingFeedbackId === issue.id}
                            onClick={() => handleSubmitFeedback(issue.id)}
                          >
                            {submittingFeedbackId === issue.id ? (
                              <Loader2 className="h-4 w-4 animate-spin mr-2" />
                            ) : null}
                            Submit Feedback
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default MyReports;
