import { RC_DEFAULTS, type RoutingConfig } from "./remoteConfig.ts";
import type { ProfileFacts } from "./types.ts";

/** Mirrors Firebase AI Logic `InferenceMode` keys. */
export type Mode = "PREFER_ON_DEVICE" | "ONLY_ON_DEVICE" | "PREFER_IN_CLOUD" | "ONLY_IN_CLOUD";

export type Task =
  | "parseJD"
  | "fitScore"
  | "dealbreakers"
  | "cvImport"
  | "draftMessage"
  | "companyResearch"
  | "compareJobs"
  | "interviewPrep"
  | "jdQuality"
  | "assistantPlanner"
  | "assistantRecruitingParse"
  | "agentRouter"
  | "interviewInsights"
  | "replyOptimizer"
  | "writerDraft";

/** What a cloud call is allowed to carry. Anything else is refused by `assertCloudSafe`. */
export type CloudInput = "none" | "public-job" | "anonymized-profile" | "company-role" | "employer-jd";

export interface Route {
  task: Task;
  label: string;
  where: string;
  mode: Mode | "LOCAL_RULES";
  cloudInput: CloudInput;
  notes: string;
}

/** The routing table from the README. Single source of truth for UI, docs and tests. */
export const ROUTES: Record<Task, Route> = {
  parseJD: {
    task: "parseJD",
    label: "Parse JD → JSON",
    where: "On-device",
    mode: "PREFER_ON_DEVICE",
    cloudInput: "public-job",
    notes: "JSON schema output. Cloud fallback only for public posting text, only if you opted in; otherwise local rules.",
  },
  fitScore: {
    task: "fitScore",
    label: "CV ↔ JD fit score + gaps",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes: "CV is PII. Falls back to the deterministic local scorer, never to cloud.",
  },
  dealbreakers: {
    task: "dealbreakers",
    label: "Dealbreaker filter",
    where: "On-device only",
    mode: "LOCAL_RULES",
    cloudInput: "none",
    notes: "Salary floor, permanent-only, visa, German level, cities. Pure local code.",
  },
  cvImport: {
    task: "cvImport",
    label: "CV import from PDF",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes: "pdf.js text extraction in the browser, then on-device fact extraction. Never uploaded.",
  },
  draftMessage: {
    task: "draftMessage",
    label: "LinkedIn message / cover note",
    where: "On-device first, cloud fallback",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "anonymized-profile",
    notes: "Cloud fallback receives only the anonymized profile + job title/company, after you approve.",
  },
  companyResearch: {
    task: "companyResearch",
    label: "Company research",
    where: "Cloud (Grounding with Google Search)",
    mode: "ONLY_IN_CLOUD",
    cloudInput: "company-role",
    notes: "Input = company + role only.",
  },
  compareJobs: {
    task: "compareJobs",
    label: "Compare 10+ jobs",
    where: "Cloud",
    mode: "ONLY_IN_CLOUD",
    cloudInput: "anonymized-profile",
    notes: "Anonymized profile + public job facts.",
  },
  interviewPrep: {
    task: "interviewPrep",
    label: "Interview prep chat",
    where: "Cloud",
    mode: "ONLY_IN_CLOUD",
    cloudInput: "anonymized-profile",
    notes: "Multi-turn chat is not supported on-device; anonymized profile only.",
  },
  jdQuality: {
    task: "jdQuality",
    label: "Employer JD quality / inclusive language",
    where: "Cloud",
    mode: "ONLY_IN_CLOUD",
    cloudInput: "employer-jd",
    notes: "Employer's own draft JD. No candidate data, no candidate ranking.",
  },
  assistantPlanner: {
    task: "assistantPlanner",
    label: "Soarli assistant planner",
    where: "On-device first, cloud fallback",
    mode: "PREFER_ON_DEVICE",
    cloudInput: "anonymized-profile",
    notes: "Uses your request plus app context to plan job-search actions. Cloud runs only after approval.",
  },
  assistantRecruitingParse: {
    task: "assistantRecruitingParse",
    label: "Recruiting email understanding",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes: "Classifies pasted recruiting emails (confirmation / rejection / interview) and extracts fields. Never sent to cloud.",
  },
  agentRouter: {
    task: "agentRouter",
    label: "Manager: which specialist handles this?",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes: "Gemini Nano classifies the request; the deterministic rule router answers when Nano is unavailable or unsure.",
  },
  interviewInsights: {
    task: "interviewInsights",
    label: "Interview Coach: notes & rejection patterns",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes:
      "Interview notes, rejection texts, and Relate insights never leave the device. Gemini Nano only; if Nano is unavailable we use local rules and say so — never silent cloud.",
  },
  replyOptimizer: {
    task: "replyOptimizer",
    label: "Optimizer: improved version of your reply",
    where: "On-device only",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "none",
    notes: "Scores always come from the local rubric (comparable over time). Nano only rewrites; invented numbers become placeholders.",
  },
  writerDraft: {
    task: "writerDraft",
    label: "Writer: cover letters, recruiter replies, follow-ups",
    where: "On-device first, cloud only on request",
    mode: "ONLY_ON_DEVICE",
    cloudInput: "anonymized-profile",
    notes: "Nano sees the CV on the device. Without Nano you get a template; cloud rewrite only when you ask, with the anonymized profile and job title/company, after approval.",
  },
};

