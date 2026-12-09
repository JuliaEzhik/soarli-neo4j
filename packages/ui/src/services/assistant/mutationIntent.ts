/**
 * Generalized natural-language mutation intent resolution.
 *
 * Flow: detect mutation → extract target hints + field patch → resolve against
 * tracker DB + conversation context → map to existing AssistantAction.
 *
 * Explicit identifiers in the latest message (position, company, stage, date)
 * always beat older conversation focus.
 */
import type { Application, AppStatus, InterviewStep } from "@soarli/core";
import { todayIso } from "@soarli/core";
import { scoreApplicationMatch } from "./matchers.ts";
import { extractInterviewSchedule, normalizeClockTime } from "./parser.ts";
import type {
  ActiveInterviewEntity,
  AssistantAction,
  InterviewStepPatch,
  LastInterviewListItem,
} from "./types.ts";
import { activeEntityFromStep } from "./interviewFollowUp.ts";

export type MutationEntityType = "interview_step" | "application";
export type MutationOperation = "update" | "delete" | "set_status" | "append_note";

export interface MutationTargetHints {
  company?: string;
  position?: string;
  stage?: string;
  ordinal?: number;
  fromDate?: string;
  applicationId?: string;
  stepId?: string;
}

export interface MutationFieldDraft {
  dateOnly?: string | null;
  timeOnly?: string | null;
  durationMinutes?: number | null;
  stepName?: string;
  format?: string;
  meetingUrl?: string;
  notesAppend?: string;
  status?: AppStatus;
  result?: "pending" | "pass" | "fail";
}

export interface MutationDraft {
  operation: MutationOperation;
  entity: MutationEntityType;
  hints: MutationTargetHints;
  fields: MutationFieldDraft;
  confidence: number;
}

export interface ResolvedMutation {
  operation: MutationOperation;
  entity: MutationEntityType;
  application: Application;
  step?: InterviewStep;
  patch: InterviewStepPatch;
  status?: AppStatus;
  result?: "pending" | "pass" | "fail";
  confidence: number;
}

export interface MutationClarify {
  kind: "clarify";
  question: string;
  candidates: Application[];
}

export type MutationResolution = ResolvedMutation | MutationClarify;

export interface MutationContext {
  applications: Application[];
  activeInterview: ActiveInterviewEntity | null;
  lastFocusedCompany: string | null;
  lastInterviewList: LastInterviewListItem[] | null;
  lastInterviewFocusIndex: number | null;
  recentMessages?: Array<{ role: string; text: string; status?: string }>;
}

const MUTATION_VERBS =
  /\b(change|update|move|set|make|fix|reschedul\w*|rename|delete|remove|mark|add(?:\s+a)?\s+note|append|änder\w*|verschieb\w*|aktualisier\w*|umbenenn\w*|lösch\w*)\b/i;

const SOFT_MUTATION =
  /\b(should\s+(?:be|start|begin)|needs?\s+to\s+be|must\s+be|soll(?:te)?\s+(?:um|am|auf)|beginnt?\s+um)\b/i;

const FIELD_CUES =
  /\b(date|time|uhrzeit|datum|duration|minutes?|mins?|format|link|url|stage|name|note|notes|status|interview|meeting|zoom|teams|meet|phone|onsite|rejected|withdrawn|offer)\b/i;

