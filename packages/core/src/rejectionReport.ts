/**
 * Period-scoped rejection review: one answer from applications sent in the chosen window.
 * Themes and evidence levels are recomputed inside the period (never all-history Insight nodes).
 */
import { skillDisplayName } from "./agents/learningPlan.ts";
import {
  classifyRejectionStage,
  collectApplicationNotes,
  REJECTION_STAGE_SHORT,
} from "./agents/rejectionStage.ts";
import type { ComputedInsight } from "./graph/insights.ts";
import { stageLabel } from "./graph/stages.ts";
import {
  applicationAppliedDay,
  periodWindow,
  utcDay,
  type ReviewPeriod,
} from "./period.ts";
import { computePeriodInsightsFromApplications } from "./periodEvidence.ts";
import type { Application } from "./tracker.ts";

type Period = ReviewPeriod;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const applicationDay = applicationAppliedDay;
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export function savedApplicationFit(app: Application): number | null {
  const c = app.card;
  if (!c || c.hasFit === false || !finite(c.matchScore) || c.matchScore < 0 || c.matchScore > 100) return null;
  return c.hasFit || c.matchScore > 0 ? c.matchScore : null;
}

const completedSteps = (app: Application) =>
  (app.interview_steps ?? []).filter(s => s.status === "complete" || s.status === "passed" || s.status === "failed");
const progressStatus = (s: string | null) => s === "interviewing" || s === "offer";
export function reachedInterviewOrOffer(app: Application): boolean {
  return progressStatus(app.status) || completedSteps(app).length > 0 ||
    (app.status_history ?? []).some(e => progressStatus(e.to_status) || progressStatus(e.from_status));
}

function isOpen(app: Application): boolean {
  return app.status === "applied" || app.status === "interviewing" || app.status === "pre_applied";
}

function jobPostedAt(app: Application): number | null {
  const c = app.card;
  if (!c) return null;
  if (finite(c.publishedAt)) return c.publishedAt;
  return finite(c.postedAt) ? c.postedAt : null;
}

function lags(apps: Application[]) {
  return apps.flatMap(app => {
    const applied = applicationDay(app), posted = jobPostedAt(app);
    if (applied === null || posted === null || (finite(app.appliedAt) && app.appliedAt < posted)) return [];
    const lag = applied - utcDay(posted);
    return lag >= 0 ? [{ days: lag, hours: finite(app.appliedAt) ? (app.appliedAt - posted) / 3_600_000 : null }] : [];
  });
}

function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const mid = Math.floor(values.length / 2);
  return values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2;
}

function timingLine(loss: Application[], progress: Application[]): string | null {
  const a = lags(loss), b = lags(progress);
  if (!a.length && !b.length) return null;
  const exact = [...a, ...b].every(x => x.hours !== null);
  const typical = (group: typeof a) => Math.round(median(group.map(x => exact ? x.hours! : x.days)) * 10) / 10;
  const label = (group: typeof a) => count(typical(group), exact ? "hour" : "day");
  const subject = (n: number) => n === 1 ? "you applied" : "the median was";
  if (!a.length) return `For ${count(b.length, "application")} that reached an interview or offer, ${subject(b.length)} ${label(b)} after posting.`;
  if (!b.length) return `For ${count(a.length, "rejection")} with saved dates, ${subject(a.length)} ${label(a)} after posting.`;
  if (label(a) === label(b)) {
    return `Where dates were saved, timing was similar: a median of ${label(a)} after posting for both rejections and applications that reached an interview or offer.`;
  }
  return `For ${count(a.length, "rejection")} with saved dates, ${subject(a.length)} ${label(a)} after posting; for ${count(b.length, "application")} that reached an interview or offer, it was ${label(b)}.`;
}

function dimKind(dimension: ComputedInsight["dimension"]): string {
  if (dimension === "roleFamily") return "type of role";
  if (dimension === "industry") return "industry";
  if (dimension === "stage") return "hiring stage";
  if (dimension === "topic") return "topic";
  if (dimension === "gap") return "skill gap";
  return dimension;
}

