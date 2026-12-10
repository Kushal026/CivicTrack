import type { Database } from "@/integrations/supabase/types";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];
type IssuePriority = Database["public"]["Enums"]["issue_priority"];

export type SafetyImpact = "none" | "low" | "moderate" | "high" | "critical";
export type SeverityLevel = "minor" | "moderate" | "major" | "severe";
export type AffectedScale = "individual" | "neighborhood" | "ward" | "citywide";
export type LocationImportance =
  | "residential"
  | "commercial"
  | "transit_hub"
  | "hospital_zone"
  | "school_zone";

export const SAFETY_IMPACT_OPTIONS: { value: SafetyImpact; label: string; points: number }[] = [
  { value: "none", label: "No immediate safety risk", points: 0 },
  { value: "low", label: "Low safety impact", points: 7 },
  { value: "moderate", label: "Moderate safety hazard", points: 15 },
  { value: "high", label: "High safety hazard", points: 24 },
  { value: "critical", label: "Critical / life-safety hazard", points: 30 },
];

export const SEVERITY_OPTIONS: { value: SeverityLevel; label: string; points: number }[] = [
  { value: "minor", label: "Minor", points: 4 },
  { value: "moderate", label: "Moderate", points: 10 },
  { value: "major", label: "Major", points: 18 },
  { value: "severe", label: "Severe", points: 25 },
];

export const AFFECTED_SCALE_OPTIONS: { value: AffectedScale; label: string; points: number }[] = [
  { value: "individual", label: "Few individuals (< 10)", points: 3 },
  { value: "neighborhood", label: "Neighborhood / Street (10–100)", points: 7 },
  { value: "ward", label: "Ward / Large area (100–1,000)", points: 11 },
  { value: "citywide", label: "Citywide / Major corridor (1,000+)", points: 15 },
];

export const LOCATION_IMPORTANCE_OPTIONS: {
  value: LocationImportance;
  label: string;
  points: number;
}[] = [
  { value: "residential", label: "Residential / Low-traffic area", points: 3 },
  { value: "commercial", label: "Commercial / Market area", points: 8 },
  { value: "transit_hub", label: "Main Road / Transit Hub", points: 12 },
  { value: "hospital_zone", label: "Near Hospital / Clinic", points: 15 },
  { value: "school_zone", label: "Near School / College", points: 15 },
];

export interface PriorityWeights {
  safetyMax: number;
  severityMax: number;
  affectedMax: number;
  locationMax: number;
  volumeMax: number;
  ageMax: number;
}

export const DEFAULT_PRIORITY_WEIGHTS: PriorityWeights = {
  safetyMax: 30,
  severityMax: 25,
  affectedMax: 15,
  locationMax: 15,
  volumeMax: 10,
  ageMax: 5,
};

export function calculateRulePriority(
  input: {
    safety_impact: SafetyImpact;
    severity_level: SeverityLevel;
    affected_scale: AffectedScale;
    location_importance: LocationImportance;
    upvotes?: number;
    duplicate_count?: number;
    created_at?: string;
  },
  weights: PriorityWeights = DEFAULT_PRIORITY_WEIGHTS
) {
  const safetyBase =
    SAFETY_IMPACT_OPTIONS.find((o) => o.value === input.safety_impact)?.points ?? 15;
  const severityBase =
    SEVERITY_OPTIONS.find((o) => o.value === input.severity_level)?.points ?? 10;
  const affectedBase =
    AFFECTED_SCALE_OPTIONS.find((o) => o.value === input.affected_scale)?.points ?? 7;
  const locationBase =
    LOCATION_IMPORTANCE_OPTIONS.find((o) => o.value === input.location_importance)?.points ?? 3;

  const safetyPts = Math.round((safetyBase / 30) * weights.safetyMax);
  const severityPts = Math.round((severityBase / 25) * weights.severityMax);
  const affectedPts = Math.round((affectedBase / 15) * weights.affectedMax);
  const locationPts = Math.round((locationBase / 15) * weights.locationMax);

  const volumeRaw = (input.upvotes ?? 0) + (input.duplicate_count ?? 0) * 2;
  const volumePts = Math.min(weights.volumeMax, volumeRaw);

  const ageDays = input.created_at
    ? Math.max(0, (Date.now() - new Date(input.created_at).getTime()) / (1000 * 60 * 60 * 24))
    : 0;
  const agePts = Math.min(weights.ageMax, Math.floor(ageDays));

  const score = Math.min(
    100,
    safetyPts + severityPts + affectedPts + locationPts + volumePts + agePts
  );

  let priority: IssuePriority = "low";
  if (score >= 75) priority = "critical";
  else if (score >= 55) priority = "high";
  else if (score >= 30) priority = "medium";

  return {
    score,
    priority,
    factors: {
      safety_impact: safetyPts,
      severity_level: severityPts,
      affected_scale: affectedPts,
      location_importance: locationPts,
      duplicate_and_votes: volumePts,
      complaint_age: agePts,
    },
  };
}

