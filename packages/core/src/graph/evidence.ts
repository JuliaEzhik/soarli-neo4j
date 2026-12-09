import type { InsightLevel } from "./types.ts";

/**
 * Part C — never conclude why from one rejection.
 * Levels are computed from connected evidence counts (graph queries), not vibes.
 */
export const EVIDENCE_RULE = {
  /** 1 rejection → Observation only (stage + general tips). */
  observationMax: 1,
  /** 2 sharing stage / role / industry / gap / topic → Possible pattern. */
  possiblePatternAt: 2,
  /** 3+, or 2 + corroborating interview notes → Pattern. */
  patternAt: 3,
} as const;

/** Map an evidence count (+ optional note corroboration) to Insight.level. */
export function insightLevelForEvidence(evidenceCount: number, notesAgree = false): InsightLevel {
  if (evidenceCount >= EVIDENCE_RULE.patternAt) return "pattern";
  if (evidenceCount >= EVIDENCE_RULE.possiblePatternAt && notesAgree) return "pattern";
  if (evidenceCount >= EVIDENCE_RULE.possiblePatternAt) return "possible_pattern";
  return "observation";
}

/** Heuristic confidence in [0, 1] from evidence count. */
export function insightConfidence(evidenceCount: number, level: InsightLevel): number {
  if (level === "observation") return Math.min(0.35, 0.2 + evidenceCount * 0.05);
  if (level === "possible_pattern") return Math.min(0.7, 0.45 + evidenceCount * 0.08);
  return Math.min(0.95, 0.7 + evidenceCount * 0.05);
}
