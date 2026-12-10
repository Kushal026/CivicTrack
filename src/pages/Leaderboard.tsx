import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import IssueCard from "@/components/IssueCard";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { useToast } from "@/hooks/use-toast";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

const Leaderboard = () => {
  const [user, setUser] = useState<User | null>(null);
  const [issues, setIssues] = useState<IssueRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [userVotes, setUserVotes] = useState<Set<string>>(new Set());
  const navigate = useNavigate();
  const { toast } = useToast();

  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      setUser(session?.user ?? null);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      setUser(session?.user ?? null);
    });

    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    fetchIssues();
    fetchUserVotes();
  }, [user]);

  const fetchIssues = async () => {
    setLoading(true);
    setError(null);

    const { data, error: fetchError } = await supabase
      .from("issues")
      .select("*")
      .order("upvotes", { ascending: false });

    if (fetchError) {
      setError(fetchError.message);
    } else if (data) {
      setIssues(data);
    }
    setLoading(false);
  };

  const fetchUserVotes = async () => {
    const actorId = user?.id ?? "00000000-0000-0000-0000-000000000001";

    const { data } = await supabase
      .from("votes")
      .select("issue_id")
      .eq("user_id", actorId);

    if (data) {
      setUserVotes(new Set(data.map((v) => v.issue_id)));
    }
  };

  const handleUpvote = async (issueId: string) => {
    const actorId = user?.id ?? "00000000-0000-0000-0000-000000000001";

    if (userVotes.has(issueId)) return;

    const { error: voteError } = await supabase
      .from("votes")
      .insert({ user_id: actorId, issue_id: issueId });

    if (voteError) {
      toast({
        title: "Could not record vote",
        description: voteError.message,
        variant: "destructive",
      });
      return;
    }

    setUserVotes((prev) => new Set([...prev, issueId]));
    fetchIssues();
    toast({
      title: "Upvote recorded",
      description: "Thank you for helping prioritize community issues.",
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10">
        <div className="mb-8">
          <h1 className="text-3xl md:text-4xl font-bold text-foreground mb-2">
            Community Leaderboard
          </h1>
          <p className="text-muted-foreground">
            Public issues ranked by community upvotes
          </p>
        </div>

        {loading ? (
          <LoadingState message="Loading leaderboard..." />
        ) : error ? (
          <ErrorState description={error} onRetry={fetchIssues} />
        ) : issues.length === 0 ? (
          <EmptyState
            title="No issues reported yet"
            description="Be the first to report a civic issue in your area."
            actionLabel="Report an Issue"
            onAction={() => navigate("/report")}
          />
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
            {issues.map((issue) => (
              <IssueCard
                key={issue.id}
                issue={issue}
                onUpvote={handleUpvote}
                hasUpvoted={userVotes.has(issue.id)}
              />
            ))}
          </div>
        )}
      </main>

      <Footer />
    </div>
  );
};

export default Leaderboard;
