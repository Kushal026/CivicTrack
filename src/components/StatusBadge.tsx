import type { Database } from "@/integrations/supabase/types";
import { cn } from "@/lib/utils";

export type IssueStatus = Database["public"]["Enums"]["issue_status"];
export type IssuePriority = Database["public"]["Enums"]["issue_priority"];
export type WorkStatus = Database["public"]["Enums"]["work_status"];
export type WorkerAvailability = Database["public"]["Enums"]["worker_availability"];

export const WORK_STATUS_OPTIONS: { value: WorkStatus; label: string }[] = [
  { value: "assigned", label: "Assigned" },
  { value: "accepted", label: "Accepted" },
  { value: "in_progress", label: "In Progress" },
  { value: "work_completed", label: "Work Completed" },
  { value: "awaiting_verification", label: "Awaiting Verification" },
  { value: "verified", label: "Verified" },
];

export const WORKER_AVAILABILITY_OPTIONS: { value: WorkerAvailability; label: string }[] = [
  { value: "available", label: "Available" },
  { value: "busy", label: "Busy" },
  { value: "on_leave", label: "On Leave" },
  { value: "offline", label: "Offline" },
];

export const ISSUE_STATUS_OPTIONS: { value: IssueStatus; label: string }[] = [
  { value: "submitted", label: "Submitted" },
  { value: "under_review", label: "Under Review" },
  { value: "verified", label: "Verified" },
  { value: "assigned", label: "Assigned" },
  { value: "in_progress", label: "In Progress" },
  { value: "resolved", label: "Resolved" },
  { value: "closed", label: "Closed" },
  { value: "rejected", label: "Rejected" },
  { value: "reopened", label: "Reopened" },
];

export const ISSUE_PRIORITY_OPTIONS: { value: IssuePriority; label: string }[] = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
  { value: "critical", label: "Critical" },
];

const statusConfig: Record<IssueStatus, { label: string; className: string }> = {
  submitted: {
    label: "Submitted",
    className: "bg-slate-100 text-slate-700 border-slate-300",
  },
  under_review: {
    label: "Under Review",
    className: "bg-sky-50 text-sky-700 border-sky-200",
  },
  verified: {
    label: "Verified",
    className: "bg-blue-50 text-blue-700 border-blue-200",
  },
  assigned: {
    label: "Assigned",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  in_progress: {
    label: "In Progress",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  resolved: {
    label: "Completed (Resolved)",
    className: "bg-teal-50 text-teal-800 border-teal-200",
  },
  closed: {
    label: "Completed & Closed",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
  rejected: {
    label: "Rejected",
    className: "bg-red-50 text-red-700 border-red-200",
  },
  reopened: {
    label: "Reopened",
    className: "bg-purple-50 text-purple-800 border-purple-200",
  },
};

const priorityConfig: Record<IssuePriority, { label: string; className: string }> = {
  low: {
    label: "Low",
    className: "bg-slate-100 text-slate-600 border-slate-200",
  },
  medium: {
    label: "Medium",
    className: "bg-blue-50 text-blue-700 border-blue-200",
  },
  high: {
    label: "High",
    className: "bg-orange-50 text-orange-700 border-orange-200",
  },
  critical: {
    label: "Critical",
    className: "bg-red-100 text-red-800 border-red-300",
  },
};

export const StatusBadge = ({ status }: { status?: IssueStatus | null }) => {
  const cfg = statusConfig[status ?? "submitted"];
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap",
        cfg.className
      )}
    >
      {cfg.label}
    </span>
  );
};

const workStatusConfig: Record<WorkStatus, { label: string; className: string }> = {
  assigned: {
    label: "Assigned",
    className: "bg-indigo-50 text-indigo-700 border-indigo-200",
  },
  accepted: {
    label: "Accepted",
    className: "bg-sky-50 text-sky-700 border-sky-200",
  },
  in_progress: {
    label: "In Progress",
    className: "bg-amber-50 text-amber-800 border-amber-200",
  },
  work_completed: {
    label: "Work Completed",
    className: "bg-teal-50 text-teal-800 border-teal-200",
  },
  awaiting_verification: {
    label: "Awaiting Verification",
    className: "bg-purple-50 text-purple-800 border-purple-200",
  },
  verified: {
    label: "Verified",
    className: "bg-emerald-50 text-emerald-800 border-emerald-200",
  },
};

export const WorkStatusBadge = ({ status }: { status?: WorkStatus | null }) => {
  const cfg = workStatusConfig[status ?? "assigned"];
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap",
        cfg.className
      )}
    >
      {cfg.label}
    </span>
  );
};

export const PriorityBadge = ({ priority }: { priority?: IssuePriority | null }) => {
  const cfg = priorityConfig[priority ?? "medium"];
  return (
    <span
      className={cn(
        "inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold border whitespace-nowrap",
        cfg.className
      )}
    >
      {cfg.label}
    </span>
  );
};
