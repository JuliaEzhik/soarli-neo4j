/**
 * Shared applied-date period window for rejection review (tracker + graph).
 * Periods select by the date the application was sent, not the rejection date.
 */
import type { Application } from "./tracker.ts";

export type ReviewPeriod = "all history" | "last 30 days" | "last week";

const DAY_MS = 86_400_000;

export function utcDay(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

export function finiteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Same applied-date rule as rejectionReport: appliedAt → applied_on → first applied status change. */
export function applicationAppliedDay(app: Application): number | null {
  if (finiteNumber(app.appliedAt)) return utcDay(app.appliedAt);
  for (const iso of [app.applied_on, app.status_history?.find((e) => e.to_status === "applied")?.changed_at]) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (finiteNumber(ms)) return utcDay(ms);
  }
  return null;
}

export interface PeriodWindow {
  /** Inclusive UTC day start; null means all history (no lower bound). */
  fromDay: number | null;
  /** Inclusive UTC day end (today). */
  toDay: number;
  /** Short chip label: "Last week" | "Last 30 days" | "All history". */
  title: string;
  /** e.g. "applications sent Dec 3–Dec 9" or "all applications in your tracker". */
  sentLabel: string;
  /** Days in a bounded window (7 or 30); null for all history. */
  lengthDays: number | null;
}

function dateLabel(day: number): string {
  return new Date(day * DAY_MS).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function periodWindow(period: ReviewPeriod, now = Date.now()): PeriodWindow {
  const toDay = utcDay(now);
  if (period === "all history") {
    return {
      fromDay: null,
      toDay,
      title: "All history",
      sentLabel: "all applications in your tracker",
      lengthDays: null,
    };
  }
  const lengthDays = period === "last week" ? 7 : 30;
  const fromDay = toDay - lengthDays + 1;
  return {
    fromDay,
    toDay,
    title: period === "last week" ? "Last week" : "Last 30 days",
    sentLabel: `applications sent ${dateLabel(fromDay)}–${dateLabel(toDay)}`,
    lengthDays,
  };
}

/** Undated applications count only in "All history". */
export function dayInPeriod(day: number | null, period: ReviewPeriod, now = Date.now()): boolean {
  const w = periodWindow(period, now);
  if (day === null) return period === "all history";
  if (day > w.toDay) return false;
  if (w.fromDay === null) return true;
  return day >= w.fromDay && day <= w.toDay;
}

export function filterApplicationsByPeriod(
  apps: Application[],
  period: ReviewPeriod,
  now = Date.now(),
): { inPeriod: Application[]; undatedExcluded: number } {
  let undatedExcluded = 0;
  const inPeriod = apps.filter((app) => {
    if (app.status === "pre_applied") return false;
    const day = applicationAppliedDay(app);
    if (day === null && period !== "all history") {
      undatedExcluded += 1;
      return false;
    }
    return dayInPeriod(day, period, now);
  });
  return { inPeriod, undatedExcluded };
}

export function normalizeReviewPeriod(raw: string | null | undefined): ReviewPeriod | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (/^(all history|all time|entire history)$/.test(t)) return "all history";
  if (/^(last|past) 30 days$/.test(t)) return "last 30 days";
  if (/^(last week|(last|past) 7 days)$/.test(t)) return "last week";
  return null;
}
