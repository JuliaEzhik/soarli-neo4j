import {
  assertCloudSafe,
  buildAnonymizedProfile,
  buildCloudPreview,
  createApplication,
  extractProfileFacts,
  isAnswerScopeFresh,
  ROUTES,
  todayIso,
  type Application,
  type InterviewStep,
  type Job,
} from "@soarli/core";
import { formatDateTime } from "../../components/tracker/dates.ts";
import { CloudDeclined, interviewPrepBriefing, researchCompany } from "../cloud.ts";
import { formatCloudAiError } from "./cloudErrors.ts";
import { appendAudit } from "./audit.ts";
import { confirmationReason, validateAction } from "./actions.ts";
import { executeAssistantAction } from "./executor.ts";
import {
  analyzeRecruitingEmail,
  findDuplicateInterview,
  looksLikePastedRecruitingEmail,
  suggestInterviewStageName,
  type RecruitingEmailIntel,
} from "./emailIntel.ts";
import {
  extractCompanyFromLetter,
  extractRoleFromLetter,
  isAppliedDateQuestion,
  isContextualFollowUp,
  isPlausibleCompanyName,
  extractInterviewSchedule,
  looksLikeJobTitle,
  looksLikePersonName,
  normalizeClockTime,
  parseCompanyClarification,
  parseInterviewMessage,
  planActionFromText,
} from "./parser.ts";
import { openBoardJobs, uniqueOpenBoardJobForCompany } from "./matchers.ts";
import { guardScopeAsync } from "./scopeGuard.ts";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { FeedDoc } from "../data.ts";
import type {
  ActionAuditRecord,
  AssistantAction,
  AssistantChoiceOption,
  AssistantMessage,
  AssistantRichContent,
  ActiveInterviewEntity,
  LastInterviewListItem,
  PendingApplyConfirmState,
  PendingInterviewState,
  PendingRejectionState,
} from "./types.ts";
import { activeEntityFromStep, looksLikeContextualFollowUp, parseInterviewFollowUp } from "./interviewFollowUp.ts";
import {
  entityFromResolved,
  interpretMutation,
  looksLikeMutationRequest,
  looksLikeTrackerMutation,
  mutationToAction,
  type MutationClarify,
  type ResolvedMutation,
} from "./mutationIntent.ts";

export interface AssistantRuntimeState {
  pendingConfirmation: AssistantAction | null;
  actionAudit: ActionAuditRecord[];
  pendingTemporaryClarification: AssistantAction | null;
  /** Partial CREATE_APPLICATION waiting for company and/or role from the next message. */
  pendingIncompleteCreate: Extract<AssistantAction, { type: "CREATE_APPLICATION" }> | null;
  /** Multi-step rejection-email confirmation flow. */
  pendingRejection: PendingRejectionState | null;
  /** Multi-step application-received confirmation email flow. */
  pendingApplyConfirm: PendingApplyConfirmState | null;
  /** Multi-step interview-invitation email flow. */
  pendingInterview: PendingInterviewState | null;
  /** Company from the last successful application-focused reply (for short follow-ups). */
  lastFocusedCompany: string | null;
  /** Last numbered interview list shown in chat (for “the first one” / prep). */
  lastInterviewList: LastInterviewListItem[] | null;
  /** 0-based index into lastInterviewList when user focuses one item. */
  lastInterviewFocusIndex: number | null;
  /** Last successfully created/updated interview step (real DB ids). */
  activeInterview: ActiveInterviewEntity | null;
  /** Phase 3: on-device follow-up focus (intents, list items, offers). */
  conversationFocus?: import("@soarli/core").ConversationFocus | null;
}

/** Matches OpenAI / ChatGPT client default request timeout (10 minutes). */
export const ASSISTANT_TURN_TIMEOUT_MS = 10 * 60 * 1000;

export interface TurnInput {
  text: string;
  ctx: SoarliContext;
  applications: Application[];
  feeds: FeedDoc[];
  jobs: Job[];
  runtime: AssistantRuntimeState;
  /** Recent chat messages — used to recover the last mentioned company for follow-ups. */
  recentMessages?: AssistantMessage[];
  /** Stop / timeout — when aborted, the turn should exit soon. */
  signal?: AbortSignal;
}

export function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const reason = signal.reason;
    throw reason instanceof Error ? reason : new DOMException("Stopped", "AbortError");
  }
}

export interface TurnOutput {
  reply: AssistantMessage;
  runtime: AssistantRuntimeState;
}

function msg(text: string, status: AssistantMessage["status"] = "done", rich?: AssistantRichContent): AssistantMessage {
  return { id: Math.random().toString(36).slice(2, 10), role: "assistant", text, at: Date.now(), status, rich };
}

function choices(options: AssistantChoiceOption[]): AssistantRichContent {
  return { kind: "choices", choices: options };
}

function yesNo(): AssistantRichContent {
  return choices([
    { id: "yes", label: "Yes", value: "yes" },
    { id: "no", label: "No", value: "no" },
  ]);
}

function richFromExecData(data: unknown): AssistantRichContent | undefined {
  if (!data || typeof data !== "object") return undefined;
  const d = data as { kind?: string; items?: unknown };
  if (d.kind === "fitCompare" && Array.isArray(d.items)) return data as AssistantRichContent;
  return undefined;
}

