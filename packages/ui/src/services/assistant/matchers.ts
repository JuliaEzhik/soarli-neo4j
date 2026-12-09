import type { Application, Job } from "@soarli/core";
import type { ActionResolution } from "./types.ts";

function norm(s: string): string {
  return s.toLowerCase().replace(/\s+/g, " ").trim();
}

/** Match a New positions board job by company + role so apply can leave the board. */
export function resolveBoardJob(
  jobs: Job[],
  boardJobIds: string[] | undefined,
  query: { company: string; role: string },
): Job | null {
  const board = new Set(boardJobIds ?? []);
  const company = norm(query.company);
  const role = norm(query.role);
  if (!company && !role) return null;

  const scoreJob = (job: Job) => {
    let score = 0;
    const jc = norm(job.company);
    const jt = norm(job.title);
    if (company && (jc === company || jc.includes(company) || company.includes(jc))) score += 2;
    if (role && (jt === role || jt.includes(role) || role.includes(jt))) score += 2;
    if (company && role && score >= 4) score += 1;
    return { job, score };
  };

  const pick = (pool: Job[]) => {
    const scored = pool
      .map(scoreJob)
      .filter((x) => x.score >= (company && role ? 4 : 2))
      .sort((a, b) => b.score - a.score);
    if (!scored.length) return null;
    const top = scored[0];
    const ties = scored.filter((s) => s.score === top.score);
    if (ties.length > 1 && top.score < 4.5) return null;
    return top.job;
  };

  const onBoard = board.size ? jobs.filter((j) => board.has(j.id)) : [];
  return pick(onBoard.length ? onBoard : jobs) ?? (onBoard.length ? pick(jobs) : null);
}

function titleTokens(s: string): string[] {
  return softTitle(s)
    .split(/[^a-z0-9äöüß]+/i)
    .filter((w) => w.length > 1);
}

/** Fuzzy score for company/role matching — used by resolveApplication and mutation intent. */
export function scoreApplicationMatch(app: Application, query: { company?: string; role?: string }): number {
  const company = norm(query.company || "");
  const role = softTitle(query.role || "");
  const ac = norm(app.company_name);
  const ar = softTitle(app.vacancy_title);
  let score = 0;

  if (company) {
    if (ac === company) score += 4;
    else if (ac.includes(company) || company.includes(ac)) score += 2;
    else {
      const ct = titleTokens(company);
      const at = new Set(titleTokens(ac));
      const hits = ct.filter((w) => at.has(w)).length;
      if (ct.length && hits / ct.length >= 0.6) score += 2;
    }
  }

  if (role) {
    if (ar === role) score += 6;
    else if (ar.includes(role) || role.includes(ar)) score += 4;
    else {
      const rt = titleTokens(role);
      const at = new Set(titleTokens(ar));
      const hits = rt.filter((w) => at.has(w)).length;
      const ratio = rt.length ? hits / rt.length : 0;
      if (ratio >= 0.7 && hits >= 2) score += 5;
      else if (ratio >= 0.5 && hits >= 2) score += 3;
      else if (hits >= 3) score += 2;
    }
  }

  if (!company && role && score > 0) score += 1;
  return score;
}

export function resolveApplication(apps: Application[], query: { company?: string; role?: string }): ActionResolution | null {
  const scored = apps
    .map((app) => ({ app, score: scoreApplicationMatch(app, query) }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.app.updated_at.localeCompare(a.app.updated_at));

  if (!scored.length) return null;
  const top = scored[0];
  const ambiguous = scored.filter((s) => s.score === top.score).map((s) => s.app);
  return { app: top.app, ambiguous };
}

export function detectPossibleDuplicate(apps: Application[], company: string, role: string): Application | null {
  const c = norm(company);
  const r = norm(role);
  return (
    apps.find((a) => norm(a.company_name) === c && norm(a.vacancy_title) === r) ??
    apps.find((a) => norm(a.company_name).includes(c) && norm(a.vacancy_title).includes(r)) ??
    null
  );
}

function softTitle(s: string): string {
  return norm(s)
    .replace(/\((m\/w\/d|f\/m\/d|m\/f\/d|w\/m\/d)\)/g, "")
    .replace(/[–—-].*$/, "")
    .replace(/\s+/g, " ")
    .trim();
}

function companyOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  return a === b || a.includes(b) || b.includes(a);
}

function titleOverlap(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b || a.includes(b) || b.includes(a)) return true;
  const sa = softTitle(a);
  const sb = softTitle(b);
  return !!sa && !!sb && (sa === sb || sa.includes(sb) || sb.includes(sa));
}

/** True when this board job matches an existing application (by jobId or company+title). */
export function isJobAlreadyApplied(job: Job, applications: Application[]): boolean {
  // Demo seed ads stay visible while on the board; Applied only removes them via boardJobIds.
  // Fuzzy company/title must not hide them or one demo run empties New positions forever.
  if (job.postedBy === "seed") return false;
  if (applications.some((a) => a.jobId && a.jobId === job.id)) return true;
  const jc = norm(job.company);
  const jt = norm(job.title);
  return applications.some((a) => companyOverlap(norm(a.company_name), jc) && titleOverlap(norm(a.vacancy_title), jt));
}

/** Seed jobs previously Applied via jobId — used to avoid auto-re-admitting them. */
export function isSeedJobAppliedById(job: Job, applications: Application[]): boolean {
  return job.postedBy === "seed" && applications.some((a) => a.jobId && a.jobId === job.id);
}

/** New positions candidates: on board, not dismissed, not already applied (even without jobId). */
export function openBoardJobs(jobs: Job[], applications: Application[], boardJobIds: string[] | undefined, dismissedJobIds: Set<string>): Job[] {
  const board = new Set(boardJobIds ?? []);
  return jobs
    .filter((j) => board.has(j.id) && !dismissedJobIds.has(j.id) && !isJobAlreadyApplied(j, applications))
    .sort((a, b) => b.postedAt - a.postedAt);
}

/** If this company has exactly one remaining New positions card, return it (role can be inferred). */
export function uniqueOpenBoardJobForCompany(
  jobs: Job[],
  applications: Application[],
  boardJobIds: string[] | undefined,
  company: string,
  dismissedJobIds: Set<string> = new Set(),
): Job | null {
  const c = norm(company);
  if (!c) return null;
  const hits = openBoardJobs(jobs, applications, boardJobIds, dismissedJobIds).filter((j) => companyOverlap(norm(j.company), c));
  return hits.length === 1 ? hits[0] : null;
}
