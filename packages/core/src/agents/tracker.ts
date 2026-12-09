import type { Application, ApplicationDocument } from "../tracker.ts";
import { normalizeCompany } from "./ids.ts";

const TITLE_NOISE = new Set(["m", "w", "d", "f", "x", "all", "genders", "gn", "and", "the", "of", "for", "in", "at", "with", "mwd", "fmd", "wmd"]);

export function titleTokens(title: string): Set<string> {
  return new Set(
    title
      .toLowerCase()
      .replace(/\([^)]*\)/g, " ")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .split(" ")
      .filter((t) => t && !TITLE_NOISE.has(t)),
  );
}

/** Jaccard similarity of title tokens (gender tags and filler removed). */
export function titleSimilarity(a: string, b: string): number {
  const ta = titleTokens(a);
  const tb = titleTokens(b);
  if (!ta.size || !tb.size) return 0;
  let shared = 0;
  for (const t of ta) if (tb.has(t)) shared++;
  return shared / (ta.size + tb.size - shared);
}

export function sameCompany(a: string, b: string): boolean {
  const na = normalizeCompany(a);
  const nb = normalizeCompany(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  const [short, long] = na.length <= nb.length ? [na, nb] : [nb, na];
  return short.length >= 4 && (long.startsWith(`${short} `) || long === short);
}

export type DuplicateReason = "same_job" | "repost" | "similar_title" | "same_company";

export interface DuplicateHit {
  applicationId: string;
  company: string;
  title: string;
  status: Application["status"];
  appliedOn: string | null;
  archived: boolean;
  similarity: number;
  reason: DuplicateReason;
}

/**
 * Same company + similar title (or the same posting) already in the tracker.
 * `title` may be empty to list every application at the company.
 */
export function findDuplicates(
  input: { company: string; title?: string; jobId?: string | null; url?: string | null },
  apps: Application[],
  opts: { excludeId?: string; threshold?: number } = {},
): DuplicateHit[] {
  const threshold = opts.threshold ?? 0.6;
  const hits: DuplicateHit[] = [];
  for (const a of apps) {
    if (a.id === opts.excludeId) continue;
    const base = { applicationId: a.id, company: a.company_name, title: a.vacancy_title, status: a.status, appliedOn: a.applied_on, archived: !!a.archived };
    const sameUrl = !!input.url && [a.position_url, a.linkedin_url, a.card?.url].some((u) => u && u === input.url);
    if ((input.jobId && a.jobId === input.jobId) || sameUrl) {
      hits.push({ ...base, similarity: 1, reason: "same_job" });
      continue;
    }
    if (!sameCompany(input.company, a.company_name)) continue;
    if (!input.title?.trim()) {
      hits.push({ ...base, similarity: 0, reason: "same_company" });
      continue;
    }
    const sim = titleSimilarity(input.title, a.vacancy_title);
    if (sim >= 0.85) hits.push({ ...base, similarity: sim, reason: "repost" });
    else if (sim >= threshold) hits.push({ ...base, similarity: sim, reason: "similar_title" });
  }
  return hits.sort((x, y) => y.similarity - x.similarity);
}

export function duplicateLine(h: DuplicateHit): string {
  const when = h.appliedOn ? ` on ${h.appliedOn}` : "";
  const state = `${h.status.replace("_", "-")}${h.archived ? ", archived" : ""}`;
  const what =
    h.reason === "same_job"
      ? "You already tracked this exact posting"
      : h.reason === "repost"
        ? "Looks like a repost of a job you already applied to"
        : h.reason === "similar_title"
          ? "Similar role at the same company"
          : "Already in your tracker";
  return `${what}: ${h.title} at ${h.company}${when} (${state}).`;
}

export function archivePatch(now = new Date()): Pick<Application, "archived" | "archived_at"> {
  return { archived: true, archived_at: now.toISOString() };
}

export function unarchivePatch(): Pick<Application, "archived" | "archived_at"> {
  return { archived: false, archived_at: null };
}

/** "CV v3", "cv version 2024-analytics", 'CV "Data focus"' → the label. Null when no version is given. */
export function parseCvVersion(text: string): string | null {
  const quoted = text.match(/\b(?:cv|resume|lebenslauf)\b[^"“”'\n]{0,30}["“']([^"”'\n]{1,40})["”']/i);
  if (quoted) return quoted[1].trim();
  const token = text.match(/\b(?:cv|resume|lebenslauf)(?:\s+version)?\s*(?:is|to|=|:|as)?\s*((?:v(?:ersion)?\s?)?\d[\w.\-]*|[\w\-]*v\d[\w.\-]*)/i);
  if (!token) return null;
  const label = token[1].replace(/^version\s?/i, "v").replace(/^v\s/i, "v").trim();
  return /^\d+$/.test(label) ? `v${label}` : label;
}

const DOC_KINDS: Array<[RegExp, ApplicationDocument["kind"], string]> = [
  [/cover\s*letter|anschreiben|motivation letter/i, "cover_letter", "Cover letter"],
  [/portfolio|github|case study/i, "portfolio", "Portfolio"],
  [/certificate|certification|zertifikat|zeugnis/i, "certificate", "Certificate"],
  [/\b(cv|resume|lebenslauf)\b/i, "cv", "CV"],
];

/** Document reference from free text: a name and optional link. File contents are never stored. */
export function parseDocument(text: string, now = new Date()): ApplicationDocument | null {
  const url = text.match(/https?:\/\/[^\s)>\]]+/i)?.[0].replace(/[.,;]+$/, "");
  const kind = DOC_KINDS.find(([re]) => re.test(text.replace(url ?? "", "")));
  if (!kind && !url) return null;
  const quoted = text.match(/["“']([^"”'\n]{2,60})["”']/)?.[1];
  let name = quoted ?? kind?.[2] ?? "Document";
  if (!quoted && url) {
    try {
      name = `${kind?.[2] ?? "Link"} (${new URL(url).hostname.replace(/^www\./, "")})`;
    } catch {
      /* keep label */
    }
  }
  return { name, kind: kind?.[1] ?? "other", ...(url ? { url } : {}), added_at: now.toISOString() };
}
