/**
 * Helpers for WeaknessDoc.evidence → insight level (learning-plan Phase 1).
 * stage_template gaps never rise above Observation.
 */
import { insightLevelForEvidence } from "../graph/evidence.ts";
import type { InsightLevel } from "../graph/types.ts";
import type { WeaknessDoc, WeaknessEvidence, WeaknessEvidenceOrigin } from "./model.ts";

export type { WeaknessEvidence, WeaknessEvidenceOrigin };

type AppJobRef = { id: string; jobId?: string | null };

/** Resolve evidence to a tracker application id (Job Scout may have stored jobId as applicationId). */
export function resolveEvidenceApplicationId(e: WeaknessEvidence, apps: AppJobRef[]): string | null {
  if (e.applicationId && apps.some((a) => a.id === e.applicationId)) return e.applicationId;
  const jobKey = e.jobId || e.applicationId;
  if (jobKey) {
    const byJob = apps.find((a) => a.jobId && a.jobId === jobKey);
    if (byJob) return byJob.id;
  }
  return null;
}

export function evidenceTouchesScope(
  e: WeaknessEvidence,
  scopeAppIds: Set<string>,
  apps: AppJobRef[],
): boolean {
  const resolved = resolveEvidenceApplicationId(e, apps);
  return Boolean(resolved && scopeAppIds.has(resolved));
}

/**
 * Keep only evidence that belongs to the scope; remap job ids → application ids.
 * Legacy `refs` are never used as scope ids.
 */
export function scopeWeaknessesToApplications(
  weaknesses: WeaknessDoc[],
  scopeAppIds: Set<string>,
  apps: AppJobRef[],
): WeaknessDoc[] {
  if (!scopeAppIds.size) return [];
  const out: WeaknessDoc[] = [];
  for (const w of weaknesses) {
    const remapped: WeaknessEvidence[] = [];
    for (const e of w.evidence ?? []) {
      if (!evidenceTouchesScope(e, scopeAppIds, apps)) continue;
      const applicationId = resolveEvidenceApplicationId(e, apps) ?? e.applicationId;
      remapped.push(applicationId === e.applicationId ? e : { ...e, applicationId });
    }
    if (!remapped.length) continue;
    out.push({
      ...w,
      evidence: remapped,
      occurrences: remapped.length,
    });
  }
  return out;
}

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

function sameEvidenceTarget(a: WeaknessEvidence, b: WeaknessEvidence): boolean {
  if (a.applicationId && b.applicationId && a.applicationId === b.applicationId) return true;
  if (a.jobId && b.jobId && a.jobId === b.jobId) return true;
  if (a.jobId && a.jobId === b.applicationId) return true;
  if (b.jobId && b.jobId === a.applicationId) return true;
  return false;
}

export function mergeEvidenceList(
  existing: WeaknessEvidence[] | undefined,
  next: WeaknessEvidence | undefined,
): WeaknessEvidence[] | undefined {
  if (!next?.applicationId && !next?.jobId) return existing;
  if (!next) return existing;
  const prev = existing ?? [];
  const i = prev.findIndex((e) => sameEvidenceTarget(e, next));
  if (i < 0) return [...prev, next].slice(0, 40);
  // Prefer a stronger origin if the same application is re-reported.
  const rank = (o: WeaknessEvidenceOrigin) => (o === "your_notes" ? 2 : o === "cv_analysis" ? 1 : 0);
  const cur = prev[i]!;
  const preferNext = rank(next.origin) >= rank(cur.origin);
  const merged = preferNext ? { ...cur, ...next } : { ...next, ...cur };
  // Prefer a real application id over a job id parked in applicationId.
  if (cur.jobId && cur.applicationId === cur.jobId && next.applicationId && next.applicationId !== next.jobId) {
    merged.applicationId = next.applicationId;
    merged.jobId = cur.jobId ?? next.jobId;
  } else if (next.jobId && next.applicationId === next.jobId && cur.applicationId && cur.applicationId !== cur.jobId) {
    merged.applicationId = cur.applicationId;
    merged.jobId = next.jobId ?? cur.jobId;
  }
  const out = [...prev];
  out[i] = merged;
  return out;
}
