import { normalizeSkill } from "../skills.ts";
import { hashString, slug } from "../text.ts";

const LEGAL_SUFFIX = /\b(gmbh(?:\s*&\s*co\.?\s*kg)?|ag|se|kg|ohg|ug|inc\.?|llc|ltd\.?|plc|bv|nv|s\.?a\.?|corp\.?|co\.?)\b\.?/gi;

/** "Kranich Delivery GmbH (Berlin)" → "kranich delivery". Used for ids and duplicate checks. */
export function normalizeCompany(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, " ")
    .replace(LEGAL_SUFFIX, " ")
    .replace(/[^\p{L}\p{N}\s&-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Stable graph id for a company, shared by jobs, applications, insights and weaknesses. */
export function companyId(name: string): string {
  const n = normalizeCompany(name);
  return n ? `co_${slug(n)}` : "";
}

/** Stable id for a skill or communication gap ("dbt" → "sk_dbt", "No metrics in answers" → "gap_no-metrics-in-answers"). */
export function skillId(label: string, kind: "skill" | "communication" = "skill"): string {
  const canonical = kind === "skill" ? normalizeSkill(label) : label.trim();
  const s = slug(canonical.replace(/\//g, "-").replace(/\+/g, "plus").replace(/\./g, "-"));
  return s ? `${kind === "skill" ? "sk" : "gap"}_${s}` : "";
}

/** Deterministic doc id from parts, so re-running an agent upserts instead of duplicating. */
export function stableId(prefix: string, ...parts: Array<string | number | null | undefined>): string {
  return `${prefix}_${hashString(parts.map((p) => String(p ?? "")).join("|"))}`;
}

export function randomId(prefix: string, now = Date.now()): string {
  return `${prefix}_${now.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}
