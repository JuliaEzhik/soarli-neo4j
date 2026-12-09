import {
  analyzeJob,
  buildCardSnapshot,
  changeStatus,
  createApplication,
  cvHash,
  DEFAULT_PREFERENCES,
  deleteStep,
  emptyStep,
  normalizePreferences,
  todayIso,
  type Application,
  type InterviewStep,
  type Job,
  upsertStep,
} from "@soarli/core";
import { formatDate, formatDateTime } from "../../components/tracker/dates.ts";
import { createApplicationDoc, deleteApplication, saveApplication, type FeedDoc } from "../data.ts";
import { loadAnalysis, saveAnalysis } from "../profile.ts";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import { detectPossibleDuplicate, isJobAlreadyApplied, openBoardJobs, resolveApplication, resolveBoardJob } from "./matchers.ts";
import type { ActionAuditRecord, AssistantAction, AssistantActionResult, NextInterviewInfo } from "./types.ts";

function friendlyStatus(status: string): string {
  const map: Record<string, string> = {
    pre_applied: "Pre-applied",
    applied: "Applied",
    interviewing: "Interviewing",
    offer: "Offer",
    rejected: "Rejected",
    withdrawn: "Withdrawn",
    pending: "Pending",
    pass: "Passed",
    fail: "Failed",
    done: "Done",
  };
  return map[status] ?? status.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const STATUS_ORDER = ["pre_applied", "applied", "interviewing", "offer", "rejected", "withdrawn"] as const;
/** Keep chat replies short — show newest N apps per status, then ellipsis. */
const STATUS_LIST_PREVIEW_LIMIT = 10;

function emptyStatusListMessage(filter: string | undefined): string {
  switch (filter) {
    case "offer":
      return "No worries, my dear friend — you’ll get one soon ❤️ The main thing is don’t give up; you’ll make it!";
    case "pre_applied":
      return "No pre-applied roles right now. When something catches your eye, save it here and we’ll keep track together.";
    case "applied":
      return "Nothing in Applied at the moment. One thoughtful application at a time — you’ve got this.";
    case "interviewing":
      return "No applications in Interviewing right now. Your next invite is out there — keep going!";
    case "rejected":
      return "No rejected applications right now — that’s a good sign. Keep going!";
    case "withdrawn":
      return "Nothing marked withdrawn. Clear slate on that front.";
    case "unanswered":
      return "No quiet applications waiting on a reply (7+ days). Nice — everything’s still moving.";
    default:
      return "No matching applications found.";
  }
}

function sortAppsNewestFirst(apps: Application[]): Application[] {
  return [...apps].sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || "") || (b.applied_on || "").localeCompare(a.applied_on || ""));
}

/** Format app lines capped to the newest N, with “…” when more remain. */
function formatCappedAppLines(
  apps: Application[],
  opts: { withStatus?: boolean; limit?: number } = {},
): string[] {
  const limit = opts.limit ?? STATUS_LIST_PREVIEW_LIMIT;
  const sorted = sortAppsNewestFirst(apps);
  const shown = sorted.slice(0, limit);
  const lines = shown.map((a) => {
    const statusBit = opts.withStatus ? ` · ${friendlyStatus(a.status)}` : "";
    return `- **${a.company_name}** — ${a.vacancy_title}${statusBit}`;
  });
  const remaining = sorted.length - shown.length;
  if (remaining > 0) {
    lines.push(`- …`);
    lines.push(`- _(+${remaining} more)_`);
  }
  return lines;
}

function formatApplicationsOverview(applications: Application[]): string {
  const lines: string[] = ["### Application status overview", ""];
  const empty: string[] = [];
  let total = 0;
  for (const status of STATUS_ORDER) {
    const group = applications.filter((a) => a.status === status);
    total += group.length;
    if (!group.length) {
      empty.push(friendlyStatus(status));
      continue;
    }
    lines.push(`### ${friendlyStatus(status)} · ${group.length}`);
    lines.push(...formatCappedAppLines(group));
    lines.push("");
  }
  if (empty.length) {
    lines.push(`**Empty:** ${empty.join(" · ")}`);
    lines.push("");
  }
  lines.push(`**Total tracked:** ${total}`);
  return lines.join("\n").trim();
}

