import { Link } from "react-router-dom";
import { Card, CardContent, CardFooter, CardHeader } from "./ui/card";
import { Button } from "./ui/button";
import { StatusBadge, PriorityBadge } from "./StatusBadge";
import { getIssueCategoryLabel } from "@/data/issueTypes";
import type { Database } from "@/integrations/supabase/types";
import { ThumbsUp, MapPin, Calendar, ArrowUpRight } from "lucide-react";
import { format } from "date-fns";

interface IssueCardProps {
  issue: {
    id: string;
    complaint_code?: string;
    title: string;
    description: string;
    image_url: string | null;
    upvotes: number;
    created_at: string;
    latitude: number;
    longitude: number;
    location_address?: string | null;
    issue_type?: string | null;
    status?: Database["public"]["Enums"]["issue_status"];
    priority?: Database["public"]["Enums"]["issue_priority"];
  };
  onUpvote?: (issueId: string) => void;
  hasUpvoted?: boolean;
  showUpvote?: boolean;
}

const IssueCard = ({ issue, onUpvote, hasUpvoted, showUpvote = true }: IssueCardProps) => {
  return (
    <Card className="flex flex-col overflow-hidden shadow-[var(--shadow-card)] hover:shadow-[var(--shadow-hover)] transition-all duration-200 border-border/80">
      {issue.image_url && (
        <div className="aspect-video overflow-hidden bg-muted">
          <img
            src={issue.image_url}
            alt={issue.title}
            loading="lazy"
            className="w-full h-full object-cover"
          />
        </div>
      )}
      <CardHeader className="pb-2 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          {issue.complaint_code && (
            <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-secondary/10 text-secondary dark:text-foreground">
              {issue.complaint_code}
            </span>
          )}
          <div className="flex flex-wrap items-center gap-1.5">
            {issue.status && <StatusBadge status={issue.status} />}
            {issue.priority && <PriorityBadge priority={issue.priority} />}
          </div>
        </div>
        <Link
          to={`/issues/${issue.id}`}
          className="group inline-flex items-start justify-between gap-2 text-left"
        >
          <h3 className="text-lg font-semibold text-foreground leading-snug line-clamp-2 group-hover:text-primary transition-colors">
            {issue.title}
          </h3>
          <ArrowUpRight className="h-4 w-4 shrink-0 text-muted-foreground group-hover:text-primary mt-1" />
        </Link>
        {issue.issue_type && (
          <p className="text-xs font-medium text-primary">{getIssueCategoryLabel(issue.issue_type)}</p>
        )}
      </CardHeader>
      <CardContent className="flex-1 flex flex-col justify-between gap-4">
        <p className="text-muted-foreground text-sm line-clamp-2">{issue.description}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
          <div className="inline-flex items-center gap-1">
            <MapPin className="h-3.5 w-3.5 text-accent shrink-0" aria-hidden="true" />
            <span className="truncate max-w-[180px]">
              {issue.location_address || `${issue.latitude.toFixed(4)}, ${issue.longitude.toFixed(4)}`}
            </span>
          </div>
          <div className="inline-flex items-center gap-1">
            <Calendar className="h-3.5 w-3.5 text-primary shrink-0" aria-hidden="true" />
            <span>{format(new Date(issue.created_at), "MMM d, yyyy")}</span>
          </div>
        </div>
      </CardContent>
      <CardFooter className="border-t bg-muted/20 pt-3 pb-3 flex gap-2">
        {showUpvote && (
          <Button
            onClick={() => onUpvote?.(issue.id)}
            disabled={hasUpvoted}
            variant={hasUpvoted ? "secondary" : "default"}
            className="flex-1 gap-2"
            size="sm"
            aria-label={hasUpvoted ? `Upvoted (${issue.upvotes})` : `Upvote ${issue.title} (${issue.upvotes})`}
          >
            <ThumbsUp className="h-4 w-4" />
            {hasUpvoted ? "Upvoted" : "Upvote"} ({issue.upvotes})
          </Button>
        )}
        <Button variant="outline" size="sm" asChild className={showUpvote ? "" : "w-full"}>
          <Link to={`/issues/${issue.id}`}>Timeline</Link>
        </Button>
      </CardFooter>
    </Card>
  );
};

export default IssueCard;