function levelLabel(level: string): string {
  if (level === "pattern") return "Pattern";
  if (level === "possible_pattern") return "Possible pattern";
  return "Observation";
}


/** Display label for themes — catalogue skills keep their casing (dbt, SQL), never **DBT**. */
function insightDisplayName(insight: ComputedInsight): string {
  if (insight.dimension === "stage") return stageLabel(insight.label);
  if (insight.dimension === "gap") return skillDisplayName(insight.label);
  return insight.label;
}

function formatTheme(insight: ComputedInsight, rejectionTotal: number): string {
  const name = insightDisplayName(insight);
  return `**${name}** (${dimKind(insight.dimension)}) · ${levelLabel(insight.level)} · ${insight.evidenceCount} of ${rejectionTotal} rejections`;
}

function periodSpoken(period: Period): string {
  if (period === "last week") return "last week";
  if (period === "last 30 days") return "the last 30 days";
  return "across all your applications";
}

function shortPeriod(period: Period): string {
  if (period === "last week") return "this week";
  if (period === "last 30 days") return "this month";
  return "overall";
}

function quoteNotes(app: Application): string | null {
  const chunks = collectApplicationNotes(app).filter((n) => n.text.trim());
  if (!chunks.length) return null;
  const chunk = chunks[0]!;
  const raw = chunk.text.trim();
  const clipped = raw.length > 150 ? `${raw.slice(0, 150)}…` : raw;
  const company = app.company_name?.trim() || "Application";
  const round =
    chunk.source === "step_interview" || chunk.source === "step_personal"
      ? chunk.label.replace(/\s*·\s*(personal|interview) notes$/i, "").trim() ||
        REJECTION_STAGE_SHORT[classifyRejectionStage(app)]
      : REJECTION_STAGE_SHORT[classifyRejectionStage(app)];
  return `${company} — ${round} note: “${clipped}”`;
}

function observationDetail(app: Application): string {
  const company = app.company_name?.trim() || "Unknown company";
  const role = app.vacancy_title?.trim() || "role";
  const stage = classifyRejectionStage(app);
  const stageBit = stage === "cv_screen"
    ? "stopped before any interview was recorded (CV screening)"
    : `stopped after ${REJECTION_STAGE_SHORT[stage]}`;
  const score = savedApplicationFit(app);
  const scoreBit = score === null ? "No fit score saved" : `Fit score ${Math.round(score)}%`;
  const notes = quoteNotes(app);
  const evidence = notes ? `${scoreBit}. ${notes}` : `${scoreBit}. No notes saved`;
  return `**${company}** — ${role}: ${stageBit}. ${evidence}. Observation · 1 rejection.`;
}

function sortInsights(insights: ComputedInsight[]): ComputedInsight[] {
  const rank = (l: string) => (l === "pattern" ? 0 : l === "possible_pattern" ? 1 : 2);
  return [...insights].sort((a, b) => rank(a.level) - rank(b.level) || b.evidenceCount - a.evidenceCount);
}