function normTitle(s: string): string {
  return s
    .toLowerCase()
    .replace(/\((m\/w\/d|f\/m\/d|m\/f\/d|w\/m\/d)\)/g, "")
    .replace(/[\/–—-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchAppsForRejection(applications: Application[], role: string, company: string): Application[] {
  const r = normTitle(role);
  const c = company.trim().toLowerCase();
  return applications.filter((a) => {
    const ar = normTitle(a.vacancy_title);
    const ac = a.company_name.toLowerCase();
    const roleHit = !r || ar === r || ar.includes(r) || r.includes(ar);
    const companyHit = !c || ac === c || ac.includes(c) || c.includes(ac);
    return roleHit && companyHit && (r || c);
  });
}

function parseLooseDate(text: string): string | null {
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso) return iso[1];
  const dmy = text.match(/\b(\d{1,2})[./](\d{1,2})[./](\d{4})\b/);
  if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  const named = text.match(
    /\b((?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*)\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i,
  );
  if (named) {
    const fromLetter = extractInterviewSchedule(named[0].includes(named[3] || "") ? named[0] : `${named[1]} ${named[2]}${named[3] ? `, ${named[3]}` : ""}`);
    if (fromLetter?.date) return fromLetter.date;
    const year = named[3] || String(new Date().getFullYear());
    const ms = Date.parse(`${named[1]} ${named[2]}, ${year}`);
    if (!Number.isNaN(ms)) {
      const d = new Date(ms);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }
  }
  const relative = text.trim().toLowerCase();
  if (/^(today|now)\b/.test(relative)) return todayIso();
  if (/^yesterday\b/.test(relative)) {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return todayIso(d);
  }
  const daysAgo = relative.match(/^(\d+)\s+days?\s+ago\b/);
  if (daysAgo) {
    const d = new Date();
    d.setDate(d.getDate() - Number(daysAgo[1]));
    return todayIso(d);
  }
  return null;
}

async function createTrackedApplication(
  input: TurnInput,
  company: string,
  role: string,
  appliedOn: string,
  sourceText: string,
): Promise<TurnOutput> {
  const createAction: AssistantAction = {
    id: Math.random().toString(36).slice(2, 10),
    type: "CREATE_APPLICATION",
    sourceText,
    requiresConfirmation: false,
    company,
    role,
    appliedOn,
    notes: "",
    positionUrl: "",
  };
  const created = await executeAssistantAction({
    ctx: input.ctx,
    applications: input.applications,
    feeds: input.feeds,
    jobs: input.jobs,
    action: createAction,
    confirmationObtained: false,
  });
  const auditRows = await appendAudit(input.ctx.services.local, created.audit);
  return {
    reply: msg(
      created.result.ok
        ? `Created application: ${company} — ${role} (applied ${appliedOn}).`
        : created.result.summary,
      created.result.ok ? "done" : "error",
    ),
    runtime: {
      ...input.runtime,
      pendingRejection: null,
      pendingApplyConfirm: null,
      pendingInterview: null,
      pendingIncompleteCreate: null,
      actionAudit: auditRows,
      lastFocusedCompany: company,
    },
  };
}

function buildInterviewScheduledAt(date: string, time: string, sourceText?: string): string {
  if (sourceText) {
    const fromLetter = extractInterviewSchedule(sourceText);
    if (fromLetter?.scheduledAt) return fromLetter.scheduledAt;
  }
  const dRaw = date.trim();
  const tRaw = time.trim();
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dRaw) ? dRaw : parseLooseDate(dRaw) || "";
  if (!d) return "";
  const clock = tRaw ? normalizeClockTime(tRaw) || (/^\d{1,2}:\d{2}/.test(tRaw) ? tRaw.slice(0, 5) : null) : null;
  if (clock) return `${d}T${clock}:00`;
  return `${d}T09:00:00`;
}

function interviewConfirmText(pending: PendingInterviewState, applications: Application[]): string {
  const app =
    (pending.selectedAppId && applications.find((a) => a.id === pending.selectedAppId)) ||
    matchAppsForRejection(applications, pending.role, pending.company)[0];
  const stage = suggestInterviewStageName(app ?? null, pending.stageName);
  const bits = [
    `I’ve identified an invitation for ${stage} at ${pending.company || "the company"} for the ${pending.role || "open"} position.`,
    app ? `I’ve found the matching application (${app.company_name} — ${app.vacancy_title}).` : "",
    pending.notes ? pending.notes.split("\n")[0] : "",
    "Should I add this as a new stage?",
  ].filter(Boolean);
  return bits.join("\n\n");
}

async function executeInterviewAdd(
  input: TurnInput,
  pending: PendingInterviewState,
  appsOverride?: Application[],
): Promise<TurnOutput> {
  const apps = appsOverride ?? input.applications;
  const hits = pending.selectedAppId
    ? apps.filter((a) => a.id === pending.selectedAppId)
    : matchAppsForRejection(apps, pending.role, pending.company);
  const app = hits[0];
  if (!app) {
    return {
      reply: msg(
        `I couldn’t find ${pending.company || "this company"} — ${pending.role || "this role"} in your tracker. Should I create this application and add the interview step?`,
        "done",
        yesNo(),
      ),
      runtime: { ...input.runtime, pendingInterview: { ...pending, stage: "askCreate" } },
    };
  }
  const stageName = suggestInterviewStageName(app, pending.stageName);
  const scheduledAt = pending.scheduledAt || null;
  if (findDuplicateInterview(app, stageName, scheduledAt, pending.meetingUrl)) {
    return {
      reply: msg(
        `You already have “${stageName}” on ${app.company_name} — ${app.vacancy_title}. I didn’t add a duplicate.`,
      ),
      runtime: { ...input.runtime, pendingInterview: null, lastFocusedCompany: app.company_name },
    };
  }
  const action: AssistantAction = {
    id: Math.random().toString(36).slice(2, 10),
    type: "ADD_INTERVIEW",
    sourceText: pending.sourceText,
    requiresConfirmation: false,
    company: app.company_name,
    role: app.vacancy_title,
    stepName: stageName,
    scheduledAt,
    durationMinutes: pending.durationMinutes,
    meetingUrl: pending.meetingUrl,
    withPeople: pending.withPeople,
    notes: pending.notes,
  };
  const exec = await executeAssistantAction({
    ctx: input.ctx,
    applications: apps,
    feeds: input.feeds,
    jobs: input.jobs,
    action,
    confirmationObtained: true,
  });
  const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
  const noteLine = pending.notes ? `\n\nNote:\n${pending.notes}` : "";
  const created =
    exec.result.ok && exec.result.data && typeof exec.result.data === "object" && "step" in exec.result.data
      ? (exec.result.data as { app: Application; step: { id: string; short_name: string; title: string; scheduled_at: string | null; duration_minutes: number | null; meeting_url: string; notes?: string } })
      : null;
  const fallbackApp = exec.audit.nextApp;
  const fallbackStep =
    created?.step ||
    fallbackApp?.interview_steps.find((s) => (s.short_name || s.title) === stageName) ||
    fallbackApp?.interview_steps[fallbackApp.interview_steps.length - 1] ||
    null;
  const activeInterview =
    fallbackApp && fallbackStep
      ? activeEntityFromStep(fallbackApp.id, fallbackApp.company_name, fallbackApp.vacancy_title, fallbackStep)
      : input.runtime.activeInterview;
  return {
    reply: msg(
      exec.result.ok
        ? `Added “${stageName}” to ${app.company_name} — ${app.vacancy_title}.${noteLine}`
        : `I matched ${app.company_name} — ${app.vacancy_title} for “${stageName}”, but couldn’t save the update. ${exec.result.summary}`,
      exec.result.ok ? "done" : "error",
    ),
    runtime: {
      ...input.runtime,
      pendingInterview: null,
      pendingRejection: null,
      pendingApplyConfirm: null,
      actionAudit: auditRows,
      lastFocusedCompany: app.company_name,
      activeInterview,
      lastInterviewList: activeInterview
        ? [
            {
              appId: activeInterview.applicationId,
              company: activeInterview.company,
              role: activeInterview.position,
              stepId: activeInterview.stepId,
              stepName: activeInterview.stage,
              scheduledAt: activeInterview.scheduledAt,
            },
          ]
        : input.runtime.lastInterviewList,
      lastInterviewFocusIndex: activeInterview ? 0 : input.runtime.lastInterviewFocusIndex,
    },
  };
}

/** Create missing app (applied + date) → interviewing + interview step. */
async function createThenAddInterview(input: TurnInput, pending: PendingInterviewState, appliedOn: string): Promise<TurnOutput> {
  const company = pending.company.trim();
  const role = pending.role.trim();
  const createAction: AssistantAction = {
    id: Math.random().toString(36).slice(2, 10),
    type: "CREATE_APPLICATION",
    sourceText: pending.sourceText,
    requiresConfirmation: false,
    company,
    role,
    appliedOn,
    notes: "",
    positionUrl: "",
  };
  const created = await executeAssistantAction({
    ctx: input.ctx,
    applications: input.applications,
    feeds: input.feeds,
    jobs: input.jobs,
    action: createAction,
    confirmationObtained: false,
  });
  const auditRows = await appendAudit(input.ctx.services.local, created.audit);
  // Duplicate create still returns touchedApplicationId — reuse that app for the interview step.
  const createdId = created.result.touchedApplicationId;
  if (!createdId) {
    return {
      reply: msg(created.result.summary || `I couldn’t create ${company} — ${role}.`, "error"),
      runtime: {
        ...input.runtime,
        pendingInterview: null,
        actionAudit: auditRows,
        lastFocusedCompany: company,
      },
    };
  }

  const existing = input.applications.find((a) => a.id === createdId);
  const stub = existing
    ? { ...existing }
    : {
        ...createApplication({
          company_name: company,
          vacancy_title: role,
          status: "applied",
          applied_on: appliedOn,
        }),
        id: createdId,
      };
  const createdFresh = created.result.ok;
  const stageName = suggestInterviewStageName(stub, pending.stageName);
  const addOut = await executeInterviewAdd(
    { ...input, runtime: { ...input.runtime, actionAudit: auditRows } },
    {
      ...pending,
      selectedAppId: stub.id,
      stageName,
      stage: "confirmAdd",
    },
    [...input.applications, stub],
  );
  const noteLine = pending.notes ? `\n\nNote:\n${pending.notes}` : "";
  const createdLine = createdFresh
    ? `Created ${company} — ${role} (applied ${appliedOn})`
    : `Using existing ${company} — ${role} (applied ${appliedOn || existing?.applied_on || "unknown"})`;
  if (addOut.reply.status === "error" || !/Added/i.test(addOut.reply.text)) {
    return {
      reply: msg(`${createdLine}. ${addOut.reply.text}`, addOut.reply.status),
      runtime: addOut.runtime,
    };
  }
  return {
    reply: msg(`${createdLine}, set it to interviewing, and added “${stageName}”.${noteLine}`),
    runtime: addOut.runtime,
  };
}

async function continueInterviewPending(input: TurnInput, pending: PendingInterviewState): Promise<TurnOutput> {
  const company = pending.company.trim();
  const role = pending.role.trim();
  if (!company) {
    return {
      reply: msg(
        role
          ? `I’ve identified an interview invitation for “${role}”, but I couldn’t determine which company this belongs to.\n\nWhich company is this interview for?`
          : "I’ve identified an interview invitation, but I couldn’t determine which company this belongs to.\n\nWhich company is this interview for?",
      ),
      runtime: { ...input.runtime, pendingInterview: { ...pending, stage: "askCompany" } },
    };
  }
  if (!role) {
    return {
      reply: msg(`Got ${company}. Which role/position is this interview for?`),
      runtime: {
        ...input.runtime,
        pendingInterview: { ...pending, company, stage: "askRole" },
        lastFocusedCompany: company,
      },
    };
  }
  const hits = matchAppsForRejection(input.applications, role, company);
  if (hits.length > 1) {
    return {
      reply: msg(
        "I found several matching applications. Which one is this interview for?",
        "done",
        choices(
          hits.map((a) => ({
            id: a.id,
            label: `${a.company_name} — ${a.vacancy_title}`,
            value: `interview-app:${a.id}`,
          })),
        ),
      ),
      runtime: {
        ...input.runtime,
        pendingInterview: {
          ...pending,
          stage: "chooseApp",
          candidates: hits.map((a) => ({ id: a.id, company: a.company_name, role: a.vacancy_title })),
        },
      },
    };
  }
  if (hits.length === 0) {
    return {
      reply: msg(
        `I couldn’t find ${company} — ${role} in your tracker. Should I create this application and add the interview step?`,
        "done",
        yesNo(),
      ),
      runtime: { ...input.runtime, pendingInterview: { ...pending, stage: "askCreate" } },
    };
  }
  const app = hits[0];
  const stageName = suggestInterviewStageName(app, pending.stageName);
  const next: PendingInterviewState = {
    ...pending,
    company: app.company_name,
    role: app.vacancy_title,
    selectedAppId: app.id,
    stageName,
    stage: "confirmAdd",
    candidates: [{ id: app.id, company: app.company_name, role: app.vacancy_title }],
  };
  // Clear match + enough detail: add automatically (user can undo).
  return executeInterviewAdd(input, next);
}

async function startFromRecruitingIntel(
  input: TurnInput,
  sourceText: string,
  intel: RecruitingEmailIntel,
): Promise<TurnOutput> {
  const letterCompany = extractCompanyFromLetter(sourceText) || "";
  let company = intel.company.trim();
  let role = intel.role.trim();
  // Prefer letter org (e.g. "Alexander Thamm GmbH") over AI mistaking a signer ("Janine Sauer") for the company.
  if (!isPlausibleCompanyName(company) || looksLikePersonName(company)) company = "";
  if (letterCompany) {
    const letterIsOrg = /\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|Group)\b/i.test(letterCompany);
    const aiIsOrg = /\b(GmbH|AG|Inc\.?|Ltd\.?|LLC|Corp\.?|SE|KG|UG|Group)\b/i.test(company);
    if (!company || looksLikePersonName(intel.company) || (letterIsOrg && !aiIsOrg)) {
      company = letterCompany;
    }
  }
  if (!role) role = extractRoleFromLetter(sourceText) || "";
  if (!company && role) {
    const byRole = matchAppsForRejection(input.applications, role, "");
    if (byRole.length === 1) company = byRole[0].company_name;
  }

  const clearOthers = {
    pendingIncompleteCreate: null as null,
    pendingRejection: null as PendingRejectionState | null,
    pendingApplyConfirm: null as PendingApplyConfirmState | null,
    pendingInterview: null as PendingInterviewState | null,
  };

  if (intel.category === "rejection") {
    const pending: PendingRejectionState = {
      stage: "confirmIsRejection",
      sourceText,
      role,
      company,
      rejectionDate: todayIso(),
      candidates: [],
    };
    const hits = matchAppsForRejection(input.applications, role, company);
    if (hits.length === 1) {
      const app = hits[0];
      const action: AssistantAction = {
        id: Math.random().toString(36).slice(2, 10),
        type: "PROCESS_REJECTION_MESSAGE",
        sourceText,
        requiresConfirmation: false,
        company: app.company_name,
        role: app.vacancy_title,
        date: todayIso(),
        notes: sourceText.slice(0, 2000),
      };
      const exec = await executeAssistantAction({
        ctx: input.ctx,
        applications: input.applications,
        feeds: input.feeds,
        jobs: input.jobs,
        action,
        confirmationObtained: true,
      });
      const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
      return {
        reply: msg(
          exec.result.ok
            ? `I’ve identified a rejection for ${app.company_name} — ${app.vacancy_title} and marked it as rejected.`
            : `I’ve identified a rejection for ${app.company_name} — ${app.vacancy_title}, but couldn’t save the update. ${exec.result.summary}`,
          exec.result.ok ? "done" : "error",
        ),
        runtime: {
          ...input.runtime,
          ...clearOthers,
          actionAudit: auditRows,
          lastFocusedCompany: app.company_name,
        },
      };
    }
    const next = rejectionAfterConfirm(pending, input.applications);
    return {
      reply: msg(
        [
          role || company
            ? `I’ve identified a rejection${company ? ` from ${company}` : ""}${role ? ` for “${role}”` : ""}.`
            : "I’ve identified a rejection email.",
          next.reply.text,
        ]
          .filter(Boolean)
          .join("\n\n"),
        "done",
        next.reply.rich,
      ),
      runtime: {
        ...input.runtime,
        ...clearOthers,
        pendingRejection: next.pending,
      },
    };
  }

  if (intel.category === "confirmation") {
    const pending: PendingApplyConfirmState = {
      stage: "confirmIsApplyConfirm",
      sourceText,
      role,
      company,
    };
    const next = continueApplyConfirm(pending, input.applications);
    const intro =
      company || role
        ? `I’ve identified an application confirmation${company ? ` from ${company}` : ""}${role ? ` for “${role}”` : ""}.`
        : "I’ve identified an application confirmation email.";
    return {
      reply: msg([intro, next.reply.text].join("\n\n"), "done", next.reply.rich),
      runtime: {
        ...input.runtime,
        ...clearOthers,
        pendingApplyConfirm: next.pending,
      },
    };
  }

  if (intel.category === "interview") {
    const schedule = extractInterviewSchedule(sourceText);
    const scheduledAt =
      schedule?.scheduledAt || buildInterviewScheduledAt(intel.interviewDate, intel.interviewTime, sourceText);
    const durationMinutes = schedule?.durationMinutes ?? null;
    const stageName =
      intel.stageName ||
      sourceText.match(/\b((?:initial|first|second|third|final|hr|technical|tech|screening)\s+interview)\b/i)?.[1] ||
      "";
    const whenNote =
      scheduledAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(scheduledAt)
        ? `When: ${scheduledAt.slice(0, 10)} ${scheduledAt.slice(11, 16)}${durationMinutes ? ` (${durationMinutes} min)` : ""}`
        : "";
    const notes = [intel.note, whenNote].filter(Boolean).join("\n");
    const pending: PendingInterviewState = {
      stage: "confirmAdd",
      sourceText,
      company,
      role,
      stageName,
      scheduledAt,
      durationMinutes,
      meetingUrl: intel.meetingUrl,
      withPeople: intel.interviewers,
      notes,
      candidates: [],
      engine: intel.engine,
    };
    return continueInterviewPending(input, pending);
  }

  return {
    reply: msg(
      "I read that message but couldn’t classify it as a confirmation, rejection, or interview invitation. What would you like me to do with it?",
    ),
    runtime: { ...input.runtime, ...clearOthers },
  };
}

function continueApplyConfirm(
  pending: PendingApplyConfirmState,
  applications: Application[],
): { reply: AssistantMessage; pending: PendingApplyConfirmState | null; done?: boolean } {
  const company = pending.company.trim();
  const role = pending.role.trim();
  if (company && role) {
    const hits = matchAppsForRejection(applications, role, company);
    if (hits.length >= 1) {
      const app = hits[0];
      return {
        reply: msg(
          `You’re already tracking ${app.company_name} — ${app.vacancy_title} (${app.status}). Nothing new to add.`,
        ),
        pending: null,
        done: true,
      };
    }
    return {
      reply: msg("What was the application date? (today / yesterday / YYYY-MM-DD)"),
      pending: { ...pending, stage: "askAppliedDate" },
    };
  }
  if (!company) {
    return {
      reply: msg(
        role
          ? `I found the role “${role}” but not the company in that email. Which company is this?`
          : "I couldn’t find the company or role in that email. Which company is this?",
      ),
      pending: { ...pending, stage: "askCompany" },
    };
  }
  return {
    reply: msg(`Got ${company}. What’s the role/title for this application?`),
    pending: { ...pending, stage: "askRole" },
  };
}

function rejectionAfterConfirm(
  pending: PendingRejectionState,
  applications: Application[],
): { reply: AssistantMessage; pending: PendingRejectionState } {
  const hits = matchAppsForRejection(applications, pending.role, pending.company);
  if (hits.length === 1) {
    const app = hits[0];
    return {
      reply: msg(`Should I set status to rejected for ${app.company_name} — ${app.vacancy_title}?`, "done", yesNo()),
      pending: {
        ...pending,
        stage: "confirmUpdate",
        company: app.company_name,
        role: app.vacancy_title,
        selectedAppId: app.id,
        candidates: [{ id: app.id, company: app.company_name, role: app.vacancy_title }],
      },
    };
  }
  if (hits.length > 1) {
    return {
      reply: msg(
        "I found several matching applications. Which one was rejected?",
        "done",
        choices(
          hits.map((a) => ({
            id: a.id,
            label: `${a.company_name} — ${a.vacancy_title}`,
            value: `reject-app:${a.id}`,
          })),
        ),
      ),
      pending: {
        ...pending,
        stage: "chooseApp",
        candidates: hits.map((a) => ({ id: a.id, company: a.company_name, role: a.vacancy_title })),
      },
    };
  }
  return {
    reply: msg(
      `I couldn’t find ${pending.role ? `“${pending.role}”` : "this role"} in your tracker. Should I create an application so you can keep track?`,
      "done",
      choices([
        { id: "yes", label: "Yes, keep track", value: "yes" },
        { id: "skip", label: "Skip", value: "no" },
      ]),
    ),
    pending: { ...pending, stage: "askCreate", candidates: [] },
  };
}

function companyFromRecentMessages(messages: AssistantMessage[] | undefined, applications: Application[]): string | null {
  if (!messages?.length) return null;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || m.status === "pending") continue;
    const line = m.text.split("\n").map((s) => s.trim()).find(Boolean) ?? "";
    if (!line) continue;
    const hit = applications.find((a) => line.toLowerCase().includes(a.company_name.toLowerCase()));
    if (hit) return hit.company_name;
  }
  return null;
}