export type SlaState = "met" | "breached" | "overdue" | "approaching" | "on_track";

export interface SlaStatusInfo {
  state: SlaState;
  label: string;
  remainingMs: number;
  percentElapsed: number;
}

function formatDurationMs(ms: number): string {
  const abs = Math.abs(ms);
  const totalMinutes = Math.floor(abs / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

export function getSlaStatus(issue: IssueRow): SlaStatusInfo {
  if (!issue.deadline) {
    return { state: "on_track", label: "No SLA deadline", remainingMs: 0, percentElapsed: 0 };
  }

  const startMs = new Date(issue.created_at).getTime();
  const deadlineMs = new Date(issue.deadline).getTime();
  const totalMs = Math.max(1, deadlineMs - startMs);

  const isClosedOrResolved =
    issue.status === "resolved" || issue.status === "closed" || issue.status === "rejected";

  if (isClosedOrResolved) {
    if (issue.status === "rejected") {
      return { state: "met", label: "Closed (Rejected)", remainingMs: 0, percentElapsed: 100 };
    }
    const endMs = issue.resolved_at ? new Date(issue.resolved_at).getTime() : Date.now();
    const diff = deadlineMs - endMs;
    if (diff >= 0 && !issue.sla_breached) {
      return {
        state: "met",
        label: `Resolved within SLA (${formatDurationMs(diff)} spare)`,
        remainingMs: diff,
        percentElapsed: Math.min(100, Math.round(((endMs - startMs) / totalMs) * 100)),
      };
    }
    return {
      state: "breached",
      label: `SLA Breached (${formatDurationMs(diff)} late)`,
      remainingMs: diff,
      percentElapsed: 100,
    };
  }

  const nowMs = Date.now();
  const remainingMs = deadlineMs - nowMs;
  const elapsedMs = Math.max(0, nowMs - startMs);
  const percentElapsed = Math.min(100, Math.round((elapsedMs / totalMs) * 100));

  if (remainingMs < 0 || issue.sla_breached) {
    return {
      state: "overdue",
      label: `Overdue by ${formatDurationMs(remainingMs)}`,
      remainingMs,
      percentElapsed: 100,
    };
  }

  if (percentElapsed >= 75 || remainingMs <= 6 * 60 * 60 * 1000) {
    return {
      state: "approaching",
      label: `${formatDurationMs(remainingMs)} left (Approaching SLA)`,
      remainingMs,
      percentElapsed,
    };
  }

  return {
    state: "on_track",
    label: `${formatDurationMs(remainingMs)} remaining`,
    remainingMs,
    percentElapsed,
  };
}

export function computeSlaAnalytics(issues: IssueRow[]) {
  // Exclude merged duplicate records so they never artificially inflate stats
  const primaryIssues = issues.filter((i) => !i.is_duplicate);

  const unresolved = primaryIssues.filter(
    (i) => i.status !== "resolved" && i.status !== "closed" && i.status !== "rejected"
  );

  const criticalCount = unresolved.filter((i) => i.priority === "critical").length;
  const highCount = unresolved.filter((i) => i.priority === "high").length;

  let approachingCount = 0;
  let overdueCount = 0;

  unresolved.forEach((issue) => {
    const sla = getSlaStatus(issue);
    if (sla.state === "overdue") overdueCount += 1;
    else if (sla.state === "approaching") approachingCount += 1;
  });

  const resolvedIssues = primaryIssues.filter(
    (i) => (i.status === "resolved" || i.status === "closed") && i.resolved_at
  );

  let avgResolutionHours: number | null = null;
  let slaCompliancePct: number | null = null;

  if (resolvedIssues.length > 0) {
    const totalHours = resolvedIssues.reduce((sum, i) => {
      const diffMs =
        new Date(i.resolved_at!).getTime() - new Date(i.created_at).getTime();
      return sum + Math.max(0, diffMs / (1000 * 60 * 60));
    }, 0);
    avgResolutionHours = Number((totalHours / resolvedIssues.length).toFixed(1));

    const metCount = resolvedIssues.filter((i) => {
      if (i.sla_breached) return false;
      if (!i.deadline) return true;
      return new Date(i.resolved_at!).getTime() <= new Date(i.deadline).getTime();
    }).length;
    slaCompliancePct = Math.round((metCount / resolvedIssues.length) * 100);
  }

  return {
    criticalCount,
    highCount,
    approachingCount,
    overdueCount,
    avgResolutionHours,
    slaCompliancePct,
  };
}
