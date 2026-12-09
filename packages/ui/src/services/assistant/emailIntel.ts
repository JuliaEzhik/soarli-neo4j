import { RECRUITING_EMAIL_SCHEMA, ROUTES, type Application } from "@soarli/core";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import {
  extractCompanyFromLetter,
  extractRoleFromLetter,
  isPlausibleCompanyName,
  looksLikeApplicationConfirmationLetter,
  looksLikePersonName,
  looksLikeRejectionLetter,
  parseInterviewMessage,
} from "./parser.ts";

export type RecruitingEmailCategory = "confirmation" | "rejection" | "interview" | "other";

export interface RecruitingEmailIntel {
  category: RecruitingEmailCategory;
  confidence: number;
  company: string;
  role: string;
  stageName: string;
  interviewDate: string;
  interviewTime: string;
  interviewers: string;
  meetingUrl: string;
  format: string;
  topics: string;
  preparation: string;
  note: string;
  /** LOCAL = on-device model; RULES = heuristic fallback */
  engine: "LOCAL" | "RULES";
}

const LETTER_MIN = 140;

/** Likely a pasted recruiting email (not a short chat command). */
export function looksLikePastedRecruitingEmail(text: string): boolean {
  const t = text.trim();
  if (t.length < LETTER_MIN) return false;
  const lower = t.toLowerCase();
  const letterShape =
    /\b(dear|hi |hello |best regards|kind regards|regards,|talent acquisition|career team|recruiting)\b/.test(lower) ||
    /\b(thank you for|we (would like|invite|regret)|while we review|application for the)\b/.test(lower);
  const lines = t.split(/\n/).filter((l) => l.trim()).length;
  return letterShape || lines >= 6;
}

function s(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function n(v: unknown): number {
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

function pickCompany(text: string, aiOrParsed: string): string {
  const fromLetter = extractCompanyFromLetter(text) || "";
  const candidate = (aiOrParsed || "").trim();
  if (fromLetter) {
    if (!candidate || looksLikePersonName(candidate) || !isPlausibleCompanyName(candidate)) return fromLetter;
    const letterIsOrg = /\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|Group)\b/i.test(fromLetter);
    const candIsOrg = /\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|Group)\b/i.test(candidate);
    if (letterIsOrg && !candIsOrg) return fromLetter;
  }
  if (candidate && isPlausibleCompanyName(candidate) && !looksLikePersonName(candidate)) return candidate;
  return fromLetter;
}

function heuristicIntel(text: string): RecruitingEmailIntel {
  const parsed = parseInterviewMessage(text);
  const company = pickCompany(text, parsed.company ?? "");
  const role = extractRoleFromLetter(text) || (parsed.role ?? "");

  let category: RecruitingEmailCategory = "other";
  if (looksLikeRejectionLetter(text) || parsed.kind === "rejection") category = "rejection";
  else if (looksLikeApplicationConfirmationLetter(text)) category = "confirmation";
  else if (parsed.kind === "invite" || parsed.kind === "reschedule") category = "interview";
  else if (
    /\b(interview|assessment|screening call|intro(?:ductory)? call|hiring manager)\b/i.test(text) &&
    /\b(invite|invited|schedule|would like to|join us|look forward)\b/i.test(text)
  ) {
    category = "interview";
  }

  const stageHint =
    text.match(/\b((?:initial|first|second|third|final|hr|technical|tech|screening|assessment)\s+interview)\b/i)?.[1] ||
    text.match(/\b(assessment|screening call|introductory call)\b/i)?.[0] ||
    "";

  return {
    category,
    confidence: category === "other" ? 0.35 : 0.7,
    company,
    role,
    stageName: stageHint,
    interviewDate: parsed.date || "",
    interviewTime: parsed.time || "",
    interviewers: "",
    meetingUrl: parsed.meetingUrl || "",
    format: parsed.format || "",
    topics: "",
    preparation: "",
    note: "",
    engine: "RULES",
  };
}

function buildNote(intel: RecruitingEmailIntel): string {
  if (intel.note.trim()) return intel.note.trim();
  const parts = [
    intel.topics ? `Topics: ${intel.topics}` : "",
    intel.preparation ? `Prep: ${intel.preparation}` : "",
    intel.format ? `Format: ${intel.format}` : "",
    intel.interviewers ? `With: ${intel.interviewers}` : "",
    intel.meetingUrl ? `Meeting link: ${intel.meetingUrl}` : "",
  ].filter(Boolean);
  return parts.join("\n");
}

