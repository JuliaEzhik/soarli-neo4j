/**
 * Applications tracker model, ported 1:1 from Memoway (app/models/job_application.py):
 * JobApplication + InterviewStep + InterviewStepTask + ApplicationStatusEvent.
 * Stored as one Firestore document per application under users/{uid}/applications.
 */
import { todayIso } from "./text.ts";
import type { JobCardSnapshot } from "./types.ts";

export const APP_STATUSES = ["pre_applied", "applied", "interviewing", "offer", "rejected", "withdrawn"] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

export const APP_RESULTS = ["pending", "pass", "fail"] as const;
export type AppResult = (typeof APP_RESULTS)[number];

export const STEP_STATUSES = ["pending", "complete", "passed", "failed", "cancelled"] as const;
export type StepStatus = (typeof STEP_STATUSES)[number];

export interface StatusEvent {
  id: string;
  from_status: AppStatus | null;
  to_status: AppStatus;
  changed_at: string;
  note: string;
}

export interface StepTask {
  id: string;
  title: string;
  due_on: string | null;
  remind: boolean;
  remind_at: string;
  done: boolean;
  sort_order: number;
}

export interface InterviewStep {
  id: string;
  title: string;
  short_name: string;
  description: string;
  with_people: string;
  scheduled_at: string | null;
  duration_minutes: number | null;
  meeting_url: string;
  status: StepStatus;
  notes: string;
  interview_notes: string;
  answer_wait_days: number | null;
  answer_expected_on: string | null;
  sort_order: number;
  created_at: string;
  tasks: StepTask[];
}

export interface Application {
  id: string;
  jobId: string | null;
  company_name: string;
  vacancy_title: string;
  linkedin_url: string;
  position_url: string;
  job_description: string;
  required_skills: string[];
  status: AppStatus;
  result: AppResult;
  applied_on: string | null;
  /** Epoch ms of explicitly marking applied now; never reconstructed from a day or import. */
  appliedAt?: number;
  notes: string;
  /** Same content as the feed card (title link, company · location, summary, missing, tip, HR, message, match). */
  card: JobCardSnapshot | null;
  status_history: StatusEvent[];
  interview_steps: InterviewStep[];
  created_at: string;
  updated_at: string;
  /** Archived instead of deleted; hidden from the default tracker view. */
  archived?: boolean;
  archived_at?: string | null;
  /** Which CV version was sent, e.g. "v3 – analytics focus". */
  cv_version?: string;
  /** Names/links of documents sent (cover letter, portfolio…). Never file contents. */
  documents?: ApplicationDocument[];
  /** Graph id of the company (companyId(company_name)). */
  company_id?: string;
}

