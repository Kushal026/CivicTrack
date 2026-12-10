import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { User } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import { supabase } from "@/integrations/supabase/client";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import IssueCard from "@/components/IssueCard";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { Button } from "@/components/ui/button";
import { ArrowRight, MapPin, Users, TrendingUp, ShieldCheck } from "lucide-react";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

const Home = () => {
  const [user, setUser] = useState<User | null>(null);
  const [topIssues, setTopIssues] = useState<IssueRow[]>([]);
  const [loadingIssues, setLoadingIssues] = useState(true);
  const [issuesError, setIssuesError] = useState<string | null>(null);
  const [userVotes, setUserVotes] = useState<Set<string>>(new Set());
  const navigate = useNavigate();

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
    fetchTopIssues();
    fetchUserVotes();
  }, [user]);

  const fetchTopIssues = async () => {
    setLoadingIssues(true);
    setIssuesError(null);

    const { data, error } = await supabase
      .from("issues")
      .select("*")
      .order("upvotes", { ascending: false })
      .limit(3);

    if (error) {
      setIssuesError(error.message);
    } else if (data) {
      setTopIssues(data);
    }
    setLoadingIssues(false);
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

    const { error } = await supabase
      .from("votes")
      .insert({ user_id: actorId, issue_id: issueId });

    if (!error) {
      setUserVotes((prev) => new Set([...prev, issueId]));
      fetchTopIssues();
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1">
        {/* Hero Section */}
        <section className="relative overflow-hidden bg-secondary text-secondary-foreground">
          <div
            className="absolute inset-0 opacity-90"
            style={{ background: "var(--gradient-hero)" }}
            aria-hidden="true"
          />
          <div className="container mx-auto px-4 sm:px-6 py-16 md:py-24 lg:py-28 relative">
            <div className="max-w-3xl mx-auto text-center">
              <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/10 border border-white/20 text-xs sm:text-sm font-medium text-white/95 mb-6">
                <ShieldCheck className="h-4 w-4 text-accent" aria-hidden="true" />
                <span>Public Issue Reporting &amp; Resolution Platform</span>
              </div>
              <h1 className="text-3xl sm:text-5xl lg:text-6xl font-bold mb-6 text-white leading-tight">
                Report Civic Problems, Build a Better City
              </h1>
              <p className="text-base sm:text-lg md:text-xl text-white/85 mb-8 max-w-2xl mx-auto">
                CivicTrack empowers citizens to report and track civic issues like potholes,
                waste management, and broken streetlights with transparent community prioritization.
              </p>
              <div className="flex flex-col sm:flex-row gap-3 sm:gap-4 justify-center">
                <Button
                  size="lg"
                  onClick={() => navigate("/report")}
                  className="text-base bg-accent hover:bg-accent/90 text-accent-foreground shadow-md"
                >
                  Report an Issue
                  <ArrowRight className="ml-2 h-5 w-5" />
                </Button>
                <Button
                  size="lg"
                  variant="outline"
                  onClick={() => navigate("/map")}
                  className="text-base bg-white/10 border-white/30 text-white hover:bg-white/20 hover:text-white"
                >
                  Explore Issue Map
                </Button>
              </div>
            </div>
          </div>
        </section>

        {/* Features */}
        <section className="py-14 md:py-16 bg-muted/60 border-b">
          <div className="container mx-auto px-4 sm:px-6">
            <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-6 md:gap-8">
              <div className="bg-card rounded-xl p-6 border shadow-[var(--shadow-card)] text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-lg bg-primary/10 text-primary mb-4">
                  <MapPin className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-semibold mb-2 text-foreground">Location-Based</h2>
                <p className="text-sm text-muted-foreground">
                  Pin issues on the map with exact coordinates for fast municipal identification
                </p>
              </div>
              <div className="bg-card rounded-xl p-6 border shadow-[var(--shadow-card)] text-center">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-lg bg-secondary/10 text-secondary dark:text-primary mb-4">
                  <Users className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-semibold mb-2 text-foreground">Community Driven</h2>
                <p className="text-sm text-muted-foreground">
                  Upvote issues that matter to your neighborhood to surface urgent priorities
                </p>
              </div>
              <div className="bg-card rounded-xl p-6 border shadow-[var(--shadow-card)] text-center sm:col-span-2 md:col-span-1">
                <div className="inline-flex items-center justify-center w-12 h-12 rounded-lg bg-accent/15 text-accent mb-4">
                  <TrendingUp className="h-6 w-6" aria-hidden="true" />
                </div>
                <h2 className="text-lg font-semibold mb-2 text-foreground">Track Progress</h2>
                <p className="text-sm text-muted-foreground">
                  Monitor your submitted reports and view the highest-priority issues citywide
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Top Issues */}
        <section className="py-14 md:py-16">
          <div className="container mx-auto px-4 sm:px-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-8">
              <div>
                <h2 className="text-2xl sm:text-3xl font-bold text-foreground">Top Reported Issues</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  Highest-voted community reports requiring attention
                </p>
              </div>
              <Button variant="outline" onClick={() => navigate("/leaderboard")} className="self-start sm:self-auto">
                View All Issues
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </div>

            {loadingIssues ? (
              <LoadingState message="Loading top reported issues..." />
            ) : issuesError ? (
              <ErrorState description={issuesError} onRetry={fetchTopIssues} />
            ) : topIssues.length === 0 ? (
              <EmptyState
                title="No issues reported yet"
                description="Be the first to report a civic issue in your neighborhood."
                actionLabel="Report an Issue"
                onAction={() => navigate("/report")}
              />
            ) : (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-6">
                {topIssues.map((issue) => (
                  <IssueCard
                    key={issue.id}
                    issue={issue}
                    onUpvote={handleUpvote}
                    hasUpvoted={userVotes.has(issue.id)}
                  />
                ))}
              </div>
            )}
          </div>
        </section>
      </main>

      <Footer />
    </div>
  );
};

export default Home;
