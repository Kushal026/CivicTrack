import {
  AlertTriangle,
  Trash2,
  Lightbulb,
  Droplet,
  Waves,
  Building2,
  HelpCircle,
  type LucideIcon,
} from "lucide-react";

export interface IssueType {
  id: string;
  name: string;
  description: string;
  icon: LucideIcon;
  defaultDescription: string;
}

export const issueTypes: IssueType[] = [
  {
    id: "potholes-road-damage",
    name: "Potholes and road damage",
    description: "Potholes, cracked pavement, or damaged roadways",
    icon: AlertTriangle,
    defaultDescription:
      "There is road damage or a pothole at this location posing a hazard to vehicles and pedestrians.",
  },
  {
    id: "garbage-waste",
    name: "Garbage and waste management",
    description: "Overflowing bins, illegal dumping, or uncollected waste",
    icon: Trash2,
    defaultDescription:
      "Garbage has accumulated or been dumped illegally in this area, requiring municipal sanitation cleanup.",
  },
  {
    id: "broken-streetlights",
    name: "Broken streetlights",
    description: "Non-functional or flickering street lighting",
    icon: Lightbulb,
    defaultDescription:
      "The streetlight at this location is non-functional, reducing nighttime visibility and public safety.",
  },
  {
    id: "water-leakage",
    name: "Water leakage",
    description: "Leaking water mains, pipes, or public taps",
    icon: Droplet,
    defaultDescription:
      "There is an active water pipe leakage causing water wastage and potential surface damage.",
  },
  {
    id: "drainage-sewage",
    name: "Drainage and sewage",
    description: "Blocked storm drains, sewage overflow, or open manholes",
    icon: Waves,
    defaultDescription:
      "Blocked drainage or sewage overflow is causing waterlogging and sanitation concerns.",
  },
  {
    id: "damaged-infrastructure",
    name: "Damaged public infrastructure",
    description: "Damaged sidewalks, benches, railings, or public facilities",
    icon: Building2,
    defaultDescription:
      "Public infrastructure at this location is damaged and requires municipal inspection and repair.",
  },
  {
    id: "other",
    name: "Other civic issues",
    description: "Any other public maintenance or safety issue",
    icon: HelpCircle,
    defaultDescription:
      "A civic issue at this location requires municipal review and resolution.",
  },
];

export function getIssueCategoryLabel(categoryId?: string | null): string {
  if (!categoryId) return "Uncategorized";
  const match = issueTypes.find((t) => t.id === categoryId);
  return match ? match.name : categoryId;
}