function nextStepFromEvidence(insights: ComputedInsight[], rejected: Application[], progress: Application[]): string {
  const patterns = insights.filter(i => i.level === "pattern");
  const possible = insights.filter(i => i.level === "possible_pattern");
  if (patterns.length) {
    const gap = patterns.find((i) => i.dimension === "gap");
    if (gap) {
      return `Start with **${insightDisplayName(gap)}** (skill gap · ${gap.evidenceCount} of ${rejected.length || gap.evidenceCount}). Ask “what should I learn next?” for concrete resources.`;
    }
    const roleOrIndustry = patterns.find((i) => i.dimension === "roleFamily" || i.dimension === "industry");
    if (roleOrIndustry) {
      const kind = roleOrIndustry.dimension === "roleFamily" ? "roles" : "industries";
      return `Most rejections were ${insightDisplayName(roleOrIndustry)} ${kind} (${roleOrIndustry.evidenceCount} of ${rejected.length || roleOrIndustry.evidenceCount}). Ask “what should I learn next?” for concrete resources.`;
    }
    const top = patterns.find((i) => i.dimension !== "stage") ?? null;
    if (top) {
      return `Start with **${insightDisplayName(top)}** (${dimKind(top.dimension)} · ${top.evidenceCount} of ${rejected.length || top.evidenceCount}). Ask “what should I learn next?” for concrete resources.`;
    }
    const stageName = stageLabel(patterns[0]!.label);
    return `Most of these stopped at ${stageName}, so matching your CV to the posting is the first thing to fix. Ask “what should I learn next?” for concrete resources.`;
  }
  if (possible.length) {
    const top = possible.find((i) => i.dimension !== "stage") ?? possible[0]!;
    if (top.dimension === "stage" && possible.every((i) => i.dimension === "stage")) {
      const stageName = stageLabel(top.label);
      return `Most of these stopped at ${stageName}, so matching your CV to the posting is the first thing to fix. Add interview notes so a clearer skill pattern can form.`;
    }
    if (top.dimension === "roleFamily" || top.dimension === "industry") {
      const kind = top.dimension === "roleFamily" ? "roles" : "industries";
      return `Most rejections were ${insightDisplayName(top)} ${kind} — it showed up twice. Add interview notes so a clearer pattern can form.`;
    }
    return `Keep an eye on **${insightDisplayName(top)}** (${dimKind(top.dimension)}) — it showed up twice. Add interview notes so a clearer pattern can form.`;
  }
  if (progress.length) {
    return `You already have progress on other applications — keep tracking rejections and notes so shared themes can show up.`;
  }
  if (rejected.length <= 1) {
    return `To get a clearer picture, add a note if you heard anything back, and keep tracking. With 2–3 rejections in the same stage or area I can start to see what repeats.`;
  }
  return `Keep logging stages and short interview notes. When the same theme shows up 2–3 times, I can name it with a count.`;
}

function allHistoryContextLine(apps: Application[], now: number): string | null {
  const all = computePeriodInsightsFromApplications("local", apps, "all history", now);
  if (all.rejectedInPeriod.length < 2) return null;
  const patterns = sortInsights(all.insights).filter(i => i.level === "pattern");
  if (!patterns.length) return null;
  // Prefer industry / role / gap themes over stage for the optional context line.
  const top = patterns.find(i => i.dimension !== "stage") ?? patterns[0];
  const n = all.rejectedInPeriod.length;
  return `For context, across all your applications (${n} rejections): ${formatTheme(top, n)}. This is not a result for the period above.`;
}

