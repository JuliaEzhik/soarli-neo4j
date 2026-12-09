/**
 * Working-memory scope for review / learning answers.
 * Findings are recomputed for a scope; never reuse all-history as a period result.
 */
import { inferIndustry } from "./graph/taxonomy.ts";
import {
  filterApplicationsByPeriod,
  normalizeReviewPeriod,
  periodWindow,
  type ReviewPeriod,
} from "./period.ts";
import type { Application } from "./tracker.ts";

export type AnswerScopeSource = "review" | "learning" | "company" | "tracker";

export interface AnswerScope {
  period: ReviewPeriod;
  fromDay?: number;
  toDay?: number;
  industry?: string;
  roleFamily?: string;
  company?: string;
  applicationIds: string[];
  rejectionIds: string[];
  source: AnswerScopeSource;
  setAt: number;
}

export function buildAnswerScope(opts: {
  apps: Application[];
  period: ReviewPeriod;
  now?: number;
  industry?: string | null;
  roleFamily?: string | null;
  company?: string | null;
  source: AnswerScopeSource;
}): AnswerScope {
  const now = opts.now ?? Date.now();
  const win = periodWindow(opts.period, now);
  let { inPeriod } = filterApplicationsByPeriod(opts.apps, opts.period, now);
  if (opts.industry) {
    const want = opts.industry.trim().toLowerCase();
    inPeriod = inPeriod.filter(
      (a) => inferIndustry(`${a.company_name} ${a.job_description} ${a.vacancy_title}`)?.name.toLowerCase() === want,
    );
  }
  if (opts.company) {
    const want = opts.company.trim().toLowerCase();
    inPeriod = inPeriod.filter((a) => a.company_name.trim().toLowerCase() === want);
  }
  const rejected = inPeriod.filter((a) => a.status === "rejected");
  return {
    period: opts.period,
    ...(win.fromDay !== null ? { fromDay: win.fromDay } : {}),
    toDay: win.toDay,
    ...(opts.industry ? { industry: opts.industry } : {}),
    ...(opts.roleFamily ? { roleFamily: opts.roleFamily } : {}),
    ...(opts.company ? { company: opts.company } : {}),
    applicationIds: inPeriod.map((a) => a.id).filter(Boolean),
    rejectionIds: rejected.map((a) => a.id).filter(Boolean),
    source: opts.source,
    setAt: now,
  };
}

/** Periods other than all history with 0–1 rejections cannot support a pattern. */
export function scopeHasThinRejectionData(scope: AnswerScope): boolean {
  return scope.period !== "all history" && scope.rejectionIds.length <= 1;
}

export function scopePeriodLabel(scope: AnswerScope): string {
  if (scope.period === "last week") return "Last week";
  if (scope.period === "last 30 days") return "Last 30 days";
  return "All history";
}

export function scopeSentLabel(scope: AnswerScope, now = Date.now()): string {
  return periodWindow(scope.period, now).sentLabel;
}

/** Focus still carries a usable scope (same window as follow-ups). */
export function isAnswerScopeFresh(turnsSinceFocus: number | null | undefined): boolean {
  return (turnsSinceFocus ?? 99) <= 3;
}

export function parsePeriodFromText(text: string): ReviewPeriod | null {
  return normalizeReviewPeriod(text) ||
    (/\ball history\b/i.test(text) ? "all history" :
      /\b(?:last|past) 30 days\b/i.test(text) ? "last 30 days" :
        /\blast week\b/i.test(text) ? "last week" : null);
}

export function appsInScope(apps: Application[], scope: AnswerScope): Application[] {
  const ids = new Set(scope.applicationIds);
  if (!ids.size) return [];
  return apps.filter((a) => ids.has(a.id));
}

export function rejectedInScope(apps: Application[], scope: AnswerScope): Application[] {
  const ids = new Set(scope.rejectionIds);
  return apps.filter((a) => a.status === "rejected" && ids.has(a.id));
}