function resolveFocusCompany(input: TurnInput): string | null {
  return input.runtime.lastFocusedCompany || companyFromRecentMessages(input.recentMessages, input.applications);
}

function applyConversationContext(action: AssistantAction, lastCompany: string | null): AssistantAction {
  if (!lastCompany) return action;
  if (action.type === "GET_APPLICATION_DETAILS" && !action.company.trim()) {
    return { ...action, company: lastCompany };
  }
  if (
    (action.type === "UPDATE_APPLICATION_STATUS" ||
      action.type === "ADD_INTERVIEW" ||
      action.type === "PROCESS_REJECTION_MESSAGE") &&
    !action.company?.trim() &&
    !action.role?.trim()
  ) {
    return { ...action, company: lastCompany };
  }
  if (action.type === "CREATE_APPLICATION" && !action.company.trim()) {
    return { ...action, company: lastCompany };
  }
  return action;
}

function mergeCreateApplication(
  pending: Extract<AssistantAction, { type: "CREATE_APPLICATION" }>,
  next: Extract<AssistantAction, { type: "CREATE_APPLICATION" }>,
): Extract<AssistantAction, { type: "CREATE_APPLICATION" }> {
  return {
    ...pending,
    ...next,
    id: pending.id,
    company: next.company.trim() || pending.company,
    role: next.role.trim() || pending.role,
    positionUrl: next.positionUrl?.trim() || pending.positionUrl,
    appliedOn: next.appliedOn || pending.appliedOn,
    notes: next.notes?.trim() || pending.notes || "",
    sourceText: next.sourceText || pending.sourceText,
  };
}

function createMissingPrompt(action: Extract<AssistantAction, { type: "CREATE_APPLICATION" }>): string {
  const needCompany = !action.company.trim();
  const needRole = !action.role.trim();
  if (needCompany && needRole) return "Which company and role should I add?";
  if (needCompany) return `Got the role (${action.role}). Which company should I track it under?`;
  return `Got the company (${action.company}). What’s the role/title so I can add it locally?`;
}

function looksLikePendingCreateSlot(text: string): boolean {
  const bare = text.trim();
  if (!bare || bare.length > 80) return false;
  const words = bare.split(/\s+/).filter(Boolean);
  if (words.length > 6) return false;
  if (/[?]/.test(bare)) return false;
  if (/\b(did|do|have|why|what|which|how|breakdown|answer|you just showed|mean|industry|volume|field)\b/i.test(bare)) {
    return false;
  }
  return true;
}

function unclearCreateClarification(text: string): { reply: string; choices: AssistantChoiceOption[] } {
  const de = /\b(heißt|bedeutet|oder|beworben|branche)\b/i.test(text);
  return {
    reply: de
      ? "Meinst du die Branchen-Übersicht oben, oder soll ich eine neue Bewerbung anlegen?"
      : "Do you mean the industry breakdown above, or do you want to add a new application?",
    choices: [
      { id: "explain-breakdown", label: de ? "Übersicht erklären" : "Explain the breakdown", value: "Explain the breakdown" },
      { id: "add-application", label: de ? "Bewerbung hinzufügen" : "Add an application", value: "Add an application" },
    ],
  };
}