/** Rough chars→tokens ratio for budget checks (on-device limit is 9216 tokens per prompt). */
export const CHARS_PER_TOKEN = 4;

/**
 * Pick the inference mode for JD parsing:
 * - JD longer than the Remote Config limit can't fit on-device → cloud (if allowed) or local rules on a truncated JD.
 * - Cloud fallback for public posting text only when the user opted in.
 */
export function modeForParse(jdLength: number, opts: { allowCloudParse: boolean; online: boolean; cfg?: RoutingConfig }): Mode | "LOCAL_RULES" {
  const cfg = opts.cfg ?? RC_DEFAULTS;
  const cloudOk = opts.allowCloudParse && opts.online;
  if (jdLength > cfg.maxOnDeviceJdChars) return cloudOk ? "ONLY_IN_CLOUD" : "ONLY_ON_DEVICE";
  return cloudOk ? "PREFER_ON_DEVICE" : "ONLY_ON_DEVICE";
}

/** "6+ yrs data engineering; Python, Spark, dbt, Airflow, GCP; Munich" */
export function buildAnonymizedProfile(facts: ProfileFacts): string {
  const parts: string[] = [];
  const role = facts.roleFamily.trim();
  if (facts.years > 0) parts.push(`${facts.years}+ yrs ${role}`.trim());
  else if (role) parts.push(role);
  if (facts.skills.length) parts.push(facts.skills.slice(0, 8).join(", "));
  if (facts.city) parts.push(facts.city);
  return parts.join("; ");
}

export interface Leak {
  kind: "email" | "phone" | "url" | "name" | "salary" | "visa" | "cv-line";
  value: string;
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
const PHONE = /(?:\+|00)\d[\d\s/().-]{7,}\d/g;
const URL = /\bhttps?:\/\/\S+|\bwww\.\S+|linkedin\.com\/in\/\S+/gi;

/** Candidate name = first non-empty CV line if it looks like a name. */
export function guessName(cvText: string): string {
  const first = cvText.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
  return /^[A-ZÄÖÜ][\p{L}'-]+(?:\s+[A-ZÄÖÜ][\p{L}'-]+){1,3}$/u.test(first) ? first : "";
}

/**
 * Scan an outgoing cloud payload for anything personal: contact details, the candidate's name,
 * verbatim CV lines, salary floor or visa status.
 */
export function findLeaks(payload: string, ctx: { cvText?: string; salaryFloor?: number; needsVisa?: boolean }): Leak[] {
  const leaks: Leak[] = [];
  for (const m of payload.match(EMAIL) ?? []) leaks.push({ kind: "email", value: m });
  for (const m of payload.match(PHONE) ?? []) leaks.push({ kind: "phone", value: m.trim() });
  for (const m of payload.match(URL) ?? []) leaks.push({ kind: "url", value: m });

  const cv = ctx.cvText ?? "";
  const name = guessName(cv);
  if (name) {
    for (const part of name.split(/\s+/).filter((p) => p.length > 2)) {
      if (new RegExp(`\\b${part}\\b`, "i").test(payload)) leaks.push({ kind: "name", value: part });
    }
  }
  const lower = payload.toLowerCase();
  for (const line of cv.split("\n")) {
    const l = line.trim();
    if (l.length >= 40 && lower.includes(l.toLowerCase())) leaks.push({ kind: "cv-line", value: l.slice(0, 60) + "…" });
  }
  if (ctx.salaryFloor && ctx.salaryFloor > 0) {
    const k = Math.round(ctx.salaryFloor / 1000);
    if (new RegExp(`\\b(${ctx.salaryFloor}|${k}k|${k}\\.000|${k},000)\\b`, "i").test(payload)) leaks.push({ kind: "salary", value: String(ctx.salaryFloor) });
  }
  if (ctx.needsVisa && /\b(visa|work permit|blue card|aufenthalt)/i.test(payload)) leaks.push({ kind: "visa", value: "visa status" });
  return leaks;
}

export interface CloudPreview {
  task: Task;
  title: string;
  destination: string;
  /** Labelled pieces of what is sent, for the human-readable part of the preview. */
  fields: Array<{ label: string; value: string }>;
  /** The exact prompt text that will be sent. */
  prompt: string;
  /** Extra notes such as "Grounding with Google Search enabled". */
  notes: string[];
  leaks: Leak[];
}

export function buildCloudPreview(args: {
  task: Task;
  title: string;
  fields: Array<{ label: string; value: string }>;
  prompt: string;
  model: string;
  notes?: string[];
  ctx?: { cvText?: string; salaryFloor?: number; needsVisa?: boolean };
}): CloudPreview {
  const route = ROUTES[args.task];
  if (route.cloudInput === "none") throw new Error(`Task ${args.task} must never run in the cloud.`);
  return {
    task: args.task,
    title: args.title,
    destination: `Gemini in the cloud (${args.model}) via Firebase AI Logic`,
    fields: args.fields,
    prompt: args.prompt,
    notes: args.notes ?? [],
    leaks: route.cloudInput === "employer-jd" || route.cloudInput === "public-job" ? [] : findLeaks(args.prompt, args.ctx ?? {}),
  };
}

/** Throws if a payload would leak personal data. Called right before every cloud request. */
export function assertCloudSafe(preview: CloudPreview): void {
  if (preview.leaks.length) {
    throw new Error(`Blocked cloud call: payload contains ${preview.leaks.map((l) => l.kind).join(", ")}.`);
  }
}