/** Specific stage names only — bare "interview" is too generic for targeting. */
const STAGE_WORDS =
  /\b((?:initial|first|second|third|final|hr|technical|tech|screening|phone|onsite)\s+(?:interview|call|screen(?:ing)?))\b/i;

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[–—]/g, "-")
    .replace(/[^\p{L}\p{N}/&\s.-]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(s: string): string[] {
  return norm(s)
    .split(/[^a-z0-9äöüß]+/i)
    .filter((w) => w.length > 1 && !/^(the|and|for|with|from|into|onto|a|an|my|to|on|in|at|of|um|am|auf|der|die|das)$/i.test(w));
}

/** True when the message looks like a tracker mutation (not a new invite email / free chat). */
export function looksLikeMutationRequest(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 1200) return false;
  if (/\b(dear|best regards|kind regards|talent acquisition)\b/i.test(t) && t.length > 280) return false;
  if (MUTATION_VERBS.test(t)) return true;
  if (SOFT_MUTATION.test(t) && (FIELD_CUES.test(t) || /\b\d{1,2}[:.]\d{2}\b/.test(t))) return true;
  // "I've been rejected from Siemens" / "Siemens rejected me" — status update without mark/set verbs.
  if (/\bi(?:'ve|’ve|ve| have)?\s+been\s+rejected\b|\b(got|was)\s+rejected\b|\brejected\s+me\b|\brejected\s+(by|from)\b/i.test(t)) {
    return true;
  }
  // Position-prefixed field edits: "In <long title> … 10:30"
  if (/^\s*(?:in|for)\s+.+\s+\d{1,2}[:.]\d{2}\b/i.test(t)) return true;
  if (/^\s*(?:in|for)\s+.+\b(time|date|duration|format|stage|note)\b/i.test(t)) return true;
  return false;
}

/** Whether scope should treat this as job-search even without keyword hits. */
export function looksLikeTrackerMutation(text: string, applications: Application[] = []): boolean {
  if (looksLikeMutationRequest(text)) return true;
  if (!applications.length) return false;
  const n = norm(text);
  return applications.some((a) => {
    const title = norm(a.vacancy_title);
    const company = norm(a.company_name);
    return (title.length >= 8 && n.includes(title)) || (company.length >= 4 && n.includes(company));
  });
}

function parseOrdinal(text: string): number | null {
  const t = text.toLowerCase();
  if (/\b(first|1st|#\s*1|the one)\b/.test(t)) return 0;
  if (/\b(second|2nd|#\s*2)\b/.test(t)) return 1;
  if (/\b(third|3rd|#\s*3)\b/.test(t)) return 2;
  if (/\b(fourth|4th|#\s*4)\b/.test(t)) return 3;
  const nth = t.match(/\b(?:interview|one|step|stage)\s*#?\s*(\d+)\b/);
  if (nth) {
    const n = Number(nth[1]);
    return n >= 1 ? n - 1 : null;
  }
  return null;
}

function extractSpokenTime(text: string): string | null {
  const half = text.match(/\bhalf\s+past\s+(\w+)\b/i);
  if (half) {
    const map: Record<string, number> = {
      one: 1,
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
      seven: 7,
      eight: 8,
      nine: 9,
      ten: 10,
      eleven: 11,
      twelve: 12,
    };
    const h = map[half[1].toLowerCase()];
    if (h) return `${String(h).padStart(2, "0")}:30`;
  }
  // Prefer colon times; strip European dates (23.12.2026) so they aren't read as HH.MM.
  const withoutDates = text.replace(/\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g, " ");
  const clock =
    withoutDates.match(/\b(?:at|to|on|um|für|for)?\s*(\d{1,2}):(\d{2})\s*(am|pm)?\b/i) ||
    withoutDates.match(/\b(\d{1,2})\s*(am|pm)\b/i);
  if (clock) {
    if (clock[2] && /am|pm/i.test(clock[2]) && !/^\d{2}$/.test(clock[2])) {
      return normalizeClockTime(`${clock[1]}:00 ${clock[2]}`);
    }
    if (clock[3]) return normalizeClockTime(`${clock[1]}:${clock[2]} ${clock[3]}`);
    if (clock[2] && /^\d{2}$/.test(clock[2])) return normalizeClockTime(`${clock[1]}:${clock[2]}`);
  }
  return null;
}

function extractDateValue(text: string): string | null {
  const isoPair = text.match(/\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b/i);
  if (isoPair) return isoPair[2];
  // European / German dates: 23.12.2026 or 23/12/2026
  const dmy = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${dmy[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const schedule = extractInterviewSchedule(text);
  if (schedule?.date) return schedule.date;
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const named = text.match(
    /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i,
  );
  if (named) {
    const months: Record<string, number> = {
      jan: 1,
      january: 1,
      feb: 2,
      february: 2,
      mar: 3,
      march: 3,
      apr: 4,
      april: 4,
      may: 5,
      jun: 6,
      june: 6,
      jul: 7,
      july: 7,
      aug: 8,
      august: 8,
      sep: 9,
      sept: 9,
      september: 9,
      oct: 10,
      october: 10,
      nov: 11,
      november: 11,
      dec: 12,
      december: 12,
    };
    const month = months[named[1].toLowerCase()];
    const day = Number(named[2]);
    const year = named[3] ? Number(named[3]) : new Date().getFullYear();
    if (month && day >= 1 && day <= 31) {
      return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    }
  }
  const lower = text.toLowerCase();
  if (/\btoday\b/.test(lower)) return todayIso();
  if (/\btomorrow\b/.test(lower)) {
    const d = new Date();
    d.setDate(d.getDate() + 1);
    return todayIso(d);
  }
  const weekday = lower.match(
    /\b(?:on\s+)?(?:next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|wed|thu|fri|sat|sun)\b/,
  );
  if (weekday && /\b(date|day|interview|move|change|set|should|to)\b/i.test(text)) {
    const map: Record<string, number> = {
      sunday: 0,
      sun: 0,
      monday: 1,
      mon: 1,
      tuesday: 2,
      tue: 2,
      wednesday: 3,
      wed: 3,
      thursday: 4,
      thu: 4,
      friday: 5,
      fri: 5,
      saturday: 6,
      sat: 6,
    };
    const target = map[weekday[1]];
    const d = new Date();
    const delta = (target + 7 - d.getDay()) % 7 || 7;
    d.setDate(d.getDate() + delta);
    return todayIso(d);
  }
  return null;
}

function extractDuration(text: string): number | null {
  const m = text.match(/\b(\d{1,3})\s*(?:min(?:utes?)?|mins?)\b/i) || text.match(/\bmake\s+it\s+(\d{1,3})\b/i);
  if (!m) return null;
  const n = Number(m[1]);
  return n > 0 && n <= 12 * 60 ? n : null;
}

function extractFormat(text: string): { format?: string; meetingUrl?: string } {
  const url = text.match(/https?:\/\/\S+/i)?.[0];
  if (url) {
    const host = url.toLowerCase();
    const format = host.includes("teams")
      ? "Teams"
      : host.includes("zoom")
        ? "Zoom"
        : host.includes("meet.google")
          ? "Google Meet"
          : "Online";
    return { format, meetingUrl: url };
  }
  if (/\bgoogle\s*meet\b|\bmeet\.google\b/i.test(text)) return { format: "Google Meet" };
  if (/\bmicrosoft\s*teams\b|\bteams\b/i.test(text) && /\b(change|update|make|set|switch|to|format)\b/i.test(text)) {
    return { format: "Teams" };
  }
  if (/\bzoom\b/i.test(text) && /\b(change|update|make|set|switch|to|format)\b/i.test(text)) return { format: "Zoom" };
  if (/\bphone\b|\bcall\b/i.test(text) && /\b(format|change|make|set|switch)\b/i.test(text)) return { format: "Phone" };
  if (/\bonsite\b|\bin[- ]person\b/i.test(text)) return { format: "Onsite" };
  return {};
}

function extractStatus(text: string): { status: AppStatus; result?: "pending" | "pass" | "fail" } | null {
  const t = text.toLowerCase();
  if (!/\b(mark|set|change|update|move|status)\b/.test(t) && !/\bas\s+rejected\b|\bas\s+withdrawn\b/.test(t)) {
    // Still allow "mark X as rejected"
    if (!/\brejected\b|\bwithdrawn\b|\boffer\b/.test(t)) return null;
  }
  if (/\boffer\b/.test(t)) return { status: "offer", result: "pass" };
  if (/\breject|declin|not moving forward\b/.test(t)) return { status: "rejected", result: "fail" };
  if (/\bwithdr(e|a)w/.test(t)) return { status: "withdrawn", result: "fail" };
  if (/\binterviewing\b/.test(t)) return { status: "interviewing", result: "pass" };
  return null;
}

function extractNote(text: string): string | null {
  const m =
    text.match(/\badd(?:\s+a)?\s+note(?:\s+(?:that|saying|about))?\s*[:\-–]?\s*(.+)$/i) ||
    text.match(/\bnote(?:\s+that)?\s*[:\-–]\s*(.+)$/i);
  return m?.[1]?.trim() || null;
}

function extractStageHint(text: string): string | undefined {
  const rename =
    text.match(/\b(?:change|rename|set)\s+(?:the\s+)?(?:stage|name)\s+(?:to|=)\s+(.+?)$/i) ||
    text.match(/\bstage\s+(?:to|=)\s+(.+?)$/i);
  if (rename?.[1] && !/\b(time|date|minute|hour)\b/i.test(rename[1])) {
    return rename[1].replace(/[.,;:!?]+$/g, "").trim().slice(0, 80);
  }
  const existing = text.match(STAGE_WORDS);
  if (!existing?.[1]) return undefined;
  // Ignore ordinal-only "first interview" when user means list ordinal, not stage name —
  // still useful when no list context; keep specific compound names.
  return existing[1].trim();
}

/**
 * Pull an explicit position/company preface:
 * "In Senior / Staff Product Analyst – Logistics, Service change time on 10:30"
 */
function extractPrefixedPosition(text: string): string | undefined {
  const m = text.match(
    /^\s*(?:in|for|on)\s+(.+?)\s+(?:change|update|move|set|make|reschedule|rename|delete|remove|mark|add|ändern|verschieben)\b/i,
  );
  if (m?.[1]) return m[1].replace(/[.,;:]+$/g, "").trim();
  return undefined;
}

function extractCompanyHint(text: string, applications: Application[]): string | undefined {
  const scored = applications
    .map((a) => {
      const c = norm(a.company_name);
      const n = norm(text);
      if (!c || c.length < 3) return { company: a.company_name, score: 0 };
      if (n.includes(c)) return { company: a.company_name, score: c.length + 5 };
      const ct = tokens(c);
      const tt = new Set(tokens(text));
      const hits = ct.filter((w) => tt.has(w)).length;
      return { company: a.company_name, score: hits >= Math.min(2, ct.length) ? hits : 0 };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score);
  if (scored[0] && (!scored[1] || scored[0].score > scored[1].score)) return scored[0].company;

  const at = text.match(/\b(?:at|from|with|my)\s+([A-Z][\w&.\- ]{1,50}?(?:GmbH|AG|Inc\.?|Ltd\.?|LLC)?)\b/);
  return at?.[1]?.trim();
}

function extractPositionHint(text: string, applications: Application[]): string | undefined {
  const prefixed = extractPrefixedPosition(text);
  if (prefixed) return prefixed;

  // Longest vacancy title that appears (fuzzily) in the message.
  let best: { title: string; score: number } | null = null;
  const n = norm(text);
  for (const app of applications) {
    const title = app.vacancy_title?.trim();
    if (!title || title.length < 4) continue;
    const tn = norm(title);
    let score = 0;
    if (n.includes(tn)) score = tn.length + 20;
    else {
      const qt = tokens(title);
      const tt = new Set(tokens(text));
      const hits = qt.filter((w) => tt.has(w)).length;
      const ratio = qt.length ? hits / qt.length : 0;
      if (ratio >= 0.55 && hits >= 2) score = Math.round(ratio * tn.length);
    }
    if (score > 0 && (!best || score > best.score)) best = { title, score };
  }
  return best?.title;
}

function fromDateHint(text: string): string | undefined {
  const pair = text.match(/\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b/);
  return pair?.[1];
}

/** Extract a structured mutation draft from free-form text (no DB resolution yet). */
export function extractMutationDraft(text: string, applications: Application[] = []): MutationDraft | null {
  if (!looksLikeMutationRequest(text)) return null;

  const fields: MutationFieldDraft = {};
  const hints: MutationTargetHints = {
    position: extractPositionHint(text, applications),
    company: extractCompanyHint(text, applications),
    stage: extractStageHint(text),
    ordinal: parseOrdinal(text) ?? undefined,
    fromDate: fromDateHint(text),
  };

  const note = extractNote(text);
  const status = extractStatus(text);
  const time = extractSpokenTime(text);
  const date = extractDateValue(text);
  const duration = extractDuration(text);
  const fmt = extractFormat(text);

  const wantsDelete = /\b(delete|remove|löschen)\b/i.test(text) && /\b(interview|step|stage|it|this|that)\b/i.test(text);

  if (wantsDelete) {
    return {
      operation: "delete",
      entity: "interview_step",
      hints,
      fields,
      confidence: 0.85,
    };
  }

  if (note) {
    fields.notesAppend = note;
    return {
      operation: "append_note",
      entity: "interview_step",
      hints,
      fields,
      confidence: 0.8,
    };
  }

  if (status && (/\b(application|status|mark|rejected|withdrawn|offer)\b/i.test(text) || hints.position || hints.company)) {
    // Prefer application status when clearly about the application, not interview format.
    const interviewField =
      time ||
      duration ||
      fmt.format ||
      /\b(interview|time|date|duration|stage|meet|zoom|teams)\b/i.test(text);
    if (!interviewField || /\b(application|status|mark .{0,40} as)\b/i.test(text)) {
      fields.status = status.status;
      fields.result = status.result;
      return {
        operation: "set_status",
        entity: "application",
        hints,
        fields,
        confidence: 0.82,
      };
    }
  }

  let touched = false;
  if (time) {
    fields.timeOnly = time;
    touched = true;
  }
  if (date) {
    // Avoid treating the "from" date in "A to B" as the new date when we already took B.
    fields.dateOnly = date;
    touched = true;
  }
  if (duration != null) {
    fields.durationMinutes = duration;
    touched = true;
  }
  if (fmt.format) {
    fields.format = fmt.format;
    touched = true;
  }
  if (fmt.meetingUrl) {
    fields.meetingUrl = fmt.meetingUrl;
    touched = true;
  }
  const renameStage =
    text.match(/\b(?:change|rename|set)\s+(?:the\s+)?(?:stage|name)\s+(?:to|=)\s+(.+?)$/i)?.[1] ||
    (/\bchange (?:the )?stage to\b/i.test(text) ? text.match(/\bto\s+(.+?)$/i)?.[1] : null);
  if (renameStage && !/\b(time|date|minute)\b/i.test(renameStage)) {
    fields.stepName = renameStage.replace(/[.,;:!?]+$/g, "").trim().slice(0, 80);
    touched = true;
  }

  // Time cue without a parsed clock (shouldn't happen often) — still mark interview entity.
  if (!touched && /\b(time|date|duration|format|stage|interview|uhrzeit|datum)\b/i.test(text) && MUTATION_VERBS.test(text)) {
    return null;
  }
  if (!touched) return null;

  return {
    operation: "update",
    entity: "interview_step",
    hints,
    fields,
    confidence: hints.position || hints.company || hints.stage ? 0.9 : 0.7,
  };
}

function mergeSchedule(
  existing: string | null | undefined,
  dateOnly?: string | null,
  timeOnly?: string | null,
): string | null {
  const cur = existing || "";
  const curDate = /^\d{4}-\d{2}-\d{2}/.test(cur) ? cur.slice(0, 10) : "";
  const curTime = /T\d{2}:\d{2}/.test(cur) ? cur.slice(11, 16) : "";
  const nextDate = dateOnly || curDate;
  const nextTime = timeOnly || curTime || "09:00";
  if (!nextDate) return existing ?? null;
  return `${nextDate}T${nextTime}:00`;
}

function pickStep(
  app: Application,
  hints: MutationTargetHints,
  active: ActiveInterviewEntity | null,
): InterviewStep | null {
  const steps = app.interview_steps || [];
  if (!steps.length) return null;

  if (hints.stepId) {
    const byId = steps.find((s) => s.id === hints.stepId);
    if (byId) return byId;
  }

  if (hints.stage) {
    const sn = norm(hints.stage);
    const byStage = steps.filter((s) => {
      const name = norm(s.short_name || s.title);
      return name === sn || name.includes(sn) || sn.includes(name);
    });
    if (byStage.length === 1) return byStage[0];
    if (byStage.length > 1 && hints.fromDate) {
      const d = byStage.find((s) => s.scheduled_at?.slice(0, 10) === hints.fromDate);
      if (d) return d;
    }
    if (byStage.length) return byStage[byStage.length - 1];
  }

  if (hints.fromDate) {
    const byDate = steps.filter((s) => s.scheduled_at?.slice(0, 10) === hints.fromDate);
    if (byDate.length === 1) return byDate[0];
  }

  if (hints.ordinal != null && hints.ordinal >= 0 && hints.ordinal < steps.length) {
    return steps[hints.ordinal];
  }

  if (active && active.applicationId === app.id) {
    const cur = steps.find((s) => s.id === active.stepId);
    if (cur) return cur;
  }

  // Prefer upcoming/latest scheduled step, else last step.
  const scheduled = [...steps].filter((s) => s.scheduled_at).sort((a, b) => (a.scheduled_at || "").localeCompare(b.scheduled_at || ""));
  if (scheduled.length) return scheduled[scheduled.length - 1];
  return steps[steps.length - 1];
}

function scoreAppsForHints(
  apps: Application[],
  hints: MutationTargetHints,
  opts: { preferInterviewUpdate?: boolean } = {},
): Array<{ app: Application; score: number }> {
  return apps
    .map((app) => {
      let score = scoreApplicationMatch(app, { company: hints.company, role: hints.position });
      if (hints.applicationId && app.id === hints.applicationId) score += 50;
      if (hints.stage) {
        const sn = norm(hints.stage);
        if (app.interview_steps.some((s) => norm(s.short_name || s.title).includes(sn))) score += 2;
      }
      if (hints.fromDate) {
        if (app.interview_steps.some((s) => s.scheduled_at?.slice(0, 10) === hints.fromDate)) score += 3;
      }
      // Reschedule / interview edits: prefer live interview pipelines over rejected/withdrawn.
      if (opts.preferInterviewUpdate) {
        if (app.interview_steps.length) score += 2;
        if (app.status === "interviewing") score += 4;
        if (app.status === "applied" || app.status === "offer") score += 1;
        if (app.status === "rejected" || app.status === "withdrawn") score -= 5;
      }
      return { app, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || b.app.updated_at.localeCompare(a.app.updated_at));
}

/**
 * Resolve draft against applications + conversation context.
 * Explicit message hints override older activeInterview focus.
 */
export function resolveMutation(draft: MutationDraft, ctx: MutationContext): MutationResolution | null {
  const hints = { ...draft.hints };
  const explicitTarget = Boolean(hints.position || hints.company || hints.stage || hints.fromDate || hints.ordinal != null);

  // Ordinal against last interview list takes priority when user said "the second one".
  if (hints.ordinal != null && ctx.lastInterviewList?.length && !hints.position) {
    const item = ctx.lastInterviewList[hints.ordinal];
    if (item) {
      hints.applicationId = item.appId;
      hints.stepId = item.stepId;
      hints.company = hints.company || item.company;
      hints.position = hints.position || item.role;
    }
  }

  const preferInterviewUpdate = draft.entity === "interview_step";
  let scored = scoreAppsForHints(ctx.applications, hints, { preferInterviewUpdate });

  // Fall back to conversation focus only when the message didn't name another target.
  if (!scored.length && !explicitTarget && ctx.activeInterview) {
    const app = ctx.applications.find((a) => a.id === ctx.activeInterview!.applicationId);
    if (app) scored = [{ app, score: 5 }];
    hints.applicationId = ctx.activeInterview.applicationId;
    hints.stepId = ctx.activeInterview.stepId;
  }

  if (!scored.length && !explicitTarget && ctx.lastFocusedCompany) {
    scored = scoreAppsForHints(ctx.applications, { ...hints, company: ctx.lastFocusedCompany }, { preferInterviewUpdate });
  }

  if (!scored.length && hints.fromDate) {
    const byDate = ctx.applications.filter((a) =>
      a.interview_steps.some((s) => s.scheduled_at?.slice(0, 10) === hints.fromDate),
    );
    if (byDate.length === 1) scored = [{ app: byDate[0], score: 4 }];
  }

  // No explicit target at all → use active interview entity.
  if (!scored.length && ctx.activeInterview) {
    const app = ctx.applications.find((a) => a.id === ctx.activeInterview!.applicationId);
    if (app) {
      scored = [{ app, score: 5 }];
      hints.applicationId = ctx.activeInterview.applicationId;
      hints.stepId = ctx.activeInterview.stepId;
    }
  }

  if (!scored.length) return null;

  const top = scored[0];
  let ambiguous = scored.filter((s) => s.score === top.score).map((s) => s.app);

  // Same company, multiple roles: prefer active interview at that company when position wasn't named.
  if (ambiguous.length > 1 && !hints.position && !hints.applicationId && ctx.activeInterview) {
    const activeHit = ambiguous.find((a) => a.id === ctx.activeInterview!.applicationId);
    if (activeHit) {
      ambiguous = [activeHit];
    }
  }

  if (ambiguous.length > 1 && !hints.applicationId) {
    return {
      kind: "clarify",
      question: `I found several matches. Which application should I update?`,
      candidates: ambiguous.slice(0, 6),
    };
  }

  const app = ambiguous[0] || top.app;
  if (draft.entity === "application" || draft.operation === "set_status") {
    return {
      operation: draft.operation,
      entity: "application",
      application: app,
      patch: {},
      status: draft.fields.status,
      result: draft.fields.result,
      confidence: draft.confidence,
    };
  }

  const step = pickStep(app, hints, explicitTarget ? null : ctx.activeInterview);
  if (!step) {
    return {
      kind: "clarify",
      question: `${app.company_name} — ${app.vacancy_title} has no interview steps yet. Should I add one?`,
      candidates: [app],
    };
  }

  const patch: InterviewStepPatch = {};
  if (draft.fields.notesAppend) patch.notesAppend = draft.fields.notesAppend;
  if (draft.fields.durationMinutes != null) patch.durationMinutes = draft.fields.durationMinutes;
  if (draft.fields.stepName) patch.stepName = draft.fields.stepName;
  if (draft.fields.format) patch.format = draft.fields.format;
  if (draft.fields.meetingUrl) patch.meetingUrl = draft.fields.meetingUrl;
  if (draft.fields.dateOnly || draft.fields.timeOnly) {
    patch.scheduledAt = mergeSchedule(step.scheduled_at, draft.fields.dateOnly, draft.fields.timeOnly);
  }

  if (draft.operation === "delete") {
    return {
      operation: "delete",
      entity: "interview_step",
      application: app,
      step,
      patch: {},
      confidence: draft.confidence,
    };
  }

  if (!Object.keys(patch).length && draft.operation !== "append_note") return null;

  return {
    operation: draft.operation,
    entity: "interview_step",
    application: app,
    step,
    patch,
    confidence: draft.confidence,
  };
}

export function mutationToAction(resolved: ResolvedMutation, sourceText: string): AssistantAction {
  const id = Math.random().toString(36).slice(2, 10);
  if (resolved.operation === "set_status" && resolved.status) {
    return {
      id,
      type: "UPDATE_APPLICATION_STATUS",
      sourceText,
      requiresConfirmation: false,
      company: resolved.application.company_name,
      role: resolved.application.vacancy_title,
      status: resolved.status,
      result: resolved.result,
      date: todayIso(),
    };
  }
  if (resolved.operation === "delete" && resolved.step) {
    return {
      id,
      type: "DELETE_INTERVIEW_STEP",
      sourceText,
      requiresConfirmation: true,
      applicationId: resolved.application.id,
      stepId: resolved.step.id,
    };
  }
  if (!resolved.step) {
    throw new Error("Interview step required for this mutation.");
  }
  return {
    id,
    type: "UPDATE_INTERVIEW_STEP",
    sourceText,
    requiresConfirmation: false,
    applicationId: resolved.application.id,
    stepId: resolved.step.id,
    patch: resolved.patch,
  };
}

/** End-to-end: text → resolved mutation (or clarify / null). */
export function interpretMutation(text: string, ctx: MutationContext): MutationResolution | null {
  const draft = extractMutationDraft(text, ctx.applications);
  if (!draft) return null;
  return resolveMutation(draft, ctx);
}

export function entityFromResolved(resolved: ResolvedMutation): ActiveInterviewEntity | null {
  if (!resolved.step) return null;
  return activeEntityFromStep(
    resolved.application.id,
    resolved.application.company_name,
    resolved.application.vacancy_title,
    resolved.step,
  );
}