function formatStatusList(filter: string | undefined, list: Application[]): string {
  const title = filter && filter !== "all" && filter !== "active" && filter !== "unanswered"
    ? friendlyStatus(filter)
    : filter === "active"
      ? "Active applications"
      : filter === "unanswered"
        ? "Waiting on a reply"
        : "Applications";
  return [`### ${title} · ${list.length}`, "", ...formatCappedAppLines(list, { withStatus: filter === "active" || filter === "all" || !filter })].join(
    "\n",
  );
}

function formatNextInterview(app: Application, step: InterviewStep): string {
  const stage = step.short_name || step.title || "Interview";
  const when = step.scheduled_at ? formatDateTime(step.scheduled_at) : "Date TBD";
  const duration = step.duration_minutes ? `${step.duration_minutes} min` : "";
  const lines = [
    "### Your next interview",
    "",
    `**${app.company_name}**`,
    app.vacancy_title,
    "",
    `- **Stage:** ${stage}`,
    `- **When:** ${when}${duration ? ` · ${duration}` : ""}`,
  ];
  if (step.meeting_url) lines.push(`- **Meeting:** ${step.meeting_url}`);
  const format = step.notes?.match(/\bFormat:\s*([^\n]+)/i)?.[1]?.trim();
  if (format) lines.push(`- **Format:** ${format}`);
  return lines.join("\n");
}

function formatInterviewList(
  list: Array<{ app: Application; step: InterviewStep }>,
  label: string,
): string {
  const lines = [`### Interviews · ${label}`, "", `You have **${list.length}** interview${list.length === 1 ? "" : "s"} ${label}.`, ""];
  const capped = list.slice(0, STATUS_LIST_PREVIEW_LIMIT);
  for (const [i, x] of capped.entries()) {
    const stage = x.step.short_name || x.step.title || "Interview";
    const when = x.step.scheduled_at ? formatDateTime(x.step.scheduled_at) : "Date TBD";
    lines.push(`${i + 1}. **${x.app.company_name}** — ${x.app.vacancy_title}`);
    lines.push(`   - ${stage} · ${when}`);
  }
  const remaining = list.length - capped.length;
  if (remaining > 0) {
    lines.push(`- …`);
    lines.push(`- _(+${remaining} more)_`);
  }
  return lines.join("\n");
}