function parseInterviewOrdinal(text: string): number | null {
  const t = text.toLowerCase();
  if (/\b(the )?first( one)?\b/.test(t) || /\b#\s*1\b/.test(t)) return 0;
  if (/\b(the )?second( one)?\b/.test(t) || /\b#\s*2\b/.test(t)) return 1;
  if (/\b(the )?third( one)?\b/.test(t) || /\b#\s*3\b/.test(t)) return 2;
  if (/\b(the )?fourth( one)?\b/.test(t) || /\b#\s*4\b/.test(t)) return 3;
  const n = t.match(/\b(?:number|no\.?|#)\s*(\d+)\b/) || t.match(/\b(\d+)(?:st|nd|rd|th)?\s+one\b/);
  if (n) {
    const idx = Number(n[1]) - 1;
    return idx >= 0 ? idx : null;
  }
  return null;
}

function isInterviewDetailFollowUp(text: string): boolean {
  const t = text.toLowerCase();
  return (
    /\b(tell me more|more (about|details)|details (about|on)|what about)\b/.test(t) ||
    /\b(the )?(first|second|third|fourth)( one)?\b/.test(t) ||
    /\b#\s*\d+\b/.test(t)
  );
}

function isInterviewPrepFollowUp(text: string): boolean {
  const t = text.toLowerCase();
  return /\b(prepare|preparation|prep|what should i (study|review|prepare)|how (should|do) i prepare|what to (prepare|study|review))\b/.test(
    t,
  );
}

function interviewDetailText(app: Application, stepId: string): string {
  const step = app.interview_steps.find((s) => s.id === stepId) || app.interview_steps[0];
  const lines = [
    `${app.company_name} — ${app.vacancy_title}`,
    `Status: ${app.status}`,
    step ? `Stage: ${step.short_name || step.title}` : "",
    step?.scheduled_at ? `When: ${formatDateTime(step.scheduled_at)}` : "",
    step?.duration_minutes ? `Duration: ${step.duration_minutes} min` : "",
    step?.with_people ? `With: ${step.with_people}` : "",
    step?.meeting_url ? `Link: ${step.meeting_url}` : "", // rendered as short “Join …” label in chat
    step?.notes ? `Notes:\n${step.notes}` : "",
    app.notes && !step?.notes?.includes(app.notes) ? `Application notes:\n${app.notes.slice(0, 800)}` : "",
  ].filter(Boolean);
  return lines.join("\n");
}

function localPrepAdvice(app: Application, stepId: string, cvText: string): string {
  const step = app.interview_steps.find((s) => s.id === stepId);
  const stage = step?.short_name || step?.title || "Interview";
  const notes = [step?.notes, step?.interview_notes, app.notes].filter(Boolean).join("\n").trim();
  const jd = (app.job_description || "").trim();
  const skills = app.required_skills?.length ? app.required_skills.join(", ") : "";
  const bullets = [
    `Preparation for ${stage} at ${app.company_name} (${app.vacancy_title}):`,
    notes ? `From your notes:\n${notes.slice(0, 600)}` : "",
    skills ? `Skills called out on the role: ${skills}.` : "",
    jd ? `Skim the JD themes (excerpt):\n${jd.slice(0, 500)}${jd.length > 500 ? "…" : ""}` : "",
    cvText
      ? "From your CV: pick 2–3 recent examples that map to those themes (impact + stack + ownership)."
      : "Add your CV in Settings so I can map prep to your experience.",
    step?.meeting_url ? `Join link is saved on the step — test it before the call.` : "",
    "Prepare 3 questions for them (team, success metrics, next steps).",
  ].filter(Boolean);
  return bullets.join("\n\n");
}

/** Find a unique interview whose scheduled date matches an ISO day (e.g. “change … 2026-11-26 to …”). */
function resolveInterviewByScheduledDate(applications: Application[], isoDate: string): ActiveInterviewEntity | null {
  const hits: ActiveInterviewEntity[] = [];
  for (const app of applications) {
    for (const step of app.interview_steps || []) {
      if (step.scheduled_at && step.scheduled_at.slice(0, 10) === isoDate) {
        hits.push(activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step));
      }
    }
  }
  return hits.length === 1 ? hits[0] : null;
}

/** Resolve the interview the user is talking about — runtime first, then chat recovery. */
function resolveActiveInterview(input: TurnInput, hintText = ""): ActiveInterviewEntity | null {
  const current = input.runtime.activeInterview;
  if (current) {
    const app = input.applications.find((a) => a.id === current.applicationId);
    if (app) {
      const step = app.interview_steps.find((s) => s.id === current.stepId) || app.interview_steps[app.interview_steps.length - 1];
      if (step) return activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step);
    }
    // App list may lag one tick after create — keep the known ids.
    return current;
  }

  const focusIdx = input.runtime.lastInterviewFocusIndex;
  const list = input.runtime.lastInterviewList;
  if (list?.length) {
    const item = list[focusIdx ?? 0];
    if (item) {
      const app = input.applications.find((a) => a.id === item.appId);
      const step = app?.interview_steps.find((s) => s.id === item.stepId) || app?.interview_steps[app.interview_steps.length - 1];
      if (app && step) return activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step);
    }
  }

  const messages = input.recentMessages ?? [];
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant" || m.status === "pending") continue;
    const created = m.text.match(/Created\s+(.+?)\s+[—–-]\s+(.+?)\s+\(applied/i);
    const added = m.text.match(/Added\s+[“"]([^”"]+)[”"]\s+to\s+(.+?)\s+[—–-]\s+([^\n.]+)/i);
    const company = (created?.[1] || added?.[2] || "").trim();
    const role = (created?.[2] || added?.[3] || "").trim();
    if (!company) continue;
    const hits = matchAppsForRejection(input.applications, role, company);
    const app = hits[0] || input.applications.find((a) => a.company_name.toLowerCase().includes(company.toLowerCase()));
    if (!app?.interview_steps.length) continue;
    const stepName = added?.[1];
    const step =
      (stepName && app.interview_steps.find((s) => (s.short_name || s.title).toLowerCase() === stepName.toLowerCase())) ||
      app.interview_steps[app.interview_steps.length - 1];
    if (step) return activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step);
  }

  if (input.runtime.lastFocusedCompany) {
    const hits = input.applications.filter((a) => {
      const c = a.company_name.toLowerCase();
      const q = input.runtime.lastFocusedCompany!.toLowerCase();
      return c === q || c.includes(q) || q.includes(c);
    });
    if (hits.length === 1 && hits[0].interview_steps.length) {
      const app = hits[0];
      const step = app.interview_steps[app.interview_steps.length - 1];
      return activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step);
    }
  }

  // Last resort: unique interview matching the “from” date in a reschedule phrase.
  const fromIso = hintText.match(/\b(\d{4}-\d{2}-\d{2})\s+to\s+(\d{4}-\d{2}-\d{2})\b/);
  if (fromIso) {
    const byDate = resolveInterviewByScheduledDate(input.applications, fromIso[1]);
    if (byDate) return byDate;
  }
  return null;
}

function mutationCtxFromInput(input: TurnInput) {
  return {
    applications: input.applications,
    activeInterview: input.runtime.activeInterview,
    lastFocusedCompany: input.runtime.lastFocusedCompany,
    lastInterviewList: input.runtime.lastInterviewList,
    lastInterviewFocusIndex: input.runtime.lastInterviewFocusIndex,
    recentMessages: input.recentMessages,
  };
}

async function handleResolvedMutation(
  input: TurnInput,
  trimmed: string,
  resolved: ResolvedMutation,
): Promise<TurnOutput> {
  const action = mutationToAction(resolved, trimmed);
  if (action.type === "DELETE_INTERVIEW_STEP") {
    const stage = resolved.step?.short_name || resolved.step?.title || "interview";
    return {
      reply: msg(
        `Delete “${stage}” on ${resolved.application.company_name} — ${resolved.application.vacancy_title}? Reply confirm to proceed.`,
        "done",
        yesNo(),
      ),
      runtime: {
        ...input.runtime,
        pendingConfirmation: { ...action, requiresConfirmation: true },
        activeInterview: entityFromResolved(resolved) || input.runtime.activeInterview,
        lastFocusedCompany: resolved.application.company_name,
      },
    };
  }
  if (action.type === "UPDATE_APPLICATION_STATUS") {
    const exec = await executeAssistantAction({
      ctx: input.ctx,
      applications: input.applications,
      feeds: input.feeds,
      jobs: input.jobs,
      action,
      confirmationObtained: true,
    });
    const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
    const company = resolved.application.company_name;
    const rejectedOk = exec.result.ok && action.status === "rejected";
    return {
      reply: msg(
        rejectedOk
          ? `${exec.result.summary}\n\nWant coaching on what to improve from this rejection?`
          : exec.result.summary,
        exec.result.ok ? "done" : "error",
        rejectedOk
          ? choices([{ id: "coach", label: "Learn from this rejection", value: `Learn from this rejection at ${company}` }])
          : undefined,
      ),
      runtime: {
        ...input.runtime,
        actionAudit: auditRows,
        lastFocusedCompany: company,
        activeInterview: input.runtime.activeInterview,
      },
    };
  }
  return runInterviewMutation(input, action);
}

function clarifyMutation(input: TurnInput, clarify: MutationClarify): TurnOutput {
  return {
    reply: msg(
      clarify.question,
      "done",
      choices(
        clarify.candidates.map((a) => ({
          id: a.id,
          label: `${a.company_name} — ${a.vacancy_title}`,
          value: `${a.vacancy_title} at ${a.company_name}`,
        })),
      ),
    ),
    runtime: { ...input.runtime, lastFocusedCompany: clarify.candidates[0]?.company_name || input.runtime.lastFocusedCompany },
  };
}

/** Generalized NL mutations: resolve target in DB + context, then existing executor actions. */
async function handleMutationIntent(input: TurnInput, trimmed: string): Promise<TurnOutput | null> {
  // Read-only follow-ups against the active interview stay local.
  const active = resolveActiveInterview(input, trimmed);
  if (active) {
    input = { ...input, runtime: { ...input.runtime, activeInterview: active, lastFocusedCompany: active.company } };
    if (/\b(prepare|preparation|prep|what should i (study|review|prepare))\b/i.test(trimmed)) {
      const app = input.applications.find((a) => a.id === active.applicationId);
      if (!app) return { reply: msg(`I no longer find ${active.company} in your tracker.`), runtime: input.runtime };
      return {
        reply: msg(localPrepAdvice(app, active.stepId, input.ctx.profile.cvText || "")),
        runtime: { ...input.runtime, lastFocusedCompany: active.company },
      };
    }
    if (/\b(tell me more|more details|what is (it |the interview )?about|details)\b/i.test(trimmed) && !looksLikeMutationRequest(trimmed)) {
      const app = input.applications.find((a) => a.id === active.applicationId);
      if (!app) return { reply: msg(`I no longer find ${active.company} in your tracker.`), runtime: input.runtime };
      return {
        reply: msg(interviewDetailText(app, active.stepId)),
        runtime: { ...input.runtime, lastFocusedCompany: active.company },
      };
    }
  }

  const interpreted = interpretMutation(trimmed, mutationCtxFromInput(input));
  if (interpreted) {
    if ("kind" in interpreted && interpreted.kind === "clarify") return clarifyMutation(input, interpreted);
    return handleResolvedMutation(input, trimmed, interpreted as ResolvedMutation);
  }

  // Backward-compatible active-entity parser when generalized draft missed a phrasing.
  if (!active) return null;
  const follow = parseInterviewFollowUp(trimmed, active);
  if (!follow) return null;
  if (follow.kind === "details") {
    const app = input.applications.find((a) => a.id === active.applicationId);
    if (!app) return { reply: msg(`I no longer find ${active.company} in your tracker.`), runtime: input.runtime };
    return {
      reply: msg(interviewDetailText(app, active.stepId)),
      runtime: { ...input.runtime, lastFocusedCompany: active.company },
    };
  }
  if (follow.kind === "prep") {
    const app = input.applications.find((a) => a.id === active.applicationId);
    if (!app) return { reply: msg(`I no longer find ${active.company} in your tracker.`), runtime: input.runtime };
    return {
      reply: msg(localPrepAdvice(app, active.stepId, input.ctx.profile.cvText || "")),
      runtime: { ...input.runtime, lastFocusedCompany: active.company },
    };
  }
  if (follow.kind === "delete") {
    const action: AssistantAction = {
      id: Math.random().toString(36).slice(2, 10),
      type: "DELETE_INTERVIEW_STEP",
      sourceText: trimmed,
      requiresConfirmation: true,
      applicationId: active.applicationId,
      stepId: active.stepId,
    };
    return {
      reply: msg(
        `Delete “${active.stage}” on ${active.company} — ${active.position}? Reply confirm to proceed.`,
        "done",
        yesNo(),
      ),
      runtime: { ...input.runtime, pendingConfirmation: { ...action, requiresConfirmation: true } },
    };
  }
  if (follow.kind === "append_note" && follow.note) {
    return runInterviewMutation(input, {
      id: Math.random().toString(36).slice(2, 10),
      type: "UPDATE_INTERVIEW_STEP",
      sourceText: trimmed,
      requiresConfirmation: false,
      applicationId: active.applicationId,
      stepId: active.stepId,
      patch: { notesAppend: follow.note },
    });
  }
  if (follow.kind === "update" && follow.patch) {
    return runInterviewMutation(input, {
      id: Math.random().toString(36).slice(2, 10),
      type: "UPDATE_INTERVIEW_STEP",
      sourceText: trimmed,
      requiresConfirmation: false,
      applicationId: active.applicationId,
      stepId: active.stepId,
      patch: follow.patch,
    });
  }
  return null;
}

async function runInterviewMutation(input: TurnInput, action: AssistantAction): Promise<TurnOutput> {
  // Focus the targeted entity even before persistence succeeds (explicit position beats prior focus).
  let activeInterview = input.runtime.activeInterview;
  if (action.type === "UPDATE_INTERVIEW_STEP" || action.type === "DELETE_INTERVIEW_STEP") {
    const app = input.applications.find((a) => a.id === action.applicationId);
    const step = app?.interview_steps.find((s) => s.id === action.stepId);
    if (app && step) {
      activeInterview = activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step);
    }
  }

  const exec = await executeAssistantAction({
    ctx: input.ctx,
    applications: input.applications,
    feeds: input.feeds,
    jobs: input.jobs,
    action,
    confirmationObtained: true,
  });
  const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
  if (action.type === "DELETE_INTERVIEW_STEP" && exec.result.ok) {
    activeInterview = null;
  } else if (
    exec.result.ok &&
    exec.result.data &&
    typeof exec.result.data === "object" &&
    "step" in exec.result.data &&
    (exec.result.data as { step: unknown }).step
  ) {
    const row = exec.result.data as {
      app: Application;
      step: {
        id: string;
        short_name: string;
        title: string;
        scheduled_at: string | null;
        duration_minutes: number | null;
        meeting_url: string;
        notes?: string;
      };
    };
    activeInterview = activeEntityFromStep(row.app.id, row.app.company_name, row.app.vacancy_title, row.step);
  }
  return {
    reply: msg(exec.result.summary, exec.result.ok ? "done" : "error"),
    runtime: {
      ...input.runtime,
      pendingConfirmation: null,
      actionAudit: auditRows,
      activeInterview,
      lastFocusedCompany: activeInterview?.company || input.runtime.lastFocusedCompany,
    },
  };
}

async function handleInterviewListFollowUp(input: TurnInput, trimmed: string): Promise<TurnOutput | null> {
  const list = input.runtime.lastInterviewList;
  if (!list?.length) return null;

  const wantsPrep = isInterviewPrepFollowUp(trimmed);
  const wantsDetail = isInterviewDetailFollowUp(trimmed);
  if (!wantsPrep && !wantsDetail) return null;

  let idx = parseInterviewOrdinal(trimmed);
  if (idx == null) idx = input.runtime.lastInterviewFocusIndex;
  if (idx == null && list.length === 1) idx = 0;
  if (idx == null || idx < 0 || idx >= list.length) {
    return {
      reply: msg(
        `Which interview do you mean?\n` +
          list.map((x, i) => `${i + 1}. ${x.company} — ${x.role} (${x.stepName})`).join("\n"),
      ),
      runtime: input.runtime,
    };
  }

  const item = list[idx];
  const app = input.applications.find((a) => a.id === item.appId);
  if (!app) {
    return {
      reply: msg(`I no longer find ${item.company} — ${item.role} in your tracker.`),
      runtime: { ...input.runtime, lastInterviewFocusIndex: idx, lastFocusedCompany: item.company },
    };
  }

  const step = app.interview_steps.find((s) => s.id === item.stepId);
  const focusedEntity = step
    ? activeEntityFromStep(app.id, app.company_name, app.vacancy_title, step)
    : input.runtime.activeInterview;

  if (wantsPrep) {
    const advice = localPrepAdvice(app, item.stepId, input.ctx.profile.cvText || "");
    return {
      reply: msg(advice),
      runtime: {
        ...input.runtime,
        lastInterviewFocusIndex: idx,
        lastFocusedCompany: item.company,
        activeInterview: focusedEntity,
      },
    };
  }

  return {
    reply: msg(interviewDetailText(app, item.stepId)),
    runtime: {
      ...input.runtime,
      lastInterviewFocusIndex: idx,
      lastFocusedCompany: item.company,
      activeInterview: focusedEntity,
    },
  };
}

async function hybridAssistantReply(input: TurnInput): Promise<string> {
  const route = ROUTES.assistantPlanner;
  const mode = route.mode === "LOCAL_RULES" ? "ONLY_ON_DEVICE" : route.mode;
  // Privacy preview only when cloud may be used (PREFER_* / ONLY_IN_CLOUD).
  if (mode === "ONLY_IN_CLOUD" || mode === "PREFER_ON_DEVICE" || mode === "PREFER_IN_CLOUD") {
    const preview = buildCloudPreview({
      task: "assistantPlanner",
      title: "Soarli assistant help",
      fields: [{ label: "User request", value: input.text.slice(0, 300) }],
      prompt: `You are Soarli, a concise job-search assistant. User request:\n${input.text}\n\nRespond in <=120 words.`,
      model: input.ctx.cfg.cloudModel,
      notes: [
        "No CV, profile, salary or visa data is included.",
        mode === "PREFER_ON_DEVICE"
          ? "Prefers Gemini Nano on this device; cloud Gemini only if on-device is unavailable."
          : "Uses cloud Gemini via Firebase AI Logic.",
      ],
      ctx: {
        cvText: input.ctx.profile.cvText,
        salaryFloor: input.ctx.profile.prefs.salaryFloor,
        needsVisa: input.ctx.profile.prefs.needsVisaSponsorship,
      },
    });
    if (!(await input.ctx.approve(preview))) {
      return [
        "Okay, nothing was sent.",
        "",
        "I can still help from your tracker — try listing positions, reviewing rejections, or asking what to learn next.",
      ].join("\n");
    }
    assertCloudSafe(preview);
  }
  const out = await input.ctx.runner.text(mode, `You are Soarli, a concise job-search assistant. User request:\n${input.text}\n\nRespond in <=120 words.`);
  return out.text.trim();
}

function isShortTrackerFollowUp(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  const words = t.split(/\s+/).filter(Boolean);
  if (words.length > 8) return false;
  return (
    /\?$/.test(t) ||
    /^(?:and|so|which|what|und|welche|was)\b/i.test(t)
  );
}

/** Rebuild interview pending state when React runtime was lost but the last chat turn still asked for role/company/date. */
function recoverPendingInterview(
  runtime: AssistantRuntimeState,
  recentMessages: AssistantMessage[] | undefined,
  userText: string,
): PendingInterviewState | null {
  if (runtime.pendingInterview) return runtime.pendingInterview;
  if (!recentMessages?.length) return null;

  const lastAsst = [...recentMessages].reverse().find((m) => m.role === "assistant" && m.status !== "pending");
  if (!lastAsst?.text) return null;
  const ask = lastAsst.text;

  const lastEmail =
    [...recentMessages].reverse().find((m) => m.role === "user" && looksLikePastedRecruitingEmail(m.text))?.text || "";
  const schedule = lastEmail ? extractInterviewSchedule(lastEmail) : null;
  const base = (): Omit<PendingInterviewState, "stage" | "company" | "role"> => ({
    sourceText: lastEmail || userText,
    stageName:
      lastEmail.match(/\b((?:initial|first|second|third|final|hr|technical|tech|screening)\s+interview)\b/i)?.[1] ||
      "Interview",
    scheduledAt: schedule?.scheduledAt || "",
    durationMinutes: schedule?.durationMinutes ?? null,
    meetingUrl: lastEmail.match(/https?:\/\/\S+/i)?.[0] || "",
    withPeople: "",
    notes: schedule ? `When: ${schedule.scheduledAt.slice(0, 10)} ${schedule.time}` : "",
    candidates: [],
    engine: "RULES",
  });

  const gotCompany = ask.match(/^Got\s+(.+?)\.\s+Which role\/position is this interview for/i)?.[1]?.trim();
  if (/which role\/position is this interview for/i.test(ask) && (gotCompany || runtime.lastFocusedCompany)) {
    return {
      ...base(),
      stage: "askRole",
      company: gotCompany || runtime.lastFocusedCompany || "",
      role: "",
    };
  }

  if (/which company is this interview for/i.test(ask)) {
    return { ...base(), stage: "askCompany", company: "", role: "" };
  }

  if (/should i create .+ and add the interview step/i.test(ask)) {
    const m = ask.match(/should i create\s+(.+?)\s+[—-]\s+(.+?)\s+and add the interview/i);
    return {
      ...base(),
      stage: "askCreate",
      company: m?.[1]?.trim() || runtime.lastFocusedCompany || "",
      role: m?.[2]?.trim() || "",
    };
  }

  if (/what was the application date/i.test(ask) && runtime.lastFocusedCompany) {
    // Company/role may be incomplete; still keep the user in the interview create path.
    return {
      ...base(),
      stage: "askAppliedDate",
      company: runtime.lastFocusedCompany,
      role: "",
    };
  }

  return null;
}

function stripMdBold(s: string): string {
  return s.replace(/\*\*/g, "").trim();
}

/** e.g. AI helper: “I'm preparing for an interview at **Acme** for the position of **Analyst**, give me an overview about company.” */
function parseCompanyResearchAsk(text: string): { company: string; role: string } | null {
  const preparing = text.match(
    /preparing for an interview at\s+(.+?)\s+for the position of\s+(.+?)(?:,|\.)?\s*give me an overview about company/i,
  );
  if (preparing) return { company: stripMdBold(preparing[1]), role: stripMdBold(preparing[2]) };

  const overview = text.match(
    /(?:give me an )?overview about company\s+(.+?)\s+for the\s+(.+?)\s+role\b/i,
  );
  if (overview) return { company: stripMdBold(overview[1]), role: stripMdBold(overview[2]) };

  const research = text.match(/research (?:the )?company\s+([^.\n,?]+)/i);
  if (research) {
    const roleMatch = text.match(/for (?:the |a |an )?([^.\n]+?)\s+role\b/i);
    return { company: stripMdBold(research[1]), role: stripMdBold(roleMatch?.[1] || "open role") };
  }

  if (
    /\b(what do you know about our company|company size|mission and values)\b/i.test(text) &&
    /\bcompany\b/i.test(text)
  ) {
    const named = text.match(/about (?:company\s+)?([A-Z][\w&.,'\-]+(?:\s+[A-Z][\w&.,'\-]+){0,4})/);
    if (named) return { company: named[1].trim(), role: "open role" };
  }
  return null;
}