/** One period answer: applications sent in the window only; levels recomputed inside that subset. */
export function rejectionReport(apps: Application[], period: Period, now = Date.now()): string {
  const win = periodWindow(period, now);
  const { insights, inPeriodApps, undatedExcluded, rejectedInPeriod } =
    computePeriodInsightsFromApplications("local", apps, period, now);
  const rejected = rejectedInPeriod;
  const progress = inPeriodApps.filter(a => a.status !== "rejected" && reachedInterviewOrOffer(a));
  const open = inPeriodApps.filter(isOpen);
  const offers = inPeriodApps.filter(a => a.status === "offer");
  const sorted = sortInsights(insights);
  const patterns = sorted.filter(i => i.level === "pattern");
  const possible = sorted.filter(i => i.level === "possible_pattern");
  const observations = sorted.filter(i => i.level === "observation");

  const header = period === "all history"
    ? `**${win.title}**`
    : `**${win.title}** · ${win.sentLabel}`;

  const parts: string[] = [header, ""];

  const sentBits: string[] = [];
  sentBits.push(`${count(rejected.length, "rejection")}`);
  if (progress.length || offers.length) {
    const reached = progress.length;
    if (reached) sentBits.push(`${reached} reached interview/offer`);
  }
  if (open.length) sentBits.push(`${open.length} still open`);
  const sentIntro = period === "all history"
    ? `Across your tracker: ${sentBits.join(", ")}.`
    : `You sent **${inPeriodApps.length}** ${inPeriodApps.length === 1 ? "application" : "applications"} in this period: ${sentBits.join(", ")}.`;
  parts.push(sentIntro);

  if (undatedExcluded > 0 && period !== "all history") {
    parts.push(`${undatedExcluded} undated ${undatedExcluded === 1 ? "application was" : "applications were"} left out of this period (they only count in All history).`);
  }

  parts.push("");

  if (!rejected.length) {
    const openLine = open.length
      ? ` ${count(open.length, "application")} ${open.length === 1 ? "is" : "are"} still open.`
      : "";
    parts.push(`No rejections among the applications you sent ${periodSpoken(period)}${period !== "all history" ? ` (${win.sentLabel.replace(/^applications sent /, "")})` : ""}.${openLine}`);
    if (period !== "all history") {
      const ctx = allHistoryContextLine(apps, now);
      if (ctx) {
        parts.push("");
        parts.push(ctx);
      }
    }
    return parts.join("\n").trim();
  }

  if (rejected.length === 1) {
    parts.push(`**Only 1 rejection ${shortPeriod(period)}, so I can't tell yet what the problem was.** Here's what I know about it:`);
    parts.push(`- ${observationDetail(rejected[0])}`);
    parts.push("");
    parts.push(nextStepFromEvidence(sorted, rejected, progress));
    if (period !== "all history") {
      const ctx = allHistoryContextLine(apps, now);
      if (ctx) {
        parts.push("");
        parts.push(ctx);
      }
    }
    return parts.join("\n").trim();
  }

  // 2+ rejections
  const shared = [...patterns, ...possible];
  if (!shared.length && !observations.length) {
    parts.push(`Your ${rejected.length} rejections ${periodSpoken(period)} stopped at different stages / were in different areas, so no common problem shows up yet.`);
    parts.push("");
    for (const app of rejected.slice(0, 5)) {
      parts.push(`- ${observationDetail(app)}`);
    }
    parts.push("");
    parts.push(nextStepFromEvidence(sorted, rejected, progress));
  } else if (!shared.length) {
    parts.push(`**What the rejections show** (${rejected.length} in this period):`);
    for (const i of observations.slice(0, 6)) {
      parts.push(`- ${formatTheme(i, rejected.length)}`);
    }
    for (const app of rejected.slice(0, 3)) {
      parts.push(`- ${observationDetail(app)}`);
    }
    parts.push("");
    parts.push(`Your ${rejected.length} rejections don't share a repeated theme yet beyond single observations.`);
    parts.push("");
    parts.push(nextStepFromEvidence(sorted, rejected, progress));
  } else {
    parts.push(`**What the rejections show** (${rejected.length} in this period):`);
    if (patterns.length) {
      parts.push("Clearest themes:");
      for (const i of patterns.slice(0, 5)) parts.push(`- ${formatTheme(i, rejected.length)}`);
    }
    if (possible.length) {
      parts.push("Early signals:");
      for (const i of possible.slice(0, 4)) parts.push(`- ${formatTheme(i, rejected.length)}`);
    }
    if (observations.length && rejected.length <= 4) {
      for (const i of observations.slice(0, 3)) parts.push(`- ${formatTheme(i, rejected.length)}`);
    }
    const noted = rejected.map(quoteNotes).find(Boolean);
    if (noted) parts.push(`- ${noted}`);
    parts.push("");
    parts.push(nextStepFromEvidence(sorted, rejected, progress));
  }

  const timing = timingLine(rejected, progress);
  if (timing) {
    parts.push("");
    parts.push(timing);
  }

  return parts.join("\n").trim();
}
