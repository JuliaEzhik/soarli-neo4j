import { clampScore } from "./scoring.ts";
import type { ContractType, FitResult, GermanLevel, HrContact, ParsedJob, ProfileFacts, RemoteMode, Seniority } from "./types.ts";

/**
 * Plain JSON schemas shared by the on-device model (`onDeviceParams.promptOptions.responseConstraint`)
 * and the cloud model (`inCloudParams.generationConfig.responseSchema`).
 * All fields are required; "unknown"/""/0 stand in for missing values, which small models handle better than nulls.
 */
const str = { type: "string" } as const;
const num = { type: "number" } as const;
const enumOf = (values: readonly string[]) => ({ type: "string", enum: [...values] });

export const CONTRACT_TYPES = ["permanent", "fixed_term", "freelance", "internship", "working_student", "unknown"] as const;
export const GERMAN_LEVELS = ["none", "A1", "A2", "B1", "B2", "C1", "C2", "native"] as const;
export const SENIORITIES = ["junior", "mid", "senior", "staff", "lead", "unknown"] as const;
export const REMOTE_MODES = ["onsite", "hybrid", "remote", "unknown"] as const;

export const JD_PARSE_SCHEMA = {
  type: "object",
  properties: {
    title: str,
    company: str,
    location: str,
    skills: { type: "array", items: str },
    seniority: enumOf(SENIORITIES),
    contractType: enumOf(CONTRACT_TYPES),
    language: enumOf(["en", "de", "other"]),
    germanLevel: enumOf(GERMAN_LEVELS),
    remote: enumOf(REMOTE_MODES),
    salaryMin: num,
    salaryMax: num,
    salaryCurrency: str,
    visaSponsorship: enumOf(["yes", "no", "unknown"]),
    hrContactName: str,
    hrContactRole: str,
    hrContactUrl: str,
  },
  required: [
    "title",
    "company",
    "location",
    "skills",
    "seniority",
    "contractType",
    "language",
    "germanLevel",
    "remote",
    "salaryMin",
    "salaryMax",
    "salaryCurrency",
    "visaSponsorship",
    "hrContactName",
    "hrContactRole",
    "hrContactUrl",
  ],
} as const;

export const FIT_SCHEMA = {
  type: "object",
  properties: {
    score: num,
    fitSummary: str,
    missing: str,
    cvTip: str,
    linkedinMessage: str,
  },
  required: ["score", "fitSummary", "missing", "cvTip", "linkedinMessage"],
} as const;

export const PROFILE_FACTS_SCHEMA = {
  type: "object",
  properties: {
    years: num,
    roleFamily: str,
    skills: { type: "array", items: str },
    city: str,
  },
  required: ["years", "roleFamily", "skills", "city"],
} as const;

export const MESSAGE_SCHEMA = {
  type: "object",
  properties: { message: str },
  required: ["message"],
} as const;

export const RECRUITING_EMAIL_CATEGORIES = ["confirmation", "rejection", "interview", "other"] as const;

/** Structured on-device parse of a pasted recruiting email. Empty strings = unknown. */
export const RECRUITING_EMAIL_SCHEMA = {
  type: "object",
  properties: {
    category: enumOf(RECRUITING_EMAIL_CATEGORIES),
    confidence: num,
    company: str,
    role: str,
    stageName: str,
    interviewDate: str,
    interviewTime: str,
    interviewers: str,
    meetingUrl: str,
    format: str,
    topics: str,
    preparation: str,
    note: str,
  },
  required: [
    "category",
    "confidence",
    "company",
    "role",
    "stageName",
    "interviewDate",
    "interviewTime",
    "interviewers",
    "meetingUrl",
    "format",
    "topics",
    "preparation",
    "note",
  ],
} as const;

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

function s(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function n(value: unknown): number {
  const v = typeof value === "number" ? value : Number(value);
  return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
}

/**
 * Accept an HR contact only if the person's name is literally present in the source text.
 * Models sometimes invent recruiters; we never show a person that isn't on the post.
 */
export function verifyHrContact(contact: HrContact | null, sourceText: string): HrContact | null {
  if (!contact?.name) return null;
  const hay = sourceText.toLowerCase();
  const name = contact.name.trim();
  if (!hay.includes(name.toLowerCase())) return null;
  const url = contact.url && hay.includes(contact.url.toLowerCase().replace(/\/$/, "")) ? contact.url : "";
  // A bare first name is only trustworthy when the post also links that person's profile.
  if (name.split(/\s+/).length < 2 && !url) return null;
  return { name, role: contact.role?.trim() ?? "", url };
}

export function coerceParsedJob(raw: unknown, sourceText: string, fallback: Partial<ParsedJob> = {}): ParsedJob {
  const r = (raw ?? {}) as Record<string, unknown>;
  const skills = Array.isArray(r.skills) ? r.skills.map(s).filter(Boolean).slice(0, 20) : [];
  return {
    title: s(r.title) || fallback.title || "",
    company: s(r.company) || fallback.company || "",
    location: s(r.location) || fallback.location || "",
    skills: skills.length ? skills : fallback.skills ?? [],
    seniority: pick<Seniority>(r.seniority, SENIORITIES, fallback.seniority ?? "unknown"),
    contractType: pick<ContractType>(r.contractType, CONTRACT_TYPES, fallback.contractType ?? "unknown"),
    language: pick(r.language, ["en", "de", "other"] as const, fallback.language ?? "en"),
    germanLevel: pick<GermanLevel>(r.germanLevel, GERMAN_LEVELS, fallback.germanLevel ?? "none"),
    remote: pick<RemoteMode>(r.remote, REMOTE_MODES, fallback.remote ?? "unknown"),
    salaryMin: n(r.salaryMin) || fallback.salaryMin || 0,
    salaryMax: n(r.salaryMax) || fallback.salaryMax || 0,
    salaryCurrency: s(r.salaryCurrency) || fallback.salaryCurrency || "",
    visaSponsorship: pick(r.visaSponsorship, ["yes", "no", "unknown"] as const, fallback.visaSponsorship ?? "unknown"),
    hrContact:
      verifyHrContact({ name: s(r.hrContactName), role: s(r.hrContactRole), url: s(r.hrContactUrl) }, sourceText) ??
      verifyHrContact(fallback.hrContact ?? null, sourceText),
  };
}

export function coerceFit(raw: unknown, fallback: FitResult): FitResult {
  const r = (raw ?? {}) as Record<string, unknown>;
  const score = typeof r.score === "number" ? (r.score <= 1 ? r.score * 100 : r.score) : fallback.score;
  return {
    ...fallback, // retain the local skill comparison, never model-generated skill lists
    score: clampScore(score),
    fitSummary: s(r.fitSummary) || fallback.fitSummary,
    missing: s(r.missing) || fallback.missing,
    cvTip: s(r.cvTip) || fallback.cvTip,
    linkedinMessage: s(r.linkedinMessage) || fallback.linkedinMessage,
  };
}

export function coerceProfileFacts(raw: unknown, fallback: ProfileFacts): ProfileFacts {
  const r = (raw ?? {}) as Record<string, unknown>;
  const skills = Array.isArray(r.skills) ? r.skills.map(s).filter(Boolean).slice(0, 8) : [];
  return {
    years: n(r.years) || fallback.years,
    roleFamily: s(r.roleFamily) || fallback.roleFamily,
    skills: skills.length ? skills : fallback.skills,
    city: s(r.city) || fallback.city,
  };
}

/** Models occasionally wrap JSON in ```json fences even with a schema; strip them before parsing. */
export function parseModelJson(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/```$/, "").trim();
  return JSON.parse(t);
}