function cloudAskErrorReply(e: unknown, runtime: TurnInput["runtime"]): TurnOutput {
  if (e instanceof CloudDeclined) {
    return {
      reply: msg("No problem — I did not send anything to the cloud."),
      runtime,
    };
  }
  const err = formatCloudAiError(e);
  return {
    reply: msg(err.body, "error", {
      kind: "error",
      title: err.title,
      body: err.body,
      helpUrl: err.helpUrl,
      helpLabel: err.helpLabel,
    }),
    runtime,
  };
}

async function handleCompanyResearchAsk(
  input: TurnInput,
  company: string,
  role: string,
): Promise<TurnOutput> {
  try {
    const result = await researchCompany(input.ctx, company, role);
    const sources =
      result.sources.length > 0
        ? `\n\n**Sources**\n${result.sources.map((s, i) => `${i + 1}. [${s.title}](${s.uri})`).join("\n")}`
        : "";
    return {
      reply: msg(`${result.text.trim()}${sources}`),
      runtime: { ...input.runtime, lastFocusedCompany: company },
    };
  } catch (e) {
    return cloudAskErrorReply(e, input.runtime);
  }
}

/** e.g. “Help me prepare for interviews at **Acme** for the **Analyst**.” */
function parseInterviewPrepAsk(text: string): { company: string; role: string } | null {
  const prep = text.match(/help me prepare for interviews? at\s+(.+?)\s+for the\s+(.+?)(?:\s+role)?[.!?]?$/i);
  if (prep) return { company: stripMdBold(prep[1]), role: stripMdBold(prep[2]) };
  return null;
}

function pickInterviewStep(app: Application | undefined): InterviewStep | null {
  if (!app?.interview_steps?.length) return null;
  const now = Date.now();
  const ranked = [...app.interview_steps].sort((a, b) => {
    const aAt = a.scheduled_at ? new Date(a.scheduled_at).getTime() : Number.POSITIVE_INFINITY;
    const bAt = b.scheduled_at ? new Date(b.scheduled_at).getTime() : Number.POSITIVE_INFINITY;
    return aAt - bAt;
  });
  return (
    ranked.find((s) => s.scheduled_at && new Date(s.scheduled_at).getTime() >= now && s.status !== "cancelled") ??
    ranked.find((s) => s.status === "pending") ??
    ranked[0] ??
    null
  );
}

function findApplicationForAsk(applications: Application[], company: string, role: string): Application | undefined {
  const c = company.trim().toLowerCase();
  const r = role.trim().toLowerCase();
  const sameCompany = applications.filter((a) => a.company_name.trim().toLowerCase() === c);
  if (!sameCompany.length) {
    return applications.find((a) => a.company_name.trim().toLowerCase().includes(c) || c.includes(a.company_name.trim().toLowerCase()));
  }
  return (
    sameCompany.find((a) => a.vacancy_title.trim().toLowerCase() === r) ??
    sameCompany.find((a) => a.vacancy_title.trim().toLowerCase().includes(r) || r.includes(a.vacancy_title.trim().toLowerCase())) ??
    sameCompany[0]
  );
}

function inferMeetingFormat(step: InterviewStep | null): string {
  if (!step) return "unknown";
  const url = (step.meeting_url || "").trim();
  const blob = `${step.title} ${step.short_name} ${step.description} ${step.notes} ${url}`.toLowerCase();
  if (/teams\.microsoft|microsoft teams|\bteams\b/.test(blob)) return url ? `Teams · ${url}` : "Teams";
  if (/zoom\.us|\bzoom\b/.test(blob)) return url ? `Zoom · ${url}` : "Zoom";
  if (/meet\.google|google meet/.test(blob)) return url ? `Google Meet · ${url}` : "Google Meet";
  if (/\bphone\b|\bcall\b|tel:/.test(blob)) return "phone";
  if (/\bonsite\b|on-site|in person|office/.test(blob)) return url || "on-site";
  if (url) return url;
  return "unknown";
}

