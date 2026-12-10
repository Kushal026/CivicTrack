import type { Database } from "@/integrations/supabase/types";

type IssueRow = Database["public"]["Tables"]["issues"]["Row"];

const STOPWORDS = new Set([
  "the", "a", "an", "and", "or", "but", "in", "on", "at", "to", "for", "of",
  "with", "by", "from", "is", "are", "was", "were", "be", "been", "this",
  "that", "there", "here", "it", "its", "near", "around", "very", "has", "have",
]);

export function haversineDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

function tokenize(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 2 && !STOPWORDS.has(t));
  return new Set(tokens);
}

export function computeTextSimilarity(textA: string, textB: string): number {
  const setA = tokenize(textA);
  const setB = tokenize(textB);
  if (setA.size === 0 || setB.size === 0) return 0;

  let intersection = 0;
  setA.forEach((token) => {
    if (setB.has(token)) intersection += 1;
  });

  const union = setA.size + setB.size - intersection;
  const jaccard = union > 0 ? intersection / union : 0;
  const overlap = intersection / Math.min(setA.size, setB.size);
  return Math.min(1, jaccard * 0.6 + overlap * 0.4);
}

export interface DuplicateMatch {
  issue: IssueRow;
  score: number;
  distanceMeters: number;
  textSimilarityPct: number;
  reasons: string[];
}

export function scoreDuplicateCandidate(
  draft: {
    title: string;
    description: string;
    issue_type: string;
    latitude: number;
    longitude: number;
    hasImage?: boolean;
    created_at?: string;
  },
  existing: IssueRow
): DuplicateMatch {
  let score = 0;
  const reasons: string[] = [];

  // 1. Category match (25 pts)
  if (draft.issue_type && existing.issue_type && draft.issue_type === existing.issue_type) {
    score += 25;
    reasons.push("Same issue category");
  }

  // 2. Geographical proximity (up to 35 pts)
  const distanceMeters = haversineDistanceMeters(
    draft.latitude,
    draft.longitude,
    existing.latitude,
    existing.longitude
  );
  if (distanceMeters <= 50) {
    score += 35;
    reasons.push(`Within ${distanceMeters}m`);
  } else if (distanceMeters <= 150) {
    score += 25;
    reasons.push(`Within ${distanceMeters}m`);
  } else if (distanceMeters <= 300) {
    score += 15;
    reasons.push(`Nearby (${distanceMeters}m away)`);
  } else if (distanceMeters <= 500) {
    score += 5;
  }

  // 3. Description & title text similarity (up to 25 pts)
  const textSim = computeTextSimilarity(
    `${draft.title} ${draft.description}`,
    `${existing.title} ${existing.description}`
  );
  const textSimilarityPct = Math.round(textSim * 100);
  const textPts = Math.round(textSim * 25);
  score += textPts;
  if (textSimilarityPct >= 30) {
    reasons.push(`${textSimilarityPct}% description similarity`);
  }

  // 4. Reported date proximity (up to 10 pts)
  const draftMs = draft.created_at ? new Date(draft.created_at).getTime() : Date.now();
  const existingMs = new Date(existing.created_at).getTime();
  const daysApart = Math.abs(draftMs - existingMs) / (1000 * 60 * 60 * 24);
  if (daysApart <= 1) {
    score += 10;
    reasons.push("Reported within 24 hours");
  } else if (daysApart <= 7) {
    score += 6;
    reasons.push("Reported within 7 days");
  } else if (daysApart <= 30) {
    score += 3;
  }

  // 5. Photograph context (up to 5 pts)
  if (draft.hasImage && existing.image_url) {
    score += 5;
    reasons.push("Both include photographs");
  }

  return {
    issue: existing,
    score: Math.min(100, score),
    distanceMeters,
    textSimilarityPct,
    reasons,
  };
}

export function findPotentialDuplicates(
  draft: {
    title: string;
    description: string;
    issue_type: string;
    latitude: number;
    longitude: number;
    hasImage?: boolean;
  },
  openIssues: IssueRow[],
  minScore = 45
): DuplicateMatch[] {
  return openIssues
    .filter((i) => !i.is_duplicate && i.status !== "closed" && i.status !== "rejected")
    .map((existing) => scoreDuplicateCandidate(draft, existing))
    .filter((match) => match.score >= minScore && match.distanceMeters <= 1000)
    .sort((a, b) => b.score - a.score)
    .slice(0, 5);
}
