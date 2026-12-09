import { postedAgo } from "./text.ts";
import type { Analysis, Job, JobCardSnapshot } from "./types.ts";

const LANGUAGE_LINE: Record<string, string> = { en: "English role.", de: "German-language role.", other: "" };

/** "Posted ~5 min ago. Senior track fits: … English role." */
export function cardSummary(job: Pick<Job, "postedAt">, analysis: Pick<Analysis, "fit" | "parsed"> | null, now = Date.now()): string {
  const parts = [`Posted ${postedAgo(job.postedAt, now)}.`];
  if (analysis?.fit.fitSummary) parts.push(analysis.fit.fitSummary.replace(/\s*$/, ""));
  const lang = analysis ? LANGUAGE_LINE[analysis.parsed.language] : "";
  if (lang) parts.push(lang);
  return parts.join(" ");
}

export function buildCardSnapshot(job: Job, analysis: Analysis | null, now = Date.now()): JobCardSnapshot {
  return {
    jobId: job.id,
    sourceId: job.sourceId,
    title: job.title || analysis?.parsed.title || "Untitled position",
    url: job.url,
    company: job.company || analysis?.parsed.company || "",
    location: job.location || analysis?.parsed.location || "",
    postedLabel: `Posted ${postedAgo(job.postedAt, now)}`,
    summary: cardSummary(job, analysis, now),
    missing: analysis?.fit.missing ?? "",
    cvTip: analysis?.fit.cvTip ?? "",
    hrContact: job.hrContact ?? analysis?.parsed.hrContact ?? null,
    linkedinMessage: analysis?.fit.linkedinMessage ?? "",
    matchScore: analysis?.fit.score ?? 0,
    matchBy: analysis?.fitBy ?? "LOCAL",
    applyUrl: job.applyUrl || job.url,
  };
}
