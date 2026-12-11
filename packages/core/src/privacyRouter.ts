import catalogJson from "./agents/resources.json" with { type: "json" };
import { learningSearchPrompt } from "./prompts.ts";
import { RC_DEFAULTS, type RoutingConfig } from "./remoteConfig.ts";
import { catalogueSkillNames, isCatalogueSkill, normalizeSkill } from "./skills.ts";
import type { ProfileFacts } from "./types.ts";

const RESOURCE_SKILLS = new Set(
  (catalogJson as Array<{ skills?: string[] }>)
    .flatMap((r) => r.skills ?? [])
    .map((s) => normalizeSkill(s).toLowerCase()),
);
for (const name of catalogueSkillNames()) RESOURCE_SKILLS.add(name.toLowerCase());

const SKILL_LABEL_CHARS = /^[\p{L}\p{N} #+./&\-]+$/u;
const CURRENCY_OR_K = /\b\d+\s*k\b|\b€|\b\$|£|\bsalary\b/i;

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
  | "writerDraft"
  | "learningSearch";

/** What a cloud call is allowed to carry. Anything else is refused by `assertCloudSafe`. */
export type CloudInput =
  | "none"
  | "public-job"
  | "anonymized-profile"
  | "company-role"
  | "employer-jd"
  /** Skill/gap labels + fixed practice tags only — never CV, notes, or company. */
  | "skill-labels";

/** Allowed need tags for learningSearch (local enum — never free-form note text). */
export const LEARNING_SEARCH_NEED_TAGS = [
  "technical interview practice",
  "CV screening",
  "skill practice",
] as const;
export type LearningSearchNeedTag = (typeof LEARNING_SEARCH_NEED_TAGS)[number];

/** Map local gap origin / stage label → fixed need tag (never note text). */
export function learningSearchNeedTag(opts: {
  origin?: string | null;
  stage?: string | null;
}): LearningSearchNeedTag {
  const stage = (opts.stage ?? "").toLowerCase();
  if (opts.origin === "stage_template" && /cv|screen|ats|apply/.test(stage)) return "CV screening";
  if (/technical|tech |coding|system design/.test(stage)) return "technical interview practice";
  if (opts.origin === "cv_analysis") return "skill practice";
  if (opts.origin === "your_notes" && /technical|tech/.test(stage)) return "technical interview practice";
  return "skill practice";
}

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
  learningSearch: {
    task: "learningSearch",
    label: "Learning Coach: search courses online for a named gap",
    where: "Cloud (Grounding with Google Search), opt-in only",
    mode: "ONLY_IN_CLOUD",
    cloudInput: "skill-labels",
    notes:
      "Skill/gap labels + a fixed practice tag only. Never CV, notes, company names, or anonymized profile. Runs only after approve.",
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

export interface LearningSearchAllowOpts {
  /** WeaknessDoc.label values whose evidence origin is cv_analysis or stage_template. */
  weaknessLabels?: string[];
  /** Tracker company names — never allowed as a "skill". */
  companies?: string[];
  cvText?: string;
}

/**
 * True when a learning-search gap is a short catalogue / allowed weakness skill label —
 * never free-form interview notes, emails, salary, or company names.
 */
export function isAllowedLearningSearchGap(label: string, opts: LearningSearchAllowOpts = {}): boolean {
  const g = label.trim();
  if (!g || g.length > 40) return false;
  if (g.split(/\s+/).filter(Boolean).length > 4) return false;
  if (!SKILL_LABEL_CHARS.test(g)) return false;
  if (/[\w.+-]+@[\w-]+\.[\w.-]+/.test(g) || /\bhttps?:\/\/|\bwww\./i.test(g) || CURRENCY_OR_K.test(g)) return false;
  for (const c of opts.companies ?? []) {
    const name = c.trim();
    if (name.length >= 2 && new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(g)) {
      return false;
    }
  }
  const cv = opts.cvText ?? "";
  for (const line of cv.split("\n")) {
    const l = line.trim();
    if (l.length >= 24 && g.toLowerCase().includes(l.toLowerCase().slice(0, 40))) return false;
  }
  if (isCatalogueSkill(g) || RESOURCE_SKILLS.has(normalizeSkill(g).toLowerCase()) || RESOURCE_SKILLS.has(g.toLowerCase())) {
    return true;
  }
  return (opts.weaknessLabels ?? []).some((w) => w.trim().toLowerCase() === g.toLowerCase());
}

export function buildCloudPreview(args: {
  task: Task;
  title: string;
  fields: Array<{ label: string; value: string }>;
  prompt: string;
  model: string;
  notes?: string[];
  ctx?: { cvText?: string; salaryFloor?: number; needsVisa?: boolean };
  /** Required for learningSearch — the only skill strings allowed in the prompt. */
  allowedGaps?: string[];
  /** Extra allow-list context for skill-labels (weakness labels, companies). */
  learningAllow?: LearningSearchAllowOpts;
}): CloudPreview {
  const route = ROUTES[args.task];
  if (route.cloudInput === "none") throw new Error(`Task ${args.task} must never run in the cloud.`);
  // Always scan for PII — including skill-labels (email/CV/salary must never slip through).
  const baseLeaks =
    route.cloudInput === "employer-jd" || route.cloudInput === "public-job"
      ? []
      : findLeaks(args.prompt, args.ctx ?? {});
  const skillLeaks =
    route.cloudInput === "skill-labels"
      ? skillLabelLeaks(args.prompt, args.fields, args.allowedGaps ?? [], {
          ...args.learningAllow,
          cvText: args.learningAllow?.cvText ?? args.ctx?.cvText,
        })
      : [];
  return {
    task: args.task,
    title: args.title,
    destination: `Gemini in the cloud (${args.model}) via Firebase AI Logic`,
    fields: args.fields,
    prompt: args.prompt,
    notes: args.notes ?? [],
    leaks: [...baseLeaks, ...skillLeaks],
  };
}

/**
 * Reject learningSearch payloads that are not exactly the skill-label template
 * (or that put free-form text in Gaps / Need tag fields).
 */
export function skillLabelLeaks(
  prompt: string,
  fields: Array<{ label: string; value: string }>,
  allowedGaps: string[],
  opts: LearningSearchAllowOpts = {},
): Leak[] {
  const leaks: Leak[] = [];
  const gaps = allowedGaps.map((g) => g.trim()).filter(Boolean).slice(0, 3);
  for (const g of gaps) {
    if (!isAllowedLearningSearchGap(g, opts)) {
      leaks.push({ kind: "cv-line", value: g.slice(0, 60) });
    }
  }
  const gapsField = fields.find((f) => /^gaps$/i.test(f.label))?.value.trim() ?? "";
  const needField = fields.find((f) => /^need tag$/i.test(f.label))?.value.trim() ?? "skill practice";
  const expectedGaps = gaps.join(", ");
  if (gapsField && gapsField.toLowerCase() !== expectedGaps.toLowerCase()) {
    leaks.push({ kind: "cv-line", value: gapsField.slice(0, 60) });
  }
  for (const part of gapsField.split(",").map((s) => s.trim()).filter(Boolean)) {
    if (!isAllowedLearningSearchGap(part, opts)) {
      leaks.push({ kind: "cv-line", value: part.slice(0, 60) });
    }
  }
  const needOk = (LEARNING_SEARCH_NEED_TAGS as readonly string[]).some((t) => t.toLowerCase() === needField.toLowerCase());
  if (!needOk) {
    leaks.push({ kind: "cv-line", value: needField.slice(0, 60) });
  }
  const expected = learningSearchPrompt(gaps, needField);
  if (prompt.trim() !== expected.trim()) {
    const extra = prompt.replace(expected, "").trim().slice(0, 60);
    leaks.push({ kind: "cv-line", value: extra || prompt.trim().slice(0, 60) });
  }
  return leaks;
}

/** Throws if a payload would leak personal data. Called right before every cloud request. */
export function assertCloudSafe(preview: CloudPreview): void {
  if (preview.leaks.length) {
    throw new Error(`Blocked cloud call: payload contains ${preview.leaks.map((l) => l.kind).join(", ")}.`);
  }
}