async function handleInterviewPrepAsk(
  input: TurnInput,
  company: string,
  role: string,
): Promise<TurnOutput> {
  try {
    const app = findApplicationForAsk(input.applications, company, role);
    const step = pickInterviewStep(app);
    const facts =
      input.ctx.profile.facts ??
      extractProfileFacts(input.ctx.profile.cvText || "");
    const anon = buildAnonymizedProfile(facts);
    const postingUrl = (app?.position_url || app?.card?.url || app?.linkedin_url || "").trim();
    const postingText = (app?.job_description || app?.card?.summary || "").trim();
    const jobPosting = postingUrl
      ? postingText
        ? `${postingUrl}\n\n${postingText.slice(0, 3500)}`
        : postingUrl
      : postingText.slice(0, 3500) || "unknown";
    const requirements = [
      app?.required_skills?.length ? `Skills: ${app.required_skills.join(", ")}` : "",
      app?.card?.summary ? `Summary: ${app.card.summary}` : "",
    ]
      .filter(Boolean)
      .join("\n");
    const fitHints = [
      app?.card?.missing ? `Missing / gaps: ${app.card.missing}` : "",
      app?.card?.cvTip ? `CV tip: ${app.card.cvTip}` : "",
      typeof app?.card?.matchScore === "number" ? `Local match score: ${app.card.matchScore}%` : "",
    ]
      .filter(Boolean)
      .join("\n");

    const result = await interviewPrepBriefing(input.ctx, {
      company: app?.company_name || company,
      role: app?.vacancy_title || role,
      currentRole: facts.roleFamily || role,
      city: facts.city || app?.card?.location || "unknown",
      dateTime: step?.scheduled_at ? formatDateTime(step.scheduled_at) : "unknown",
      format: inferMeetingFormat(step),
      interviewers: (step?.with_people || app?.card?.hrContact?.name || "").trim() || "unknown",
      interviewStage: (step?.title || step?.short_name || (app?.status === "interviewing" ? "interview" : "")).trim() || "unknown",
      interviewLanguage: "English",
      jobPosting,
      anonymizedProfile: anon || "unknown",
      roleRequirements: requirements || "unknown",
      fitHints: fitHints || "unknown",
      // Salary / visa stay local — never put them in the cloud payload.
      salaryExpectation: "unknown",
      earliestStart: "unknown",
      noticePeriod: "unknown",
      workPermit: "unknown",
      briefingLanguage: "English",
    });
    const sources =
      result.sources.length > 0
        ? `\n\n**Sources**\n${result.sources.map((s, i) => `${i + 1}. [${s.title}](${s.uri})`).join("\n")}`
        : "";
    return {
      reply: msg(`${result.text.trim()}${sources}`),
      runtime: { ...input.runtime, lastFocusedCompany: app?.company_name || company },
    };
  } catch (e) {
    return cloudAskErrorReply(e, input.runtime);
  }
}

