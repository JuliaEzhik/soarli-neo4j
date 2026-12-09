/**
 * Shared applied-date period window for rejection review (tracker + graph).
 * Periods select by the date the application was sent, not the rejection date.
 */
import type { Application } from "./tracker.ts";

export type ReviewPeriod = "all history" | "last 30 days" | "last week";

const DAY_MS = 86_400_000;

/** UTC calendar day index (legacy helper; prefer calendarDay for period windows). */
export function utcDay(ms: number): number {
  return Math.floor(ms / DAY_MS);
}

/**
 * Device-local calendar day (or an explicit IANA zone). An application at 00:30 local
 * counts on that local date, not the previous UTC day.
 */
export function calendarDay(ms: number, timeZone?: string): number {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date(ms));
    const y = Number(parts.find((p) => p.type === "year")?.value);
    const m = Number(parts.find((p) => p.type === "month")?.value);
    const d = Number(parts.find((p) => p.type === "day")?.value);
    if (Number.isFinite(y) && Number.isFinite(m) && Number.isFinite(d)) {
      return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
    }
  } catch {
    /* fall through */
  }
  return utcDay(ms);
}

export function finiteNumber(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n);
}

/** Same applied-date rule as rejectionReport: appliedAt → applied_on → first applied status change. */
export function applicationAppliedDay(app: Application, timeZone?: string): number | null {
  if (finiteNumber(app.appliedAt)) return calendarDay(app.appliedAt, timeZone);
  for (const iso of [app.applied_on, app.status_history?.find((e) => e.to_status === "applied")?.changed_at]) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (finiteNumber(ms)) return calendarDay(ms, timeZone);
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

function dateLabel(day: number, timeZone = "UTC"): string {
  return new Date(day * DAY_MS).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone,
  });
}

export function periodWindow(period: ReviewPeriod, now = Date.now(), timeZone?: string): PeriodWindow {
  const tz = timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const toDay = calendarDay(now, tz);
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
    sentLabel: `applications sent ${dateLabel(fromDay, tz)}–${dateLabel(toDay, tz)}`,
    lengthDays,
  };
}

/** Undated applications count only in "All history". */
export function dayInPeriod(day: number | null, period: ReviewPeriod, now = Date.now(), timeZone?: string): boolean {
  const w = periodWindow(period, now, timeZone);
  if (day === null) return period === "all history";
  if (day > w.toDay) return false;
  if (w.fromDay === null) return true;
  return day >= w.fromDay && day <= w.toDay;
}

export function filterApplicationsByPeriod(
  apps: Application[],
  period: ReviewPeriod,
  now = Date.now(),
  timeZone?: string,
): { inPeriod: Application[]; undatedExcluded: number } {
  let undatedExcluded = 0;
  const inPeriod = apps.filter((app) => {
    if (app.status === "pre_applied") return false;
    const day = applicationAppliedDay(app, timeZone);
    if (day === null && period !== "all history") {
      undatedExcluded += 1;
      return false;
    }
    return dayInPeriod(day, period, now, timeZone);
  });
  return { inPeriod, undatedExcluded };
}

/** Future scheduling — never a review-period switch ("interview moved to next month"). */
const NEXT_PERIOD = /\bnext\s+(?:week|month)\b|\bnächste[rn]?\s+(?:woche|monat)\b/i;

/**
 * Single period parser for review chips, AnswerScope, follow-ups and Learning Coach.
 * Maps week → "last week", month → "last 30 days". Answers still say "Last 30 days".
 * Strict: "everything"/"alles" only as explicit all-history phrases; never "next week/month".
 */
export function parsePeriod(text: string | null | undefined): ReviewPeriod | null {
  if (!text?.trim()) return null;
  const t = text.trim().toLowerCase();
  if (NEXT_PERIOD.test(t)) return null;

  // All history / overall (EN + DE) — "everything"/"alles" only in dedicated phrases.
  if (
    /\b(?:all history|all time|entire history|overall|in total)\b/.test(t) ||
    /\b(?:insgesamt|gesamt)\b/.test(t) ||
    /^(?:and\s+)?everything\??$/.test(t) ||
    /\balles zusammen\b/.test(t) ||
    /^(?:and\s+)?overall\??$/.test(t)
  ) {
    return "all history";
  }

  // Month / 30 days (EN + DE) — not "next month".
  if (
    /\b(?:(?:last|past|this|the)\s+)?(?:30\s*days|month)\b/.test(t) ||
    /\b(?:diesen|letzten|letzter|im letzten)\s+monat\b/.test(t) ||
    /\b30\s*tage\b/.test(t)
  ) {
    return "last 30 days";
  }

  // Week / 7 days (EN + DE) — not "next week".
  if (
    /\b(?:(?:last|past|this|the)\s+)?(?:week|7\s*days)\b/.test(t) ||
    /\b(?:diese|dieser|diese[rn]?|letzte[rn]?)\s+woche\b/.test(t) ||
    /\b7\s*tage\b/.test(t)
  ) {
    return "last week";
  }

  return null;
}

const PERIOD_ONLY =
  /^(?:(?:last|past|this|the)\s+)?(?:week|month|30\s*days|7\s*days|last week|last 30 days|all history|all time|entire history|overall|everything|insgesamt|gesamt|alles zusammen|diese(?:r|n)?\s+woche|letzte(?:r|n)?\s+woche|diese(?:n)?\s+monat|im letzten monat|diesen monat)\??[.!]*$/i;

const ELLIPTICAL_PREFIX = /^(?:and|what about|how about|und(?:\s+wie|\s+für|\s+im)?)\b/i;

/** Verbs/intents that mean a new topic, not a period switch on the last review. */
const PERIOD_FOLLOWUP_INTENT =
  /\b(?:applied|interview|moved|reschedule|offer|write|draft|show me .{0,24}applications?|gut\b|focus on|looking for|jobs?\b|roles?\b|cover letter|cv tip)\b/i;

/**
 * True when the utterance is only switching the review/learning period
 * (elliptical "and this month?" or a bare period phrase), not a normal message
 * that happens to contain "week"/"month"/"everything".
 */
export function isPeriodFollowUp(text: string | null | undefined): boolean {
  if (!text?.trim()) return false;
  const raw = text.trim();
  if (NEXT_PERIOD.test(raw)) return false;
  if (PERIOD_FOLLOWUP_INTENT.test(raw) && !ELLIPTICAL_PREFIX.test(raw)) return false;

  const period = parsePeriod(raw);
  if (!period) return false;

  if (PERIOD_ONLY.test(raw)) return true;
  if (/\buse all history\b|\bstay with\b|\b(?:for )?tips\b/i.test(raw) && !PERIOD_FOLLOWUP_INTENT.test(raw)) {
    return true;
  }

  const words = raw.replace(/[?.!,]/g, "").trim().split(/\s+/).filter(Boolean);
  if (ELLIPTICAL_PREFIX.test(raw) && words.length <= 8 && !PERIOD_FOLLOWUP_INTENT.test(raw)) {
    return true;
  }
  return false;
}

/** Exact chip / title labels ("Last week", "All history"). Prefer parsePeriod for free text. */
export function normalizeReviewPeriod(raw: string | null | undefined): ReviewPeriod | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase();
  if (/^(all history|all time|entire history)$/.test(t)) return "all history";
  if (/^(last|past) 30 days$/.test(t)) return "last 30 days";
  if (/^(last week|(last|past) 7 days)$/.test(t)) return "last week";
  return parsePeriod(raw);
}
