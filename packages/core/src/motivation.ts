/**
 * Daily pep talk, carried over from the Telegram bot:
 * after 9pm with no application → a gender-aware gentle nudge;
 * after applying → a day overview + glow-up joke (Gemini Nano on-device, with a fallback jar).
 */
import { todayIso } from "./text.ts";
import type { Application } from "./tracker.ts";
import type { Gender } from "./types.ts";

export interface DailyStats {
  today: number;
  week: number;
  /** Consecutive days with at least one application, ending today (or yesterday if today has none yet). */
  streak: number;
  total: number;
  interviewing: number;
  offers: number;
}

export interface DayLine {
  company: string;
  title: string;
  reason?: string;
}

export interface DayOverviewInput {
  sentToday: number;
  applied: DayLine[];
  dismissed: DayLine[];
  totalApplied: number;
  joke?: string | null;
}

function isoDaysAgo(now: Date, days: number): string {
  const d = new Date(now);
  d.setDate(d.getDate() - days);
  return todayIso(d);
}

export function dailyStats(apps: Application[], now = new Date()): DailyStats {
  const perDay = new Map<string, number>();
  for (const a of apps) {
    if (!a.applied_on) continue;
    const day = a.applied_on.slice(0, 10);
    perDay.set(day, (perDay.get(day) ?? 0) + 1);
  }
  const count = (daysAgo: number) => perDay.get(isoDaysAgo(now, daysAgo)) ?? 0;

  let week = 0;
  for (let i = 0; i < 7; i++) week += count(i);

  let streak = 0;
  for (let i = count(0) ? 0 : 1; count(i) > 0; i++) streak++;

  return {
    today: count(0),
    week,
    streak,
    total: apps.filter((a) => a.applied_on).length,
    interviewing: apps.filter((a) => a.status === "interviewing").length,
    offers: apps.filter((a) => a.status === "offer").length,
  };
}

/** Gentle nudge / day overview only after this local hour (inclusive). */
export const EVENING_HOUR = 21;

export function isEvening(now = new Date(), hour = EVENING_HOUR): boolean {
  return now.getHours() >= hour;
}

const NUDGES: Record<Gender, readonly string[]> = {
  woman: [
    "My dear lovely queen, please take care: you need a job, so you need to apply to at least one position today. You can do it now ❤️",
    "My dear lovely queen, the job won't apply to itself. One application tonight, then you can rest ❤️",
    "My dear lovely queen, one application today keeps the dream on schedule. You've got this ❤️",
  ],
  man: [
    "My dear king, please take care: you need a job, so you need to apply to at least one position today. You can do it now ❤️",
    "My dear king, the job won't apply to itself. One application tonight, then you can rest ❤️",
    "My dear king, one application today keeps the dream on schedule. You've got this ❤️",
  ],
  nonbinary: [
    "Hey love, please take care: you need a job, so you need to apply to at least one position today. You can do it now ❤️",
    "Hey love, the job won't apply to itself. One application tonight, then you can rest ❤️",
    "Hey love, one application today keeps the dream on schedule. You've got this ❤️",
  ],
  unspecified: [
    "Hey, please take care: you need a job, so you need to apply to at least one position today. You can do it now ❤️",
    "Hey, the job won't apply to itself. One application tonight, then you can rest ❤️",
    "Hey, one application today keeps the dream on schedule. You've got this ❤️",
  ],
};

export const JOKES = [
  "The pumpkin made it from pig food to the latte, and so can you.",
  "Avocados used to be plain green fruit. Now they have their own toast and a fan club. Your turn.",
  "A potato went from the dirt to the fanciest fries in Berlin. Imagine what your CV can do.",
  "Kale was a garnish for decades, then it got a PR team. You already have one: you.",
  "Coffee beans get roasted and come out more popular. Recruiters, take note.",
  "Cinderella had one shoe and a deadline. You have applications and a plan.",
  "Even sourdough needed a few days and some patience before everyone wanted a slice.",
  "Oat milk went from horse breakfast to café royalty — and you can too.",
];

/** Stable for a given day and count, so the joke doesn't flicker between renders. */
export function pickDaily<T>(items: readonly T[], now = new Date(), salt = 0): T {
  const day = Math.floor(new Date(todayIso(now)).getTime() / 86_400_000);
  return items[Math.abs(day + salt) % items.length];
}

/** Evening-only nudge when nothing was sent today. */
export function nudgeFor(stats: DailyStats, gender: Gender = "unspecified", now = new Date()): string | null {
  if (stats.today > 0 || !isEvening(now)) return null;
  return pickDaily(NUDGES[gender] ?? NUDGES.unspecified, now);
}

function line(item: DayLine): string {
  const base = `· ${item.company || "Unknown"} · ${item.title || "Untitled"}`;
  return item.reason ? `${base} — ${item.reason}` : base;
}

/** Telegram-style day wrap-up. */
export function buildDayOverview(input: DayOverviewInput): string {
  const applied = input.applied;
  const dismissed = input.dismissed;
  const parts = [
    `What a day 💛 I sent you ${input.sentToday} job${input.sentToday === 1 ? "" : "s"} today, and you applied to ${applied.length} of them.`,
  ];

  if (applied.length) {
    parts.push("", "You applied to:", ...applied.map(line));
  } else {
    parts.push("", "You haven't marked any applications yet today.");
  }

  if (dismissed.length) {
    parts.push("", `Not for me (${dismissed.length}):`, ...dismissed.map(line));
  }

  parts.push("", `All-time total: ${input.totalApplied} application${input.totalApplied === 1 ? "" : "s"}.${applied.length ? " Beautiful work today ❤️" : ""}`);

  if (input.joke) parts.push("", input.joke);

  return parts.join("\n");
}

export function applicationsToday(apps: Application[], now = new Date()): DayLine[] {
  const day = todayIso(now);
  return apps
    .filter((a) => a.applied_on?.slice(0, 10) === day)
    .map((a) => ({ company: a.company_name, title: a.vacancy_title }));
}

export function dismissalsToday(
  dismissals: Array<{ company?: string; title: string; reason: string; at: number }>,
  now = new Date(),
): DayLine[] {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return dismissals
    .filter((d) => d.at >= start)
    .map((d) => ({ company: d.company || "Unknown", title: d.title, reason: d.reason || undefined }));
}

/** No personal data: only today's application count goes into the prompt. */
export function jokePrompt(stats: DailyStats, avoid: string[] = []): string {
  return [
    `Write one short, warm, funny line (max 28 words) to cheer up a job seeker who sent ${stats.today} job application${stats.today === 1 ? "" : "s"} today.`,
    "Use an underdog glow-up comparison: a humble food, plant or animal that became famous or fancy.",
    'Example of the style: "The pumpkin made it from pig food to the latte, and so can you."',
    avoid.length ? `Don't reuse these: ${avoid.map((a) => `"${a}"`).join(" ")}` : "",
    "Reply with the line only: no quotes, no names. A heart emoji at the end is fine.",
  ]
    .filter(Boolean)
    .join("\n");
}

export function cleanJoke(text: string): string {
  return text
    .trim()
    .split("\n")[0]
    .replace(/^["“'\s]+|["”'\s]+$/g, "")
    .slice(0, 220);
}