const ON_DEVICE_PARSE_MS = 2500;

function withTimeout<T>(promise: Promise<T>, ms: number, signal?: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new DOMException("Stopped", "AbortError"));
      return;
    }
    const timer = setTimeout(() => reject(new Error("on-device email parse timed out")), ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal?.reason instanceof Error ? signal.reason : new DOMException("Stopped", "AbortError"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

/** Classify + extract from a pasted recruiting email using on-device AI, with heuristic fallback. */
export async function analyzeRecruitingEmail(
  text: string,
  ctx: SoarliContext,
  signal?: AbortSignal,
): Promise<RecruitingEmailIntel> {
  const fallback = heuristicIntel(text);
  const route = ROUTES.assistantRecruitingParse;
  const mode = route.mode === "LOCAL_RULES" ? "ONLY_ON_DEVICE" : route.mode;

  try {
    if (signal?.aborted) throw new DOMException("Stopped", "AbortError");
    const prompt = `You are Soarli. Classify this recruiting email and extract fields.
Use only information present in the email. Use "" when unknown. Never invent company/role/dates.

Categories:
- confirmation: application or documents received / under review / acknowledgment
- rejection: not selected / proceeding with other candidates / process ended
- interview: invitation or scheduling for interview, assessment, or call
- other: none of the above

Return JSON matching the schema.

EMAIL:
${text.slice(0, 6000)}`;

    // Never hang the chat on a slow/stuck Nano call — fall back to local rules.
    const res = await withTimeout(ctx.runner.json(mode, prompt, RECRUITING_EMAIL_SCHEMA), ON_DEVICE_PARSE_MS, signal);
    const raw = (res.data ?? {}) as Record<string, unknown>;
    const category = (["confirmation", "rejection", "interview", "other"] as const).includes(raw.category as RecruitingEmailCategory)
      ? (raw.category as RecruitingEmailCategory)
      : fallback.category;

    const intel: RecruitingEmailIntel = {
      category: category === "other" && fallback.category !== "other" ? fallback.category : category,
      confidence: Math.min(1, Math.max(0, n(raw.confidence) || fallback.confidence)),
      company: pickCompany(text, s(raw.company) || fallback.company),
      role: s(raw.role) || fallback.role,
      stageName: s(raw.stageName) || fallback.stageName,
      interviewDate: s(raw.interviewDate) || fallback.interviewDate,
      interviewTime: s(raw.interviewTime) || fallback.interviewTime,
      interviewers: s(raw.interviewers) || fallback.interviewers,
      meetingUrl: s(raw.meetingUrl) || fallback.meetingUrl,
      format: s(raw.format) || fallback.format,
      topics: s(raw.topics) || fallback.topics,
      preparation: s(raw.preparation) || fallback.preparation,
      note: s(raw.note),
      engine: res.where === "LOCAL" ? "LOCAL" : "RULES",
    };
    intel.note = buildNote(intel);
    return intel;
  } catch (err) {
    if (err instanceof DOMException && (err.name === "AbortError" || err.name === "TimeoutError")) throw err;
    if (signal?.aborted) throw signal.reason instanceof Error ? signal.reason : new DOMException("Stopped", "AbortError");
    // Gemini Nano unavailable / parse timeout / schema failure — stay local with heuristics.
    return { ...fallback, note: buildNote(fallback) };
  }
}

export function suggestInterviewStageName(app: Application | null, suggested: string): string {
  const clean = suggested.trim();
  if (clean) {
    const titled = clean.replace(/\b\w/g, (c) => c.toUpperCase());
    return titled.slice(0, 80);
  }
  const n = app?.interview_steps.length ?? 0;
  if (n === 0) return "First Interview";
  if (n === 1) return "Second Interview";
  if (n === 2) return "Third Interview";
  return `Interview ${n + 1}`;
}

export function findDuplicateInterview(
  app: Application,
  stageName: string,
  scheduledAt: string | null,
  meetingUrl: string,
): boolean {
  const name = stageName.trim().toLowerCase();
  return app.interview_steps.some((s) => {
    const sameName = (s.short_name || s.title).trim().toLowerCase() === name;
    if (!sameName) return false;
    if (meetingUrl && s.meeting_url && s.meeting_url === meetingUrl) return true;
    if (scheduledAt && s.scheduled_at && s.scheduled_at.slice(0, 10) === scheduledAt.slice(0, 10)) return true;
    // Same stage name already present with no new schedule → treat as duplicate paste
    if (!scheduledAt && !meetingUrl) return true;
    return false;
  });
}