export async function handleAssistantTurn(input: TurnInput): Promise<TurnOutput> {
  throwIfAborted(input.signal);
  const trimmed = input.text.trim();
  if (!trimmed) return { reply: msg("Send me any job-search request and I’ll handle it."), runtime: input.runtime };

  const researchAsk = parseCompanyResearchAsk(trimmed);
  if (researchAsk) {
    return handleCompanyResearchAsk(input, researchAsk.company, researchAsk.role);
  }

  const prepAsk = parseInterviewPrepAsk(trimmed);
  if (prepAsk) {
    return handleInterviewPrepAsk(input, prepAsk.company, prepAsk.role);
  }

  const recoveredInterview = recoverPendingInterview(input.runtime, input.recentMessages, trimmed);
  const runtime: AssistantRuntimeState = recoveredInterview
    ? { ...input.runtime, pendingInterview: recoveredInterview }
    : input.runtime;
  // Use recovered runtime for the rest of this turn.
  input = { ...input, runtime };

  // —— Rejection email multi-step flow (Yes/No buttons + match/create) ——
  if (input.runtime.pendingRejection) {
    const pending = input.runtime.pendingRejection;
    const yes = /^(yes|y|ok|confirm|sure)\b/i.test(trimmed);
    const no = /^(no|n|skip|cancel|stop)\b/i.test(trimmed);

    if (pending.stage === "confirmIsRejection") {
      if (no) {
        return {
          reply: msg("OK — I won’t change your tracker from that message."),
          runtime: { ...input.runtime, pendingRejection: null, pendingIncompleteCreate: null },
        };
      }
      if (yes) {
        const next = rejectionAfterConfirm(pending, input.applications);
        return {
          reply: next.reply,
          runtime: { ...input.runtime, pendingRejection: next.pending, pendingIncompleteCreate: null },
        };
      }
      return {
        reply: msg("Is this a rejection email?", "done", yesNo()),
        runtime: input.runtime,
      };
    }

    if (pending.stage === "chooseApp") {
      const pick = trimmed.match(/^reject-app:(.+)$/i);
      const byId = pick?.[1] || pending.candidates.find((c) => trimmed.toLowerCase().includes(c.company.toLowerCase()))?.id;
      const chosen = pending.candidates.find((c) => c.id === byId);
      if (!chosen) {
        return {
          reply: msg(
            "Please pick one of the applications below.",
            "done",
            choices(pending.candidates.map((a) => ({ id: a.id, label: `${a.company} — ${a.role}`, value: `reject-app:${a.id}` }))),
          ),
          runtime: input.runtime,
        };
      }
      return {
        reply: msg(`Should I set status to rejected for ${chosen.company} — ${chosen.role}?`, "done", yesNo()),
        runtime: {
          ...input.runtime,
          pendingRejection: {
            ...pending,
            stage: "confirmUpdate",
            selectedAppId: chosen.id,
            company: chosen.company,
            role: chosen.role,
          },
        },
      };
    }

    if (pending.stage === "confirmUpdate") {
      if (no) {
        return {
          reply: msg("OK — left that application unchanged."),
          runtime: { ...input.runtime, pendingRejection: null },
        };
      }
      if (yes) {
        const action: AssistantAction = {
          id: Math.random().toString(36).slice(2, 10),
          type: "PROCESS_REJECTION_MESSAGE",
          sourceText: pending.sourceText,
          requiresConfirmation: false,
          company: pending.company,
          role: pending.role,
          date: pending.rejectionDate,
          notes: pending.sourceText,
        };
        const exec = await executeAssistantAction({
          ctx: input.ctx,
          applications: input.applications,
          feeds: input.feeds,
          jobs: input.jobs,
          action,
          confirmationObtained: true,
        });
        const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
        return {
          reply: msg(
            exec.result.ok
              ? `Marked ${pending.company} — ${pending.role} as rejected (${pending.rejectionDate}).`
              : exec.result.summary,
            exec.result.ok ? "done" : "error",
          ),
          runtime: {
            ...input.runtime,
            pendingRejection: null,
            actionAudit: auditRows,
            lastFocusedCompany: pending.company || input.runtime.lastFocusedCompany,
          },
        };
      }
      return {
        reply: msg(`Should I set status to rejected for ${pending.company} — ${pending.role}?`, "done", yesNo()),
        runtime: input.runtime,
      };
    }

    if (pending.stage === "askCreate") {
      if (no) {
        return {
          reply: msg("Skipped — nothing added to your tracker."),
          runtime: { ...input.runtime, pendingRejection: null },
        };
      }
      if (yes) {
        if (!pending.company.trim()) {
          return {
            reply: msg("Which company sent this rejection?"),
            runtime: { ...input.runtime, pendingRejection: { ...pending, stage: "askCompany" } },
          };
        }
        return {
          reply: msg("What was the application date? (today / yesterday / YYYY-MM-DD / 15 Nov 2026)"),
          runtime: { ...input.runtime, pendingRejection: { ...pending, stage: "askAppliedDate" } },
        };
      }
      return {
        reply: msg("Should I create an application so you can keep track?", "done", yesNo()),
        runtime: input.runtime,
      };
    }

    if (pending.stage === "askCompany") {
      const company = trimmed.replace(/[.,;:!?]+$/g, "").trim();
      if (company.length < 2) {
        return { reply: msg("Please tell me the company name."), runtime: input.runtime };
      }
      return {
        reply: msg("What was the application date? (today / yesterday / YYYY-MM-DD / 15 Nov 2026)"),
        runtime: {
          ...input.runtime,
          pendingRejection: { ...pending, company, stage: "askAppliedDate" },
        },
      };
    }

    if (pending.stage === "askAppliedDate") {
      const appliedOn = parseLooseDate(trimmed);
      if (!appliedOn) {
        return {
          reply: msg("I need an application date — try today, yesterday, YYYY-MM-DD, or 15 Nov 2026."),
          runtime: input.runtime,
        };
      }
      const company = pending.company.trim() || input.runtime.lastFocusedCompany || "Unknown company";
      const role = pending.role.trim() || "Unknown role";
      const createAction: AssistantAction = {
        id: Math.random().toString(36).slice(2, 10),
        type: "CREATE_APPLICATION",
        sourceText: pending.sourceText,
        requiresConfirmation: false,
        company,
        role,
        appliedOn,
        notes: "",
        positionUrl: "",
      };
      const created = await executeAssistantAction({
        ctx: input.ctx,
        applications: input.applications,
        feeds: input.feeds,
        jobs: input.jobs,
        action: createAction,
        confirmationObtained: false,
      });
      let auditRows = await appendAudit(input.ctx.services.local, created.audit);
      if (!created.result.ok || !created.result.touchedApplicationId) {
        return {
          reply: msg(created.result.summary, created.result.ok ? "done" : "error"),
          runtime: { ...input.runtime, pendingRejection: null, actionAudit: auditRows },
        };
      }
      // Same-turn reject: seed a minimal app into the list so status update can resolve it.
      const seedApp = {
        id: created.result.touchedApplicationId,
        jobId: null,
        company_name: company,
        vacancy_title: role,
        linkedin_url: "",
        position_url: "",
        job_description: "",
        required_skills: [] as string[],
        status: "applied" as const,
        result: "pending" as const,
        applied_on: appliedOn,
        notes: "",
        card: null,
        status_history: [] as Application["status_history"],
        interview_steps: [] as Application["interview_steps"],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      const rejectAction: AssistantAction = {
        id: Math.random().toString(36).slice(2, 10),
        type: "PROCESS_REJECTION_MESSAGE",
        sourceText: pending.sourceText,
        requiresConfirmation: false,
        company,
        role,
        date: pending.rejectionDate,
        notes: pending.sourceText,
      };
      const rejected = await executeAssistantAction({
        ctx: input.ctx,
        applications: [...input.applications, seedApp],
        feeds: input.feeds,
        jobs: input.jobs,
        action: rejectAction,
        confirmationObtained: true,
      });
      auditRows = await appendAudit(input.ctx.services.local, rejected.audit);
      return {
        reply: msg(
          rejected.result.ok
            ? `Created and marked rejected: ${company} — ${role}. Applied ${appliedOn}, rejected ${pending.rejectionDate}.`
            : `Created ${company} — ${role} (applied ${appliedOn}), but couldn’t set rejected: ${rejected.result.summary}`,
          rejected.result.ok ? "done" : "error",
        ),
        runtime: {
          ...input.runtime,
          pendingRejection: null,
          actionAudit: auditRows,
          lastFocusedCompany: company,
        },
      };
    }
  }

  // —— Application-received confirmation email flow ——
  if (input.runtime.pendingApplyConfirm) {
    const pending = input.runtime.pendingApplyConfirm;
    const yes = /^(yes|y|ok|confirm|sure)\b/i.test(trimmed);
    const no = /^(no|n|skip|cancel|stop)\b/i.test(trimmed);

    if (pending.stage === "confirmIsApplyConfirm") {
      if (no) {
        return {
          reply: msg("OK — I won’t change your tracker from that message."),
          runtime: { ...input.runtime, pendingApplyConfirm: null },
        };
      }
      if (yes) {
        const next = continueApplyConfirm(pending, input.applications);
        return {
          reply: next.reply,
          runtime: { ...input.runtime, pendingApplyConfirm: next.pending },
        };
      }
      return {
        reply: msg("Is this an application confirmation email (they received your application)?", "done", yesNo()),
        runtime: input.runtime,
      };
    }

    if (pending.stage === "askCompany") {
      const company = trimmed.replace(/[.,;:!?]+$/g, "").trim();
      if (company.length < 2) {
        return { reply: msg("Please tell me the company name."), runtime: input.runtime };
      }
      const next = continueApplyConfirm({ ...pending, company }, input.applications);
      return {
        reply: next.reply,
        runtime: { ...input.runtime, pendingApplyConfirm: next.pending },
      };
    }

    if (pending.stage === "askRole") {
      const role = trimmed.replace(/[.,;:!?]+$/g, "").trim();
      if (role.length < 2) {
        return { reply: msg("Please tell me the role/title."), runtime: input.runtime };
      }
      const next = continueApplyConfirm({ ...pending, role }, input.applications);
      return {
        reply: next.reply,
        runtime: { ...input.runtime, pendingApplyConfirm: next.pending },
      };
    }

    if (pending.stage === "askAppliedDate") {
      const appliedOn = parseLooseDate(trimmed);
      if (!appliedOn) {
        return {
          reply: msg("I need an application date — try today, yesterday, YYYY-MM-DD, or 15 Nov 2026."),
          runtime: input.runtime,
        };
      }
      return createTrackedApplication(
        input,
        pending.company.trim(),
        pending.role.trim(),
        appliedOn,
        pending.sourceText,
      );
    }
  }

  // —— Interview invitation email flow ——
  if (input.runtime.pendingInterview) {
    const pending = input.runtime.pendingInterview;
    const yes = /^(yes|y|ok|confirm|sure)\b/i.test(trimmed);
    const no = /^(no|n|skip|cancel|stop)\b/i.test(trimmed);

    if (pending.stage === "askCreate") {
      if (no) {
        return {
          reply: msg("OK — I won’t create an application. Tell me the correct company/role if this belongs to something else."),
          runtime: { ...input.runtime, pendingInterview: null },
        };
      }
      if (yes) {
        return {
          reply: msg("What was the application date? (today / yesterday / YYYY-MM-DD)"),
          runtime: { ...input.runtime, pendingInterview: { ...pending, stage: "askAppliedDate" } },
        };
      }
      return {
        reply: msg(
          `Should I create ${pending.company} — ${pending.role} and add the interview step?`,
          "done",
          yesNo(),
        ),
        runtime: input.runtime,
      };
    }
    if (pending.stage === "askAppliedDate") {
      const appliedOn = parseLooseDate(trimmed);
      if (!appliedOn) {
        return {
          reply: msg("I need an application date — try today, yesterday, YYYY-MM-DD, or 15 Nov 2026."),
          runtime: input.runtime,
        };
      }
      return createThenAddInterview(input, { ...pending, appliedOn }, appliedOn);
    }
    if (pending.stage === "askCompany") {
      const clarified = parseCompanyClarification(trimmed);
      const company = (clarified || trimmed.replace(/[.,;:!?]+$/g, "").trim()).trim();
      if (company.length < 2 || looksLikePersonName(company)) {
        return { reply: msg("Which company is this interview for? (e.g. Alexander Thamm GmbH)"), runtime: input.runtime };
      }
      return continueInterviewPending(input, { ...pending, company, stage: pending.role.trim() ? "confirmAdd" : "askRole" });
    }
    if (pending.stage === "askRole") {
      // User correcting a wrong company while we asked for role: "company name is Alexander Thamm GmbH"
      const companyFix = parseCompanyClarification(trimmed);
      if (companyFix) {
        return continueInterviewPending(input, {
          ...pending,
          company: companyFix,
          stage: pending.role.trim() ? "confirmAdd" : "askRole",
        });
      }
      const role = trimmed.replace(/[.,;:!?]+$/g, "").trim();
      if (role.length < 2) return { reply: msg("Which role/position is this interview for?"), runtime: input.runtime };
      return continueInterviewPending(input, { ...pending, role, stage: "confirmAdd" });
    }
    if (pending.stage === "chooseApp") {
      const pick = trimmed.match(/^interview-app:(.+)$/i);
      const byId = pick?.[1] || pending.candidates.find((c) => trimmed.toLowerCase().includes(c.company.toLowerCase()))?.id;
      const chosen = pending.candidates.find((c) => c.id === byId);
      if (!chosen) {
        return {
          reply: msg(
            "Please pick the matching application.",
            "done",
            choices(pending.candidates.map((a) => ({ id: a.id, label: `${a.company} — ${a.role}`, value: `interview-app:${a.id}` }))),
          ),
          runtime: input.runtime,
        };
      }
      return continueInterviewPending(input, {
        ...pending,
        selectedAppId: chosen.id,
        company: chosen.company,
        role: chosen.role,
        stage: "confirmAdd",
      });
    }
    if (pending.stage === "confirmAdd") {
      if (no) {
        return { reply: msg("OK — I didn’t add an interview step."), runtime: { ...input.runtime, pendingInterview: null } };
      }
      if (yes) {
        return executeInterviewAdd(input, pending);
      }
      return {
        reply: msg(interviewConfirmText(pending, input.applications), "done", yesNo()),
        runtime: input.runtime,
      };
    }
    // Unknown/stale interview pending — clear so the chat can't get stuck.
    return {
      reply: msg("That interview step timed out in this chat. Paste the email again and I’ll restart."),
      runtime: { ...input.runtime, pendingInterview: null },
    };
  }

  // —— Pasted recruiting email: on-device classify → confirmation / rejection / interview ——
  if (
    looksLikePastedRecruitingEmail(trimmed) &&
    !input.runtime.pendingRejection &&
    !input.runtime.pendingApplyConfirm &&
    !input.runtime.pendingInterview &&
    !input.runtime.pendingIncompleteCreate
  ) {
    throwIfAborted(input.signal);
    const intel = await analyzeRecruitingEmail(trimmed, input.ctx, input.signal);
    throwIfAborted(input.signal);
    return startFromRecruitingIntel(input, trimmed, intel);
  }

  if (input.runtime.pendingTemporaryClarification && /^(temporary|today|for now)\b/i.test(trimmed.toLowerCase())) {
    const action = input.runtime.pendingTemporaryClarification;
    if (action.type === "UPDATE_SEARCH_FILTERS" || action.type === "RESET_SEARCH_FILTERS") {
      action.temporary = true;
    }
    const exec = await executeAssistantAction({
      ctx: input.ctx,
      applications: input.applications,
      feeds: input.feeds,
      jobs: input.jobs,
      action,
      confirmationObtained: false,
    });
    const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
    return { reply: msg(exec.result.summary), runtime: { ...input.runtime, actionAudit: auditRows, pendingTemporaryClarification: null } };
  }
  if (input.runtime.pendingTemporaryClarification && /^(permanent|save|always)\b/i.test(trimmed.toLowerCase())) {
    const action = input.runtime.pendingTemporaryClarification;
    if (action.type === "UPDATE_SEARCH_FILTERS" || action.type === "RESET_SEARCH_FILTERS") {
      action.temporary = false;
    }
    const exec = await executeAssistantAction({
      ctx: input.ctx,
      applications: input.applications,
      feeds: input.feeds,
      jobs: input.jobs,
      action,
      confirmationObtained: false,
    });
    const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
    return { reply: msg(exec.result.summary), runtime: { ...input.runtime, actionAudit: auditRows, pendingTemporaryClarification: null } };
  }

  if (input.runtime.pendingConfirmation && /^(confirm|yes|ok)\b/i.test(trimmed)) {
    const action = input.runtime.pendingConfirmation;
    if (action.type === "DELETE_INTERVIEW_STEP" || action.type === "UPDATE_INTERVIEW_STEP") {
      return runInterviewMutation(input, { ...action, requiresConfirmation: false });
    }
    const exec = await executeAssistantAction({
      ctx: input.ctx,
      applications: input.applications,
      feeds: input.feeds,
      jobs: input.jobs,
      action,
      confirmationObtained: true,
    });
    const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
    return {
      reply: msg(exec.result.summary, exec.result.ok ? "done" : "error"),
      runtime: { ...input.runtime, pendingConfirmation: null, actionAudit: auditRows },
    };
  }
  if (input.runtime.pendingConfirmation && /^(cancel|no|stop)\b/i.test(trimmed)) {
    return {
      reply: msg("Canceled. I did not apply that change."),
      runtime: { ...input.runtime, pendingConfirmation: null },
    };
  }

  if (/undo last action/i.test(trimmed)) {
    const last = input.runtime.actionAudit.find((a) => a.success && (a.previousApp || a.createdAppId));
    if (!last) return { reply: msg("There is no reversible action yet."), runtime: input.runtime };
    const { undoAuditRecord } = await import("./executor.ts");
    const text = await undoAuditRecord(input.ctx, last);
    return { reply: msg(text), runtime: input.runtime };
  }

  // Hydrate active interview from chat/apps before follow-ups (survives remounts / dropped runtime).
  const resolvedActive = resolveActiveInterview(input, trimmed);
  if (resolvedActive) {
    input = {
      ...input,
      runtime: {
        ...input.runtime,
        activeInterview: resolvedActive,
        lastFocusedCompany: resolvedActive.company || input.runtime.lastFocusedCompany,
      },
    };
  }

  // Generalized tracker mutations (any NL wording) — stay local, use existing executor.
  const mutationOut = await handleMutationIntent(input, trimmed);
  if (mutationOut) return mutationOut;

  // Interview-list follow-ups (“the first one”, prep) — stay local with conversation memory.
  const interviewFollowUp = await handleInterviewListFollowUp(input, trimmed);
  if (interviewFollowUp) return interviewFollowUp;

  // Actionable job-search requests run locally first; scope only gates free-form/cloud help.
  const focusedCompany = resolveFocusCompany(input);
  let planned = planActionFromText(trimmed);
  // Conversation memory: short tracker follow-ups without a company name stay local.
  if (
    !planned &&
    focusedCompany &&
    (isAppliedDateQuestion(trimmed) || isContextualFollowUp(trimmed.toLowerCase()) || /^(and |also )?(what|when|status|date)\b/i.test(trimmed))
  ) {
    planned = {
      id: Math.random().toString(36).slice(2, 10),
      type: "GET_APPLICATION_DETAILS",
      sourceText: trimmed,
      requiresConfirmation: false,
      company: focusedCompany,
    };
  }
  let dropIncompleteCreate = false;

  // Complete a partial create from the previous turn (role/company follow-up) without cloud.
  // If the user switched to another intent (fit, status, list, …), abandon the incomplete create.
  if (input.runtime.pendingIncompleteCreate) {
    const pending = input.runtime.pendingIncompleteCreate;
    if (planned && planned.type !== "CREATE_APPLICATION") {
      dropIncompleteCreate = true;
    } else if (planned?.type === "CREATE_APPLICATION") {
      planned = mergeCreateApplication(pending, planned);
    } else if (!planned) {
      const needCompany = !pending.company.trim();
      const needRole = !pending.role.trim();
      const bare = trimmed
        .replace(/^(?:the\s+)?(?:company|role|position|title)\s*(?:is|:)?\s*/i, "")
        .replace(/[.,;:!?]+$/g, "")
        .trim();
      if (looksLikePendingCreateSlot(bare) && (needCompany || needRole)) {
        let company = pending.company;
        let role = pending.role;
        if (needCompany && needRole) {
          // Both missing: job-title-looking text → role; otherwise company.
          if (looksLikeJobTitle(bare)) role = bare;
          else company = bare;
        } else if (needCompany) {
          company = bare;
        } else {
          role = bare;
        }
        planned = {
          ...pending,
          company,
          role,
          sourceText: [pending.sourceText, trimmed].filter(Boolean).join("\n"),
          notes: pending.notes || "",
        };
      } else {
        // Unrelated free text — don't keep trapping the user in create flow.
        dropIncompleteCreate = true;
      }
    }
  }

  if (planned) {
    let action = applyConversationContext(planned, focusedCompany);

    // Fill company/role from New positions when the user named a board company (or left role blank).
    if (action.type === "CREATE_APPLICATION") {
      const dismissed = new Set(input.ctx.profile.dismissals.map((d) => d.jobId));
      const open = openBoardJobs(input.jobs, input.applications, input.ctx.profile.boardJobIds, dismissed);
      const textLower = trimmed.toLowerCase();

      if (!action.company.trim()) {
        const named = open.filter((j) => {
          const c = j.company.toLowerCase();
          return textLower.includes(c) || textLower.includes(c.replace(/\s*\([^)]*\)\s*/g, " ").trim());
        });
        const companies = [...new Set(named.map((j) => j.company))];
        if (companies.length === 1) {
          const atCo = named.filter((j) => j.company === companies[0]);
          action = {
            ...action,
            company: companies[0],
            role: atCo.length === 1 ? atCo[0].title : action.role,
            positionUrl: action.positionUrl || (atCo.length === 1 ? atCo[0].url : "") || "",
          };
        }
      }

      if (action.company.trim() && !action.role.trim()) {
        const only = uniqueOpenBoardJobForCompany(
          input.jobs,
          input.applications,
          input.ctx.profile.boardJobIds,
          action.company,
          dismissed,
        );
        if (only) {
          action = {
            ...action,
            role: only.title,
            positionUrl: action.positionUrl || only.url || "",
            company: action.company.trim() || only.company,
          };
        } else {
          const companyKey = action.company.trim().toLowerCase();
          const atCompany = input.applications.filter((a) => {
            const n = a.company_name.toLowerCase();
            return n === companyKey || n.includes(companyKey) || companyKey.includes(n);
          });
          // Only treat as duplicate when a role was never named (blank). A different role creates a new app.
          if (atCompany.length === 1 && !/\bas\b|\bfor\b/i.test(trimmed)) {
            return {
              reply: msg(
                `You’re already tracking ${atCompany[0].company_name} — ${atCompany[0].vacancy_title}. Say if you want status/details, or name a different role to add.`,
              ),
              runtime: { ...input.runtime, pendingIncompleteCreate: null, lastFocusedCompany: atCompany[0].company_name },
            };
          }
        }
      }
    }

    if (action.type === "GET_APPLICATION_DETAILS" && !action.company.trim()) {
      return {
        reply: msg("Which company/application do you mean? Tell me the company name and I’ll pull it from your tracker locally."),
        runtime: {
          ...input.runtime,
          pendingIncompleteCreate: dropIncompleteCreate ? null : input.runtime.pendingIncompleteCreate,
          lastFocusedCompany: focusedCompany,
        },
      };
    }
    const validation = validateAction(action);
    if (!validation.ok) {
      if (action.type === "CREATE_APPLICATION") {
        const needBoth = !action.company.trim() && !action.role.trim();
        // Unclear text without a strict create command → clarify, don't open pending create.
        if (needBoth && !/\b(add|create|track|log|save)\b.{0,20}\b(application|job)\b/i.test(trimmed) && !/^(i|ich).{0,12}(applied|beworben)\s+(to|at|for|with|bei|als)\b/i.test(trimmed)) {
          const clar = unclearCreateClarification(trimmed);
          return {
            reply: {
              ...msg(clar.reply),
              rich: { kind: "choices", choices: clar.choices },
            },
            runtime: {
              ...input.runtime,
              pendingIncompleteCreate: null,
              lastFocusedCompany: focusedCompany,
            },
          };
        }
        return {
          reply: msg(createMissingPrompt(action)),
          runtime: {
            ...input.runtime,
            pendingIncompleteCreate: needBoth ? null : action,
            lastFocusedCompany: action.company.trim() || focusedCompany,
          },
        };
      }
      return {
        reply: msg(validation.error || "I need a bit more detail to do that."),
        runtime: {
          ...input.runtime,
          pendingIncompleteCreate: dropIncompleteCreate ? null : input.runtime.pendingIncompleteCreate,
        },
      };
    }
    const reason = confirmationReason(action);
    if (reason) {
      return {
        reply: msg(`${reason}\nAction: ${action.type}`),
        runtime: { ...input.runtime, pendingConfirmation: action, pendingIncompleteCreate: null },
      };
    }
    if (
      (action.type === "UPDATE_SEARCH_FILTERS" || action.type === "RESET_SEARCH_FILTERS") &&
      !/\btoday\b|\btemporary|temporarily|permanent|save\b/i.test(trimmed.toLowerCase())
    ) {
      return {
        reply: msg("Should I apply this filter change temporarily (for today) or permanently (saved preferences)?"),
        runtime: { ...input.runtime, pendingTemporaryClarification: action, pendingIncompleteCreate: null },
      };
    }
    const exec = await executeAssistantAction({
      ctx: input.ctx,
      applications: input.applications,
      feeds: input.feeds,
      jobs: input.jobs,
      action,
      confirmationObtained: false,
    });
    const auditRows = await appendAudit(input.ctx.services.local, exec.audit);
    const focused =
      (exec.result.data && typeof exec.result.data === "object" && "company_name" in exec.result.data
        ? String((exec.result.data as { company_name?: string }).company_name || "")
        : "") ||
      ("company" in action ? String(action.company || "") : "") ||
      focusedCompany;

    let lastInterviewList = input.runtime.lastInterviewList;
    let lastInterviewFocusIndex = input.runtime.lastInterviewFocusIndex;
    if (action.type === "GET_INTERVIEWS" && exec.result.ok && Array.isArray(exec.result.data)) {
      lastInterviewList = (exec.result.data as Array<{ app: Application; step: { id: string; short_name: string; title: string; scheduled_at: string | null } }>).map(
        (x) => ({
          appId: x.app.id,
          company: x.app.company_name,
          role: x.app.vacancy_title,
          stepId: x.step.id,
          stepName: x.step.short_name || x.step.title,
          scheduledAt: x.step.scheduled_at,
        }),
      );
      lastInterviewFocusIndex = null;
    } else if (action.type === "GET_NEXT_INTERVIEW" && exec.result.ok && exec.result.data && typeof exec.result.data === "object" && "app" in exec.result.data) {
      const row = exec.result.data as { app: Application; step: { id: string; short_name: string; title: string; scheduled_at: string | null } };
      lastInterviewList = [
        {
          appId: row.app.id,
          company: row.app.company_name,
          role: row.app.vacancy_title,
          stepId: row.step.id,
          stepName: row.step.short_name || row.step.title,
          scheduledAt: row.step.scheduled_at,
        },
      ];
      lastInterviewFocusIndex = 0;
    }

    const markedRejected =
      exec.result.ok &&
      (action.type === "PROCESS_REJECTION_MESSAGE" || (action.type === "UPDATE_APPLICATION_STATUS" && action.status === "rejected"));
    const coachCompany =
      ("company" in action && action.company?.trim()) ||
      focused ||
      "";
    return {
      reply: msg(
        markedRejected
          ? `${exec.result.summary}\n\nWant coaching on what to improve from this rejection?`
          : exec.result.summary,
        exec.result.ok ? "done" : "error",
        markedRejected && coachCompany
          ? choices([{ id: "coach", label: "Learn from this rejection", value: `Learn from this rejection at ${coachCompany}` }])
          : richFromExecData(exec.result.data),
      ),
      runtime: {
        ...input.runtime,
        pendingConfirmation: null,
        pendingIncompleteCreate: null,
        actionAudit: auditRows,
        lastFocusedCompany: exec.result.ok && focused ? focused : focusedCompany,
        lastInterviewList,
        lastInterviewFocusIndex,
      },
    };
  }

  const runtimeAfterDrop = dropIncompleteCreate
    ? { ...input.runtime, pendingIncompleteCreate: null }
    : input.runtime;

  const scope = await guardScopeAsync(trimmed, {
    hasActiveContext: Boolean(
      runtimeAfterDrop.activeInterview ||
        runtimeAfterDrop.lastFocusedCompany ||
        runtimeAfterDrop.lastInterviewList?.length ||
        runtimeAfterDrop.conversationFocus?.lastAgent,
    ),
    looksLikeFollowUp: looksLikeContextualFollowUp(trimmed) || looksLikeMutationRequest(trimmed),
    looksLikeTrackerMutation: looksLikeTrackerMutation(trimmed, input.applications),
    followUpResolved: Boolean(runtimeAfterDrop.conversationFocus?.pendingClarification),
    companies: input.applications.map((a) => a.company_name),
    askNanoIsJobSearch:
      input.ctx.device === "available"
        ? async (text) => {
            try {
              const res = await input.ctx.runner.json(
                "ONLY_ON_DEVICE",
                [
                  "Is this message about job search, careers, applications, interviews, CV, salary, or workplace?",
                  'Reply JSON: { "jobSearch": true|false, "confidence": 0-1 }.',
                  "If unsure, set confidence below 0.6.",
                  "",
                  `Message: """${text.slice(0, 500)}"""`,
                ].join("\n"),
                {
                  type: "object",
                  properties: { jobSearch: { type: "boolean" }, confidence: { type: "number" } },
                  required: ["jobSearch", "confidence"],
                },
              );
              if (res.where !== "LOCAL") return null;
              const d = res.data as { jobSearch?: unknown; confidence?: unknown };
              const conf = typeof d.confidence === "number" ? d.confidence : 0;
              if (conf < 0.6) return null;
              return d.jobSearch === true ? true : d.jobSearch === false ? false : null;
            } catch {
              return null;
            }
          }
        : undefined,
  });
  if (!scope.allowed) return { reply: msg(scope.response || "I can only help with job-search topics."), runtime: runtimeAfterDrop };

  // Bare role/title replies must never hit the cloud — ask what they meant locally.
  if (looksLikeJobTitle(trimmed) && trimmed.length <= 80 && !/[?]/.test(trimmed)) {
    return {
      reply: msg(
        `Got it — “${trimmed}”. Is this the role for an interview I should add (tell me the company), or should I create a new application?`,
      ),
      runtime: {
        ...runtimeAfterDrop,
        pendingIncompleteCreate: {
          id: Math.random().toString(36).slice(2, 10),
          type: "CREATE_APPLICATION",
          sourceText: trimmed,
          requiresConfirmation: false,
          company: "",
          role: trimmed,
          appliedOn: todayIso(),
          notes: "",
          positionUrl: "",
        },
      },
    };
  }

  const parsed = parseInterviewMessage(trimmed);
  if (parsed.kind === "other") {
    const focus = runtimeAfterDrop.conversationFocus;
    if (
      isShortTrackerFollowUp(trimmed) &&
      focus &&
      isAnswerScopeFresh(focus.turnsSinceFocus) &&
      (focus.lastAnswer || focus.lastScope)
    ) {
      const kind =
        focus.lastAnswer?.kind === "industryFocus" || focus.lastGraphKind === "whereToFocus"
          ? "industry ranking"
          : focus.lastAnswer?.kind === "rejectionsByIndustry"
            ? "industry breakdown"
            : "review";
      return {
        reply: {
          ...msg(
            `Do you mean the ${kind} above? I can list the positions, compare another period, or show what to learn.`,
          ),
          rich: {
            kind: "choices",
            choices: [
              { id: "list-pos", label: "Which positions?", value: "and which positions?" },
              { id: "learn", label: "What should I learn next?", value: "What should I learn next?" },
              { id: "period", label: "Compare all history", value: "Which industry should I focus on across all history?" },
            ],
          },
        },
        runtime: runtimeAfterDrop,
      };
    }
    const hybrid = await hybridAssistantReply(input);
    return { reply: msg(hybrid), runtime: runtimeAfterDrop };
  }
  return {
    reply: msg("I parsed that recruiting message, but I need one more detail: which company/application should I update?"),
    runtime: runtimeAfterDrop,
  };
}
