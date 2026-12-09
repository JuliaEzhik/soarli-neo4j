/**
 * Helpers for WeaknessDoc.evidence → insight level (learning-plan Phase 1).
 * stage_template gaps never rise above Observation.
 */
import { insightLevelForEvidence } from "../graph/evidence.ts";
import type { InsightLevel } from "../graph/types.ts";
import type { WeaknessDoc, WeaknessEvidence, WeaknessEvidenceOrigin } from "./model.ts";

export type { WeaknessEvidence, WeaknessEvidenceOrigin };

/** Distinct applications on the evidence list (falls back to occurrences for legacy docs). */
export function distinctApplicationCount(doc: WeaknessDoc): number {
  if (doc.evidence?.length) {
    return new Set(doc.evidence.map((e) => e.applicationId).filter(Boolean)).size || doc.evidence.length;
  }
  return doc.occurrences;
}

/** Dominant origin for wording: prefer notes/CV over stage templates when mixed. */
export function dominantOrigin(doc: WeaknessDoc): WeaknessEvidenceOrigin {
  if (!doc.evidence?.length) return "stage_template";
  if (doc.evidence.some((e) => e.origin === "your_notes")) return "your_notes";
  if (doc.evidence.some((e) => e.origin === "cv_analysis")) return "cv_analysis";
  return "stage_template";
}

/**
 * Evidence level for a weakness.
 * - Legacy docs (no evidence) → observation.
 * - Only stage_template → observation (never Possible pattern / Pattern).
 * - your_notes / cv_analysis → insightLevelForEvidence(distinct apps, notesAgree).
 */
export function levelForWeakness(doc: WeaknessDoc, notesAgree = false): InsightLevel {
  if (!doc.evidence?.length) return "observation";
  const countable = doc.evidence.filter((e) => e.origin !== "stage_template");
  if (!countable.length) return "observation";
  const count = new Set(countable.map((e) => e.applicationId).filter(Boolean)).size || countable.length;
  return insightLevelForEvidence(count, notesAgree);
}

export function mergeEvidenceList(
  existing: WeaknessEvidence[] | undefined,
  next: WeaknessEvidence | undefined,
): WeaknessEvidence[] | undefined {
  if (!next?.applicationId) return existing;
  const prev = existing ?? [];
  const i = prev.findIndex((e) => e.applicationId === next.applicationId);
  if (i < 0) return [...prev, next].slice(0, 40);
  // Prefer a stronger origin if the same application is re-reported.
  const rank = (o: WeaknessEvidenceOrigin) => (o === "your_notes" ? 2 : o === "cv_analysis" ? 1 : 0);
  const cur = prev[i]!;
  const keep = rank(next.origin) >= rank(cur.origin) ? { ...cur, ...next } : cur;
  const out = [...prev];
  out[i] = keep;
  return out;
}
