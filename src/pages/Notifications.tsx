import { useEffect, useState, useCallback } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import type { Database } from "@/integrations/supabase/types";
import Navbar from "@/components/Navbar";
import Footer from "@/components/Footer";
import { LoadingState, ErrorState, EmptyState } from "@/components/StateFeedback";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import { Bell, Check, CheckCheck, ExternalLink } from "lucide-react";
import { format, formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";

type NotificationRow = Database["public"]["Tables"]["notifications"]["Row"];

const eventLabelMap: Record<string, string> = {
  submitted: "Submitted",
  verified: "Verified",
  rejected: "Rejected",
  assigned: "Assigned",
  priority_changed: "Priority Changed",
  work_started: "Work Started",
  work_completed: "Work Completed",
  resolved: "Resolved",
  reopened: "Reopened",
  sla_approaching: "SLA Approaching",
  sla_overdue: "SLA Overdue",
};

const Notifications = () => {
  const { user } = useAuth();
  const { toast } = useToast();
  const [notifications, setNotifications] = useState<NotificationRow[]>([]);
  const [filter, setFilter] = useState<"all" | "unread">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const fetchNotifications = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);

    const { data, error: fetchError } = await supabase
      .from("notifications")
      .select("*")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (fetchError) {
      setError(fetchError.message);
    } else {
      setNotifications(data ?? []);
    }
    setLoading(false);
  }, [user]);

  useEffect(() => {
    fetchNotifications();
  }, [fetchNotifications]);

  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase
      .channel(`notifications-page-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          setNotifications((prev) => [payload.new as NotificationRow, ...prev]);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id]);

  const markAsRead = async (id: string) => {
    const { error: updErr } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("id", id);

    if (!updErr) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === id ? { ...n, is_read: true } : n))
      );
    }
  };

  const markAllAsRead = async () => {
    if (!user) return;
    const { error: updErr } = await supabase
      .from("notifications")
      .update({ is_read: true })
      .eq("user_id", user.id)
      .eq("is_read", false);

    if (updErr) {
      toast({
        title: "Update failed",
        description: updErr.message,
        variant: "destructive",
      });
      return;
    }

    setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    toast({
      title: "All notifications marked as read",
    });
  };

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const visible =
    filter === "unread" ? notifications.filter((n) => !n.is_read) : notifications;

  return (
    <div className="min-h-screen flex flex-col bg-background">
      <Navbar user={user} />

      <main className="flex-1 container mx-auto px-4 sm:px-6 py-8 md:py-10">
        <div className="max-w-3xl mx-auto space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h1 className="text-3xl font-bold text-foreground flex items-center gap-2.5">
                <Bell className="h-7 w-7 text-primary" aria-hidden="true" />
                Notification Center
              </h1>
              <p className="text-muted-foreground mt-1">
                Real-time updates for your CivicTrack complaints, assignments, and SLA alerts.
              </p>
            </div>

            {unreadCount > 0 && (
              <Button variant="outline" size="sm" onClick={markAllAsRead} className="gap-1.5 self-start sm:self-auto">
                <CheckCheck className="h-4 w-4 text-accent" />
                Mark All Read ({unreadCount})
              </Button>
            )}
          </div>

          <Tabs value={filter} onValueChange={(v) => setFilter(v as "all" | "unread")}>
            <TabsList>
              <TabsTrigger value="all">All ({notifications.length})</TabsTrigger>
              <TabsTrigger value="unread">Unread ({unreadCount})</TabsTrigger>
            </TabsList>
          </Tabs>

          {loading ? (
            <LoadingState message="Loading notification history..." />
          ) : error ? (
            <ErrorState description={error} onRetry={fetchNotifications} />
          ) : visible.length === 0 ? (
            <EmptyState
              title={filter === "unread" ? "No unread notifications" : "No notifications yet"}
              description={
                filter === "unread"
                  ? "You are all caught up."
                  : "Notifications about complaint submissions, assignments, and resolutions will appear here."
              }
            />
          ) : (
            <div className="space-y-3">
              {visible.map((n) => (
                <Card
                  key={n.id}
                  className={cn(
                    "shadow-sm transition-colors",
                    !n.is_read && "border-l-4 border-l-primary bg-primary/[0.02]"
                  )}
                >
                  <CardContent className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-foreground">{n.title}</span>
                        <span className="text-[11px] font-medium px-2 py-0.5 rounded bg-muted text-muted-foreground">
                          {eventLabelMap[n.event_type] ?? n.event_type}
                        </span>
                        {!n.is_read && (
                          <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-primary/10 text-primary">
                            New
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{n.message}</p>
                      <p className="text-xs text-muted-foreground">
                        {format(new Date(n.created_at), "MMM d, yyyy 'at' h:mm a")} ·{" "}
                        {formatDistanceToNow(new Date(n.created_at), { addSuffix: true })}
                      </p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      {!n.is_read && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => markAsRead(n.id)}
                          className="gap-1 text-xs"
                        >
                          <Check className="h-3.5 w-3.5" />
                          Mark Read
                        </Button>
                      )}
                      <Button variant="outline" size="sm" asChild className="gap-1 text-xs">
                        <Link to={`/issues/${n.issue_id}`} onClick={() => !n.is_read && markAsRead(n.id)}>
                          View
                          <ExternalLink className="h-3 w-3" />
                        </Link>
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Notifications;