function toIsoFromMaybe(input?: string | null): string | null {
  if (!input) return null;
  const raw = input.trim();
  // Keep local wall-clock datetimes from emails (avoid UTC shift via Date.toISOString).
  const local = raw.match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})(?::\d{2})?/);
  if (local) {
    return `${local[1]}T${local[2].padStart(2, "0")}:${local[3]}:00`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T12:00:00`;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  const y = parsed.getFullYear();
  const m = String(parsed.getMonth() + 1).padStart(2, "0");
  const d = String(parsed.getDate()).padStart(2, "0");
  const hh = String(parsed.getHours()).padStart(2, "0");
  const mm = String(parsed.getMinutes()).padStart(2, "0");
  return `${y}-${m}-${d}T${hh}:${mm}:00`;
}

function nextInterview(app: Application): InterviewStep | null {
  return (
    [...app.interview_steps]
      .filter((s) => s.status === "pending")
      .sort((a, b) => (a.scheduled_at || "9999").localeCompare(b.scheduled_at || "9999"))[0] ?? null
  );
}

export function listUpcomingInterviews(apps: Application[]): NextInterviewInfo[] {
  return apps
    .map((app) => ({ app, step: nextInterview(app) }))
    .filter((x): x is { app: Application; step: InterviewStep } => Boolean(x.step))
    .sort((a, b) => (a.step.scheduled_at || "9999").localeCompare(b.step.scheduled_at || "9999"));
}

/** All interview steps with a schedule (or pending), sorted soonest-first. */
export function listScheduledInterviews(apps: Application[]): NextInterviewInfo[] {
  const rows: NextInterviewInfo[] = [];
  for (const app of apps) {
    for (const step of app.interview_steps) {
      if (!step.scheduled_at && step.status !== "pending") continue;
      rows.push({ app, step });
    }
  }
  return rows.sort((a, b) => (a.step.scheduled_at || "9999").localeCompare(b.step.scheduled_at || "9999"));
}

function inNextWeek(iso: string | null | undefined, now = Date.now()): boolean {
  if (!iso) return false;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return false;
  return ms >= now && ms <= now + 7 * 86400000;
}

function inThisMonth(iso: string | null | undefined, now = new Date()): boolean {
  if (!iso) return false;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return false;
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getTime() >= now.getTime() - 86400000;
}

function companyMatches(appName: string, query?: string): boolean {
  if (!query?.trim()) return true;
  const a = appName.toLowerCase();
  const q = query.trim().toLowerCase();
  return a === q || a.includes(q) || q.includes(a);
}

function stepMatches(step: InterviewStep, hint?: string): boolean {
  if (!hint?.trim()) return true;
  const h = hint.trim().toLowerCase();
  const name = `${step.short_name} ${step.title}`.toLowerCase();
  return name.includes(h);
}

export interface ExecInput {
  ctx: SoarliContext;
  applications: Application[];
  feeds: FeedDoc[];
  jobs?: Job[];
  action: AssistantAction;
  confirmationObtained: boolean;
}

export interface ExecOutput {
  result: AssistantActionResult;
  audit: ActionAuditRecord;
}

export async function executeAssistantAction(input: ExecInput): Promise<ExecOutput> {
  const { ctx, applications, action, confirmationObtained } = input;
  const user = ctx.user;
  const baseAudit: Omit<ActionAuditRecord, "success" | "summary"> = {
    id: action.id,
    at: Date.now(),
    type: action.type,
    sourceText: action.sourceText,
    touchedApplicationId: undefined,
    previousApp: null,
    nextApp: null,
    createdAppId: undefined,
    previousPrefs: null,
    nextPrefs: null,
    confirmationObtained,
  };

  if (!user) {
    return {
      result: { ok: false, summary: "Please sign in first." },
      audit: { ...baseAudit, success: false, summary: "Blocked: no signed-in user." },
    };
  }

  try {
    if (action.type === "GET_APPLICATIONS") {
      if (action.filter === "overview") {
        const summary = applications.length
          ? formatApplicationsOverview(applications)
          : "Your tracker is empty for now — add a role whenever you’re ready, and I’ll help you follow every status.";
        return {
          result: { ok: true, summary, data: applications },
          audit: { ...baseAudit, success: true, summary: `Overview of ${applications.length} applications.` },
        };
      }
      const list = applications.filter((a) => {
        if (action.filter === "pre_applied") return a.status === "pre_applied";
        if (action.filter === "applied") return a.status === "applied";
        if (action.filter === "rejected") return a.status === "rejected";
        if (action.filter === "offer") return a.status === "offer";
        if (action.filter === "withdrawn") return a.status === "withdrawn";
        if (action.filter === "interviewing") return a.status === "interviewing";
        if (action.filter === "active") return !["rejected", "withdrawn", "offer"].includes(a.status);
        if (action.filter === "unanswered") {
          const last = [...a.status_history].sort((x, y) => x.changed_at.localeCompare(y.changed_at)).at(-1);
          if (!last) return false;
          const days = Math.round((Date.now() - Date.parse(last.changed_at)) / 86400000);
          return a.status === "applied" && days >= 7;
        }
        return true;
      });
      const summary = list.length ? formatStatusList(action.filter, list) : emptyStatusListMessage(action.filter);
      return {
        result: { ok: true, summary, data: list },
        audit: { ...baseAudit, success: true, summary: `Listed ${list.length} applications.` },
      };
    }

    if (action.type === "GET_OPEN_POSITIONS") {
      const jobs = input.jobs ?? [];
      const dismissed = new Set(ctx.profile.dismissals.map((d) => d.jobId));
      const stale = jobs.filter((j) => (ctx.profile.boardJobIds ?? []).includes(j.id) && isJobAlreadyApplied(j, applications));
      if (stale.length) {
        const staleIds = new Set(stale.map((j) => j.id));
        await ctx.updateProfile((p) => ({
          ...p,
          boardJobIds: (p.boardJobIds ?? []).filter((id) => !staleIds.has(id)),
        }));
      }
      const list = openBoardJobs(jobs, applications, ctx.profile.boardJobIds, dismissed).slice(0, 25);
      const summary = list.length
        ? `Here are the positions currently in your apply list (from New positions):\n${list
            .map((j) => `- ${j.company} — ${j.title}${j.location ? ` (${j.location})` : ""}`)
            .join("\n")}`
        : "Your apply list is empty right now. Open New positions to refresh matching roles.";
      return {
        result: { ok: true, summary, data: list },
        audit: { ...baseAudit, success: true, summary: `Listed ${list.length} open positions locally.` },
      };
    }

    if (action.type === "COMPARE_FIT_LOCAL") {
      if (ctx.profile.cvText.trim().length < 50) {
        return {
          result: {
            ok: false,
            summary: "Import your CV in Settings first — fit scores and missing skills stay on this device.",
          },
          audit: { ...baseAudit, success: false, summary: "No CV for local fit compare." },
        };
      }
      const jobs = input.jobs ?? [];
      const dismissed = new Set(ctx.profile.dismissals.map((d) => d.jobId));
      const stale = jobs.filter((j) => (ctx.profile.boardJobIds ?? []).includes(j.id) && isJobAlreadyApplied(j, applications));
      if (stale.length) {
        const staleIds = new Set(stale.map((j) => j.id));
        await ctx.updateProfile((p) => ({
          ...p,
          boardJobIds: (p.boardJobIds ?? []).filter((id) => !staleIds.has(id)),
        }));
      }
      const board = openBoardJobs(jobs, applications, ctx.profile.boardJobIds, dismissed).slice(0, 8);
      if (!board.length) {
        return {
          result: {
            ok: false,
            summary: "Your New positions list is empty (or you’ve already applied to everything on it), so I can’t compare fits yet.",
          },
          audit: { ...baseAudit, success: false, summary: "No board jobs for fit compare." },
        };
      }
      const hash = cvHash(ctx.profile.cvText, ctx.profile.prefs);
      const analyzeCtx = {
        cvText: ctx.profile.cvText,
        prefs: ctx.profile.prefs,
        runner: ctx.runner,
        cfg: ctx.cfg,
        dismissReasons: ctx.profile.dismissals.map((d) => d.reason).filter(Boolean),
      };
      const ranked: { job: Job; score: number; missing: string; summary: string; engine: string }[] = [];
      for (const job of board) {
        const cached = await loadAnalysis(ctx.services.local, user.uid, job.id, hash);
        const analysis =
          cached ??
          (await (async () => {
            const next = await analyzeJob(job, analyzeCtx);
            await saveAnalysis(ctx.services.local, user.uid, next);
            return next;
          })());
        ranked.push({
          job,
          score: analysis.fit.score,
          missing: analysis.fit.missing,
          summary: analysis.fit.fitSummary,
          engine: analysis.fitEngine,
        });
      }
      ranked.sort((a, b) => b.score - a.score);
      const top = ranked.slice(0, 3);
      const best = top[0];
      const summary = `Best fit right now: ${best.job.company} — ${best.job.title} (${Math.round(best.score)}%).`;
      return {
        result: {
          ok: true,
          summary,
          data: {
            kind: "fitCompare" as const,
            items: top.map((r, i) => ({
              rank: i + 1,
              company: r.job.company,
              title: r.job.title,
              score: Math.round(r.score),
              missing: r.missing || "Nothing critical flagged",
              summary: r.summary || "Scored on this device",
            })),
          },
        },
        audit: { ...baseAudit, success: true, summary: `Compared ${ranked.length} positions locally.` },
      };
    }

    if (action.type === "GET_APPLICATION_DETAILS") {
      const resolved = resolveApplication(applications, { company: action.company });
      if (!resolved) throw new Error(`No application found for ${action.company}.`);
      const app = resolved.app;
      const timeline = app.interview_steps.length
        ? app.interview_steps
            .map((s, i) => {
              const name = s.short_name || s.title || `Interview ${i + 1}`;
              const when = s.scheduled_at ? formatDateTime(s.scheduled_at) : "date TBD";
              return `${i + 1}. **${name}** — ${friendlyStatus(s.status)} · ${when}`;
            })
            .join("\n")
        : "";
      const summary = [
        `### ${app.company_name}`,
        "",
        app.vacancy_title,
        "",
        `- **Status:** ${friendlyStatus(app.status)}`,
        app.applied_on ? `- **Applied:** ${formatDate(app.applied_on)}` : "",
        timeline ? `\n**Interview timeline**\n${timeline}` : "\n_No interview events yet._",
      ]
        .filter(Boolean)
        .join("\n");
      return {
        result: { ok: true, summary, touchedApplicationId: app.id, data: app },
        audit: { ...baseAudit, success: true, summary: `Fetched details for ${app.company_name}.`, touchedApplicationId: app.id },
      };
    }

    if (action.type === "GET_NEXT_INTERVIEW") {
      const all = listScheduledInterviews(applications).filter(
        (x) =>
          companyMatches(x.app.company_name, action.company) &&
          stepMatches(x.step, action.stepNameHint) &&
          (!x.step.scheduled_at || Date.parse(x.step.scheduled_at) >= Date.now() - 3600000),
      );
      const first = all[0];
      const summary = first
        ? formatNextInterview(first.app, first.step)
        : action.company
          ? `You have no upcoming interviews with **${action.company}** in your tracker.`
          : "You have no upcoming interviews in your tracker.";
      return {
        result: { ok: true, summary, data: first ?? null, touchedApplicationId: first?.app.id },
        audit: { ...baseAudit, success: true, summary: "Fetched next interview.", touchedApplicationId: first?.app.id },
      };
    }

    if (action.type === "GET_INTERVIEWS") {
      const window = action.window || "upcoming";
      let list = listScheduledInterviews(applications).filter(
        (x) => companyMatches(x.app.company_name, action.company) && stepMatches(x.step, action.stepNameHint),
      );
      if (window === "next_week") list = list.filter((x) => inNextWeek(x.step.scheduled_at));
      else if (window === "this_month") list = list.filter((x) => inThisMonth(x.step.scheduled_at));
      else if (window === "upcoming" || window === "next") {
        list = list.filter((x) => !x.step.scheduled_at || Date.parse(x.step.scheduled_at) >= Date.now() - 3600000);
      }
      const label =
        window === "next_week" ? "next week" : window === "this_month" ? "this month" : "upcoming";
      const summary = list.length
        ? formatInterviewList(list, label)
        : action.company
          ? `No **${label}** interviews found for **${action.company}**.`
          : `You don't have interviews scheduled ${label === "upcoming" ? "yet" : `for **${label}**`}.`;
      return {
        result: { ok: true, summary, data: list },
        audit: { ...baseAudit, success: true, summary: `Fetched ${list.length} interview steps.` },
      };
    }

    if (action.type === "GET_SEARCH_FILTERS") {
      const p = normalizePreferences(ctx.profile.prefs);
      const summary = [
        `Countries: ${p.countries.join(", ")}`,
        `Cities: ${p.cities.length ? p.cities.join(", ") : "(any)"}`,
        `Remote: ${p.remotePreference}`,
        `Exclude companies: ${p.companiesExclude.length ? p.companiesExclude.join(", ") : "(none)"}`,
        `Include companies: ${p.companiesInclude.length ? p.companiesInclude.join(", ") : "(none)"}`,
      ].join("\n");
      return {
        result: { ok: true, summary, data: p },
        audit: { ...baseAudit, success: true, summary: "Read search filters." },
      };
    }

    if (action.type === "RESET_SEARCH_FILTERS") {
      const prev = normalizePreferences(ctx.profile.prefs);
      await ctx.updateProfile({ prefs: { ...DEFAULT_PREFERENCES } });
      return {
        result: { ok: true, summary: `Reset search filters${action.temporary ? " for now" : ""}.`, reversible: true },
        audit: { ...baseAudit, success: true, summary: "Reset search filters.", previousPrefs: prev, nextPrefs: { ...DEFAULT_PREFERENCES } },
      };
    }

    if (action.type === "UPDATE_SEARCH_FILTERS") {
      const prev = normalizePreferences(ctx.profile.prefs);
      const patch = { ...action.patch };
      if (patch.companiesExclude?.includes("@applied_companies")) {
        patch.companiesExclude = [...new Set(applications.map((a) => a.company_name).filter(Boolean))];
      }
      const next = normalizePreferences({
        ...prev,
        ...patch,
      });
      await ctx.updateProfile({ prefs: next });
      const summary = [
        `Updated filters${action.temporary ? " for today" : " permanently"}.`,
        patch.remotePreference ? `Remote: ${next.remotePreference}` : "",
        patch.cities ? `Cities: ${next.cities.join(", ") || "(any)"}` : "",
        patch.companiesExclude ? `Excluded companies: ${next.companiesExclude.join(", ") || "(none)"}` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return {
        result: { ok: true, summary, reversible: true, data: next },
        audit: { ...baseAudit, success: true, summary: "Updated search filters.", previousPrefs: prev, nextPrefs: next },
      };
    }

    if (action.type === "CREATE_APPLICATION") {
      const dup = detectPossibleDuplicate(applications, action.company, action.role);
      if (dup) {
        return {
          result: {
            ok: false,
            summary: `Possible duplicate found: ${dup.company_name} — ${dup.vacancy_title}. I did not create a new one.`,
            touchedApplicationId: dup.id,
          },
          audit: { ...baseAudit, success: false, summary: "Blocked duplicate application creation.", touchedApplicationId: dup.id },
        };
      }

      const jobs = input.jobs ?? [];
      const matchedJob = resolveBoardJob(jobs, ctx.profile.boardJobIds, {
        company: action.company,
        role: action.role,
      });
      // A current CV comparison isn't evidence for a backdated application.
      const analysis = matchedJob && (!action.appliedOn || action.appliedOn === todayIso())
        ? await loadAnalysis(ctx.services.local, user.uid, matchedJob.id, cvHash(ctx.profile.cvText, ctx.profile.prefs)).catch(() => null)
        : null;

      const app = createApplication({
        company_name: action.company.trim(),
        vacancy_title: action.role.trim(),
        position_url: action.positionUrl || matchedJob?.url || "",
        job_description: matchedJob?.description || "",
        required_skills: analysis?.parsed.skills ?? [],
        card: matchedJob ? buildCardSnapshot(matchedJob, analysis ?? null) : null,
        status: "applied",
        applied_on: action.appliedOn || undefined,
        jobId: matchedJob?.id ?? null,
      });
      const id = await createApplicationDoc(
        ctx.services.db,
        user.uid,
        {
          ...app,
          notes: [action.notes || "", action.location ? `Location: ${action.location}` : ""].filter(Boolean).join("\n"),
        },
        matchedJob?.id,
      );

      if (matchedJob) {
        await ctx.updateProfile((p) => ({
          ...p,
          boardJobIds: (p.boardJobIds ?? []).filter((jid) => jid !== matchedJob.id),
        }));
      }

      const boardNote = matchedJob
        ? ` Also removed it from New positions.`
        : ` (No matching New positions card found — tracker entry created only.)`;
      return {
        result: {
          ok: true,
          summary: `Created application: ${action.company} — ${action.role}.${boardNote}`,
          touchedApplicationId: id,
          reversible: true,
        },
        audit: { ...baseAudit, success: true, summary: "Created application.", createdAppId: id, touchedApplicationId: id },
      };
    }

    if (action.type === "UPDATE_APPLICATION_STATUS" || action.type === "PROCESS_REJECTION_MESSAGE") {
      const resolved = resolveApplication(applications, { company: action.company, role: action.role });
      if (!resolved) throw new Error("I could not match this update to an existing application.");
      if (resolved.ambiguous.length > 1) {
        return {
          result: {
            ok: false,
            summary: `I found multiple matches: ${resolved.ambiguous.map((a) => `${a.company_name} — ${a.vacancy_title}`).join("; ")}. Please specify the role.`,
          },
          audit: { ...baseAudit, success: false, summary: "Ambiguous application match." },
        };
      }
      const app = resolved.app;
      const prev = { ...app };
      const status = action.type === "PROCESS_REJECTION_MESSAGE" ? "rejected" : action.status;
      const result = action.type === "PROCESS_REJECTION_MESSAGE" ? "fail" : action.result;
      const next = changeStatus(app, status, { date: action.date, result });
      await saveApplication(ctx.services.db, user.uid, next);
      return {
        result: { ok: true, summary: `Updated ${next.company_name} to ${next.status}.`, touchedApplicationId: next.id, reversible: true },
        audit: {
          ...baseAudit,
          success: true,
          summary: `Status changed to ${next.status}.`,
          touchedApplicationId: next.id,
          previousApp: prev,
          nextApp: next,
        },
      };
    }

    if (action.type === "ADD_INTERVIEW") {
      const resolved = resolveApplication(applications, { company: action.company, role: action.role });
      if (!resolved) throw new Error("I could not match this interview to an existing application.");
      if (resolved.ambiguous.length > 1) {
        return {
          result: {
            ok: false,
            summary: `I found multiple matches: ${resolved.ambiguous.map((a) => `${a.company_name} — ${a.vacancy_title}`).join("; ")}. Please specify the role.`,
          },
          audit: { ...baseAudit, success: false, summary: "Ambiguous application match." },
        };
      }
      const app = resolved.app;
      const stepName = action.stepName || "Interview";
      const scheduled = toIsoFromMaybe(action.scheduledAt);
      const meetingUrl = action.meetingUrl || "";
      const duplicate = app.interview_steps.some((s) => {
        const sameName = (s.short_name || s.title).trim().toLowerCase() === stepName.trim().toLowerCase();
        if (!sameName) return false;
        if (meetingUrl && s.meeting_url && s.meeting_url === meetingUrl) return true;
        if (scheduled && s.scheduled_at && s.scheduled_at.slice(0, 10) === scheduled.slice(0, 10)) return true;
        if (!scheduled && !meetingUrl) return true;
        return false;
      });
      if (duplicate) {
        return {
          result: {
            ok: true,
            summary: `You already have “${stepName}” on ${app.company_name} — ${app.vacancy_title}. Nothing new added.`,
            touchedApplicationId: app.id,
            reversible: false,
          },
          audit: { ...baseAudit, success: true, summary: "Skipped duplicate interview step.", touchedApplicationId: app.id },
        };
      }
      const prev = { ...app };
      const step = emptyStep(app.interview_steps.length + 1);
      const duration =
        typeof action.durationMinutes === "number" && action.durationMinutes > 0 ? action.durationMinutes : null;
      const merged = upsertStep(app, {
        ...step,
        short_name: stepName,
        title: stepName,
        scheduled_at: scheduled,
        duration_minutes: duration,
        meeting_url: meetingUrl,
        with_people: action.withPeople || "",
        notes: action.notes || "",
      });
      const next = merged.status === "applied" ? changeStatus(merged, "interviewing") : merged;
      await saveApplication(ctx.services.db, user.uid, next);
      const savedStep = next.interview_steps.find((s) => s.id === step.id) || {
        ...step,
        short_name: stepName,
        title: stepName,
        scheduled_at: scheduled,
        duration_minutes: duration,
        meeting_url: meetingUrl,
      };
      const whenLabel = scheduled
        ? ` (${scheduled.slice(0, 10)} ${scheduled.slice(11, 16)}${duration ? `, ${duration} min` : ""})`
        : "";
      return {
        result: {
          ok: true,
          summary: `Added interview step for ${next.company_name}${whenLabel}.`,
          touchedApplicationId: next.id,
          reversible: true,
          data: { app: next, step: savedStep },
        },
        audit: {
          ...baseAudit,
          success: true,
          summary: "Interview step added.",
          touchedApplicationId: next.id,
          previousApp: prev,
          nextApp: next,
        },
      };
    }

    if (action.type === "UPDATE_INTERVIEW_STEP") {
      const app = applications.find((a) => a.id === action.applicationId);
      if (!app) throw new Error("I couldn’t find that application in your tracker anymore.");
      const step = app.interview_steps.find((s) => s.id === action.stepId);
      if (!step) throw new Error("I couldn’t find that interview step anymore.");
      const prev = { ...app, interview_steps: app.interview_steps.map((s) => ({ ...s })) };
      const patch = action.patch;
      let notes = step.notes || "";
      if (patch.format) {
        if (/\bFormat:\s*[^\n]+/i.test(notes)) notes = notes.replace(/\bFormat:\s*[^\n]+/i, `Format: ${patch.format}`);
        else notes = [notes, `Format: ${patch.format}`].filter(Boolean).join("\n");
      }
      if (patch.notesAppend) notes = [notes, patch.notesAppend].filter(Boolean).join("\n");
      const whenNote = patch.scheduledAt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(patch.scheduledAt)
        ? `When: ${patch.scheduledAt.slice(0, 10)} ${patch.scheduledAt.slice(11, 16)}${
            (patch.durationMinutes ?? step.duration_minutes) ? ` (${patch.durationMinutes ?? step.duration_minutes} min)` : ""
          }`
        : "";
      if (whenNote) {
        if (/\bWhen:\s*[^\n]+/i.test(notes)) notes = notes.replace(/\bWhen:\s*[^\n]+/i, whenNote);
      }
      const nextStep: InterviewStep = {
        ...step,
        scheduled_at: patch.scheduledAt !== undefined ? toIsoFromMaybe(patch.scheduledAt) : step.scheduled_at,
        duration_minutes: patch.durationMinutes !== undefined ? patch.durationMinutes : step.duration_minutes,
        short_name: patch.stepName || step.short_name,
        title: patch.stepName || step.title,
        meeting_url: patch.meetingUrl !== undefined ? patch.meetingUrl : step.meeting_url,
        notes,
      };
      const next = upsertStep(app, nextStep);
      await saveApplication(ctx.services.db, user.uid, next);
      const saved = next.interview_steps.find((s) => s.id === step.id) || nextStep;
      const prevWhen = step.scheduled_at || "";
      const nextWhen = saved.scheduled_at || "";
      const dateChanged = patch.scheduledAt !== undefined && prevWhen.slice(0, 10) !== nextWhen.slice(0, 10);
      const timeChanged = patch.scheduledAt !== undefined && prevWhen.slice(11, 16) !== nextWhen.slice(11, 16);
      const bits = [
        dateChanged && timeChanged
          ? `date/time → ${nextWhen.slice(0, 16).replace("T", " ")}`
          : dateChanged
            ? `date → ${nextWhen.slice(0, 10)}`
            : timeChanged
              ? `time → ${nextWhen.slice(11, 16)}`
              : patch.scheduledAt
                ? `date/time → ${nextWhen.slice(0, 16).replace("T", " ")}`
                : "",
        patch.durationMinutes != null ? `duration → ${patch.durationMinutes} min` : "",
        patch.stepName ? `stage → ${patch.stepName}` : "",
        patch.format ? `format → ${patch.format}` : "",
        patch.meetingUrl ? "meeting link updated" : "",
        patch.notesAppend ? "note added" : "",
      ].filter(Boolean);
      return {
        result: {
          ok: true,
          summary: `Updated ${saved.short_name || saved.title} on ${next.company_name}${bits.length ? ` (${bits.join("; ")})` : ""}.`,
          touchedApplicationId: next.id,
          reversible: true,
          data: { app: next, step: saved },
        },
        audit: {
          ...baseAudit,
          success: true,
          summary: "Interview step updated.",
          touchedApplicationId: next.id,
          previousApp: prev,
          nextApp: next,
        },
      };
    }

    if (action.type === "DELETE_INTERVIEW_STEP") {
      const app = applications.find((a) => a.id === action.applicationId);
      if (!app) throw new Error("I couldn’t find that application in your tracker anymore.");
      const step = app.interview_steps.find((s) => s.id === action.stepId);
      if (!step) throw new Error("I couldn’t find that interview step anymore.");
      const prev = { ...app, interview_steps: app.interview_steps.map((s) => ({ ...s })) };
      const next = deleteStep(app, action.stepId);
      await saveApplication(ctx.services.db, user.uid, next);
      return {
        result: {
          ok: true,
          summary: `Deleted “${step.short_name || step.title}” from ${next.company_name} — ${next.vacancy_title}.`,
          touchedApplicationId: next.id,
          reversible: true,
          data: { app: next, step: null },
        },
        audit: {
          ...baseAudit,
          success: true,
          summary: "Interview step deleted.",
          touchedApplicationId: next.id,
          previousApp: prev,
          nextApp: next,
        },
      };
    }

    throw new Error("Unsupported action.");
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return {
      result: { ok: false, summary: msg },
      audit: { ...baseAudit, success: false, summary: msg },
    };
  }
}

export async function undoAuditRecord(ctx: SoarliContext, record: ActionAuditRecord): Promise<string> {
  const user = ctx.user;
  if (!user) return "Sign in first.";
  if (record.createdAppId) {
    await deleteApplication(ctx.services.db, user.uid, record.createdAppId);
    return "Undid create application.";
  }
  if (record.previousApp) {
    await saveApplication(ctx.services.db, user.uid, record.previousApp);
    return "Undid last update.";
  }
  if (record.previousPrefs) {
    await ctx.updateProfile({ prefs: record.previousPrefs });
    return "Undid search filter update.";
  }
  return "This action cannot be undone.";
}
