import { inferIndustry } from "./graph/taxonomy.ts";
import { normalizeSkill } from "./skills.ts";
import type { Application } from "./tracker.ts";

type Period = "all history" | "last 30 days" | "last week";
const DAY = 86_400_000;
const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const utcDay = (ms: number) => Math.floor(ms / DAY);

function applicationDay(app: Application): number | null {
  if (finite(app.appliedAt)) return utcDay(app.appliedAt);
  // applied_on has day precision. Do not use last edit or import time as a proxy.
  for (const iso of [app.applied_on, app.status_history?.find(e => e.to_status === "applied")?.changed_at]) {
    if (!iso) continue;
    const ms = Date.parse(iso);
    if (finite(ms)) return utcDay(ms);
  }
  return null;
}

function fit(app: Application): number | null {
  const c = app.card;
  if (!c || c.hasFit === false || !finite(c.matchScore) || c.matchScore < 0 || c.matchScore > 100) return null;
  return c.hasFit || c.matchScore > 0 ? c.matchScore : null;
}

function skills(app: Application, kind: "matched" | "missing"): string[] {
  const c = app.card;
  if (!c || c.hasFit === false) return [];
  const structured = kind === "matched" ? c.matchedSkills : c.missingSkills;
  if (structured) return structured.map(normalizeSkill);
  // Recognize older card templates only; a requirement or a CV tip is not a match/gap.
  if (kind === "matched") {
    const text = c.summary?.match(/\b(?:[\w-]+ track|Profile) fits: (.+?)\.(?:\s|$)/i)?.[1];
    return text ? text.split(",").map(normalizeSkill) : [];
  }
  const text = c.missing?.trim() ?? "";
  const list = text.match(/^(.+) not shown on CV\.?$/i)?.[1];
  if (list) return list.split(",").map(normalizeSkill);
  return text.split(";").flatMap(s => {
    const marked = s.trim().match(/^(.+?)\s*\((?:required|nice to have)\)\.?$/i);
    return marked ? [normalizeSkill(marked[1])] : [];
  });
}

/** Count distinct applications, not repetitions within one snapshot. */
function top(apps: Application[], labels: (app: Application) => string[], minimum = 1) {
  const counts = new Map<string, { name: string; n: number }>();
  for (const app of apps) {
    const seen = new Set<string>();
    for (const raw of labels(app)) {
      const name = raw.trim().replace(/\s+/g, " ");
      const key = name.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const row = counts.get(key) ?? { name, n: 0 };
      row.n++;
      counts.set(key, row);
    }
  }
  return [...counts.values()].filter(x => x.n >= minimum)
    .sort((a, b) => b.n - a.n || a.name.localeCompare(b.name))
    .slice(0, 3);
}

const join = (items: string[]) => new Intl.ListFormat("en", { type: "conjunction" }).format(items);
const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;
const completedSteps = (app: Application) =>
  (app.interview_steps ?? []).filter(s => s.status === "complete" || s.status === "passed" || s.status === "failed");
const progressStatus = (s: string | null) => s === "interviewing" || s === "offer";
function progressed(app: Application): boolean {
  return progressStatus(app.status) || completedSteps(app).length > 0 ||
    (app.status_history ?? []).some(e => progressStatus(e.to_status) || progressStatus(e.from_status));
}

function stage(app: Application): string[] {
  const steps = completedSteps(app).sort((a, b) => a.sort_order - b.sort_order);
  const last = steps.filter(s => s.status === "failed").at(-1) ?? steps.at(-1);
  return [last?.short_name?.trim() || last?.title?.trim() ||
    (progressed(app) ? "interview/offer recorded" : "no interview recorded")];
}

function industry(app: Application): string[] {
  const hint = inferIndustry(`${app.company_name} ${app.job_description}`);
  return hint ? [hint.name] : [];
}

/** Prefer verified publication time; otherwise the posted time frozen on the application card. */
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
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

function timingContrast(loss: Application[], progress: Application[], highLoss: boolean, highProgress: boolean): string {
  const a = lags(loss), b = lags(progress);
  if (!a.length && !b.length) return "There aren’t enough saved dates to tell how soon you applied after posting.";
  const exact = [...a, ...b].every(x => x.hours !== null);
  const typical = (group: typeof a) => Math.round(median(group.map(x => exact ? x.hours! : x.days)) * 10) / 10;
  const label = (group: typeof a) => count(typical(group), exact ? "hour" : "day");
  const lossGroup = count(a.length, `${highLoss ? "high-fit " : ""}rejection`);
  const progressGroup = `${count(b.length, `${highProgress ? "high-fit " : ""}application`)} that reached an interview or offer`;
  const subject = (n: number) => n === 1 ? "you applied" : "the median was";
  if (!a.length) return `For ${progressGroup}, ${subject(b.length)} ${label(b)} after posting.`;
  if (b.length && label(a) === label(b))
    return `Where dates were saved, the timing was similar: a median of ${label(a)} after posting for both the ${lossGroup} and the ${progressGroup}.`;
  const first = `For ${lossGroup} with saved dates, ${subject(a.length)} ${label(a)} after posting`;
  if (!b.length) return `${first}. There’s no comparable interview or offer timing yet.`;
  const experiment = highLoss && highProgress && typical(a) > typical(b)
    ? " Try acting on strong matches sooner and see whether that pattern holds; the dates alone don’t tell us why you were rejected."
    : "";
  return `${first}; for ${progressGroup}, it was ${label(b)}.${experiment}`;
}