export interface ApplicationDocument {
  name: string;
  kind: "cv" | "cover_letter" | "portfolio" | "certificate" | "other";
  url?: string;
  added_at: string;
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

/** "YYYY-MM-DD" at local noon → ISO, so date-only events don't drift across timezones. */
export function dateToIso(date: string): string {
  return new Date(`${date}T12:00:00`).toISOString();
}

export function createApplication(input: {
  company_name: string;
  vacancy_title: string;
  linkedin_url?: string;
  position_url?: string;
  job_description?: string;
  required_skills?: string[];
  status?: AppStatus;
  applied_on?: string | null;
  appliedNow?: boolean;
  card?: JobCardSnapshot | null;
  jobId?: string | null;
  now?: Date;
}): Omit<Application, "id"> {
  const now = input.now ?? new Date();
  const status = input.status ?? "applied";
  const appliedOn = input.applied_on ?? (status === "applied" ? todayIso(now) : null);
  const appliedNow = status === "applied" && input.appliedNow && input.applied_on == null;
  return {
    jobId: input.jobId ?? null,
    company_name: input.company_name,
    vacancy_title: input.vacancy_title,
    linkedin_url: input.linkedin_url ?? "",
    position_url: input.position_url ?? "",
    job_description: input.job_description ?? "",
    required_skills: input.required_skills ?? [],
    status,
    result: "pending",
    applied_on: appliedOn,
    ...(appliedNow ? { appliedAt: now.getTime() } : {}),
    notes: "",
    card: input.card ?? null,
    status_history: [
      { id: newId(), from_status: null, to_status: status, changed_at: appliedOn && !appliedNow ? dateToIso(appliedOn) : now.toISOString(), note: "" },
    ],
    interview_steps: [],
    created_at: now.toISOString(),
    updated_at: now.toISOString(),
  };
}

export function changeStatus(app: Application, to: AppStatus, opts: { date?: string; appliedNow?: boolean; result?: AppResult; now?: Date } = {}): Application {
  const now = opts.now ?? new Date();
  const changed_at = opts.date ? dateToIso(opts.date) : now.toISOString();
  let history: StatusEvent[];
  if (app.status !== to) history = [...app.status_history, { id: newId(), from_status: app.status, to_status: to, changed_at, note: "" }];
  else if (opts.date && app.status_history.length)
    // Same status with a new date re-dates the latest event (Memoway `update` behaviour).
    history = app.status_history.map((e, i, arr) => (i === arr.length - 1 ? { ...e, changed_at } : e));
  else history = app.status_history;
  const next: Application = {
    ...app,
    status: to,
    result: opts.result ?? app.result,
    applied_on: to === "applied" && !app.applied_on ? (opts.date ?? todayIso(now)) : app.applied_on,
    status_history: history,
    updated_at: now.toISOString(),
  };
  if (to === "applied" && app.status === "pre_applied" && !app.applied_on && app.appliedAt == null && opts.appliedNow && !opts.date) next.appliedAt = now.getTime();
  if (to === "applied" && app.status === to && opts.date) delete next.appliedAt;
  return next;
}

export function updateStatusEventDate(app: Application, eventId: string, date: string): Application {
  const next = { ...app, status_history: app.status_history.map((e) => (e.id === eventId ? { ...e, changed_at: dateToIso(date) } : e)) };
  if (app.status_history.some((e) => e.id === eventId && e.to_status === "applied")) delete next.appliedAt;
  return next;
}

/** Memoway rule: keep at least one status on the roadmap; current status follows the last event. */
export function deleteStatusEvent(app: Application, eventId: string): Application {
  if (app.status_history.length <= 1) throw new Error("Keep at least one status on the roadmap.");
  const idx = app.status_history.findIndex((e) => e.id === eventId);
  if (idx < 0) return app;
  const removed = app.status_history[idx];
  const history = app.status_history
    .map((e, i) => (i === idx + 1 ? { ...e, from_status: removed.from_status } : e))
    .filter((e) => e.id !== eventId);
  const next = { ...app, status_history: history, status: history[history.length - 1].to_status };
  if (removed.to_status === "applied") delete next.appliedAt;
  return next;
}

export function emptyStep(sortOrder: number, now = new Date()): InterviewStep {
  return {
    id: newId(),
    title: "",
    short_name: "",
    description: "",
    with_people: "",
    scheduled_at: null,
    duration_minutes: null,
    meeting_url: "",
    status: "pending",
    notes: "",
    interview_notes: "",
    answer_wait_days: null,
    answer_expected_on: null,
    sort_order: sortOrder,
    created_at: now.toISOString(),
    tasks: [],
  };
}

export function upsertStep(app: Application, step: InterviewStep): Application {
  if (app.status === "rejected" && !app.interview_steps.some((s) => s.id === step.id)) {
    throw new Error("This application was rejected — new interview steps can’t be added.");
  }
  const name = (step.short_name || step.title).trim();
  if (!name) throw new Error("Interview step needs a short name.");
  const clean = { ...step, short_name: name.slice(0, 80), title: (step.title || name).slice(0, 180), meeting_url: normalizeMeetingUrl(step.meeting_url) };
  if (clean.meeting_url && !isHttpUrl(clean.meeting_url)) throw new Error("Meeting link must start with http:// or https://.");
  const exists = app.interview_steps.some((s) => s.id === step.id);
  const steps = exists ? app.interview_steps.map((s) => (s.id === step.id ? clean : s)) : [...app.interview_steps, { ...clean, sort_order: clean.sort_order || app.interview_steps.length + 1 }];
  return { ...app, interview_steps: steps };
}

export function deleteStep(app: Application, stepId: string): Application {
  return { ...app, interview_steps: app.interview_steps.filter((s) => s.id !== stepId) };
}

export function isHttpUrl(value: string): boolean {
  return /^https?:\/\//i.test(value.trim());
}

export function normalizeMeetingUrl(raw: string): string {
  const url = raw.trim();
  if (!url || isHttpUrl(url)) return url;
  if (/^[\w.-]+\.[a-z]{2,}([/:].*)?$/i.test(url)) return `https://${url}`;
  return url;
}

function startOfDayMs(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function daysBetween(fromIso: string | null, toIso: string | null): number | null {
  const a = startOfDayMs(fromIso);
  const b = startOfDayMs(toIso);
  if (a == null || b == null) return null;
  return Math.round((b - a) / 86400000);
}

export function daysInCurrentStatus(app: Application, now = new Date()): number | null {
  const last = [...app.status_history].sort((a, b) => Date.parse(a.changed_at) - Date.parse(b.changed_at)).at(-1);
  return last ? daysBetween(last.changed_at, now.toISOString()) : null;
}

export type RoadmapItem =
  | { kind: "status"; id: string; at: string; event: StatusEvent; sortDay: number; sortTie: number }
  | { kind: "step"; id: string; at: string; step: InterviewStep; sortDay: number; sortTie: number };

/** Same ordering as Memoway: by calendar day, statuses before steps on the same day. */
export function buildRoadmapItems(app: Application): RoadmapItem[] {
  const statusItems: RoadmapItem[] = app.status_history.map((event, idx) => ({
    kind: "status",
    id: event.id,
    at: event.changed_at,
    event,
    sortDay: startOfDayMs(event.changed_at) ?? idx,
    sortTie: idx,
  }));
  const stepItems: RoadmapItem[] = app.interview_steps.map((step, idx) => ({
    kind: "step",
    id: step.id,
    at: step.scheduled_at || step.created_at,
    step,
    sortDay: startOfDayMs(step.scheduled_at || step.created_at) ?? Date.now(),
    sortTie: 1_000_000_000 + (step.sort_order || 0) * 1_000 + idx,
  }));
  return [...statusItems, ...stepItems].sort((a, b) => (a.sortDay !== b.sortDay ? a.sortDay - b.sortDay : a.sortTie - b.sortTie));
}

export function currentRoadmapKey(app: Application, items: RoadmapItem[]): string {
  if (!items.length) return "";
  const last = items[items.length - 1];
  if (["rejected", "offer", "withdrawn"].includes(app.status)) return `${last.kind}-${last.id}`;
  const pending = items.find((i) => i.kind === "step" && i.step.status === "pending");
  if (pending) return `step-${pending.id}`;
  const waiting = items.find((i) => i.kind === "step" && i.step.status === "complete");
  if (waiting) return `step-${waiting.id}`;
  return `${last.kind}-${last.id}`;
}

export function trackerTotals(apps: Application[]): Record<AppStatus, number> & { all: number } {
  const totals = Object.fromEntries(APP_STATUSES.map((s) => [s, 0])) as Record<AppStatus, number>;
  apps.forEach((a) => (totals[a.status] += 1));
  return { ...totals, all: apps.length };
}