function section(title: string, bullets: string[]): string[] {
  if (!bullets.length) return [];
  return [`## ${title}`, ...bullets.map(b => `- ${b}`)];
}

/** Periods select application dates, not rejection dates, for both outcome groups. */
export function rejectionReport(apps: Application[], period: Period, now = Date.now()): string {
  const today = utcDay(now);
  const length = period === "last week" ? 7 : 30;
  const selected = apps.filter(app => {
    if (app.status === "pre_applied") return false;
    const day = applicationDay(app);
    return day === null ? period === "all history" : day <= today && (period === "all history" || day > today - length);
  });
  const rejected = selected.filter(a => a.status === "rejected");
  const dateLabel = (day: number) => new Date(day * DAY).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const window = period === "all history" ? "in your tracker" :
    `among applications sent ${dateLabel(today - length + 1)}–${dateLabel(today)}`;
  if (!rejected.length) return `There are no rejections to review ${window}.`;

  const low = rejected.filter(a => (fit(a) ?? 100) < 40);
  const eligible = rejected.filter(a => (fit(a) ?? 100) >= 40);
  const high = eligible.filter(a => (fit(a) ?? 0) >= 80);
  const otherScores = eligible.map(fit).filter(finite);
  const avg = (scores: number[]) => `${Math.round(scores.reduce((a, b) => a + b, 0) / scores.length)}%`;
  const unknown = eligible.length - otherScores.length;
  const focus = high.length ? high : eligible;
  const comparison = selected.filter(a => a.status !== "rejected" && progressed(a));
  const highComparison = comparison.filter(a => (fit(a) ?? 0) >= 80);

  const snapshot: string[] = [`You’ve logged **${count(rejected.length, "rejection")}** ${window}.`];
  if (low.length) {
    snapshot.push(`I’ve set aside **${low.length}** below 40% fit: the average was **${avg(low.map(fit).filter(finite))}**` +
      `${otherScores.length ? `, compared with **${avg(otherScores)}** for the other scored rejections` : ""}.`);
  }
  if (high.length) snapshot.push(`**${high.length}** scored 80% or higher.`);
  if (unknown) snapshot.push(`${count(unknown, "rejection")} ${unknown === 1 ? "has" : "have"} no saved fit score.`);

  const findings: string[] = [];
  const stages = top(focus, stage).map(s => s.name === "no interview recorded" ? `${s.n} with no interview recorded` :
    s.name === "interview/offer recorded" ? `${s.n} with an interview or offer recorded` : `${s.n} with “${s.name}” as the last recorded step`);
  if (stages.length) findings.push(`${high.length ? "For the 80%+ matches" : "Looking at the recorded stages"}: ${join(stages)}.`);
  const highGaps = top(high, a => skills(a, "missing"), 2);
  const gaps = highGaps.length ? highGaps : top(eligible, a => skills(a, "missing"), 2);
  const gap = gaps[0];
  if (gap) {
    const descriptions = gaps.map(g => `**${g.name}** in ${count(g.n, "posting")}`);
    findings.push(`The ${highGaps.length ? "high-fit " : ""}rejected applications had recurring CV gaps: ${join(descriptions)}. If you’ve used ${gap.name}, show how in one bullet.`);
  }
  const feedback = top(eligible, a => completedSteps(a).filter(s => s.status === "failed").map(s => s.interview_notes || s.notes || ""), 2)[0];
  if (feedback) findings.push(`Your notes on ${feedback.n} unsuccessful rounds say: “${feedback.name.slice(0, 150)}${feedback.name.length > 150 ? "…" : ""}”`);
  const lossIndustry = top(eligible, industry)[0];
  if (lossIndustry) findings.push(`**${lossIndustry.name}** appeared in ${count(lossIndustry.n, "rejected posting")}.`);

  const timedHigh = lags(highComparison).length > 0;
  const timedHighLoss = lags(high).length > 0;
  const timing = timingContrast(timedHighLoss ? high : eligible, timedHigh ? highComparison : comparison, timedHighLoss, timedHigh);

  const next: string[] = [];
  const strengths = top(comparison, a => skills(a, "matched"), 2);
  const progressIndustries = top(comparison, industry);
  if (strengths.length) next.push(`Your CV showed **${join(strengths.map(s => s.name))}** repeatedly in applications that reached an interview or offer.`);
  else {
    const example = comparison.find(a => skills(a, "matched").some(s => s.trim()));
    if (example) next.push(`One example: your application to **${example.company_name || "one employer"}** reached an interview or offer with **${join(top([example], a => skills(a, "matched")).map(s => s.name))}** marked as a match.`);
    else if (comparison.length) next.push(`${count(comparison.length, "other application")} reached an interview or offer.`);
    const other = top(focus, a => skills(a, "matched"), 2)[0];
    if (!example && other) next.push(`Keep your **${other.name}** example visible: it matched ${count(other.n, "posting")} even among the rejections.`);
  }
  if (progressIndustries.length) {
    const names = join(progressIndustries.map(i => i.name));
    next.push(`Look for more roles in **${names}**, where you’ve already made progress${strengths.length ? `, and lead with a **${strengths[0].name}** example` : ""}.`);
  } else if (strengths.length) next.push(`Lead with a concrete **${strengths[0].name}** example in your next application.`);
  next.push("Use **90%** as a Soarli target when choosing roles, not an employer cutoff.");

  return [
    "Based on your rejections, here’s what stands out.",
    ...section("Snapshot", snapshot),
    ...section("What stood out", findings),
    ...section("Timing", [timing]),
    ...section("What to do next", next),
  ].join("\n\n");
}
