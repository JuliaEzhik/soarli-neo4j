import {
  AGENT_META,
  asksIndustryFit,
  asksIndustryFocus,
  buildAnswerScope,
  buildClarification,
  buildIndustryBreakdown,
  bumpFocusTurn,
  explainLastAnswer,
  focusAfterClarifyAsk,
  focusAfterClarifyResolved,
  formatIndustryBreakdown,
  formatPositionsAnswer,
  INDUSTRY_BREAKDOWN_CHIPS,
  inferIndustry,
  isAnswerScopeFresh,
  isPositionsAsk,
  isSpecialist,
  matchesClarifyChip,
  maybeRejectionReview,
  meaningCandidates,
  parsePeriod,
  pickMeaning,
  planFollowUps,
  randomId,
  rejectionReport,
  resolveFollowUp,
  updateFocusFromTurn,
  type AgentId,
  type AgentResult,
  type AgentRun,
  type AgentRunDoc,
  type AnswerScope,
  type ConversationFocus,
  type ReviewPeriod,
  type RouteDecision,
  type SpecialistId,
  type TraceStep,
} from "@soarli/core";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AssistantChoiceOption, AssistantMessage } from "../assistant/types.ts";
import type { AgentContext, LegacyData } from "./context.ts";
import { AGENT_REGISTRY, type AgentRegistry } from "./registry.ts";
import { detectGraphRead, formatCompanyFromApplications, readGraphForChat } from "./graphReads.ts";
import { mirrorApplicationsToGraph } from "./graphMirror.ts";
import { companyHints, hasPendingTrackerFlow, resolveMeaningForTurn, routeRequest } from "./route.ts";
import { runLegacyEngine } from "./specialists/legacy.ts";
import type { JobScoutData } from "./specialists/jobScout.ts";
import { appendRun } from "./traceLog.ts";
import { analyzeReview, applicationAdvice, recommendSearchTargets } from "./reviewAnalysis.ts";

function stripDemoCompany(company: string): string {
  return company.replace(/\s*\(demo\)\s*$/i, "").trim();
}

/** Job Scout matches as focus list items (not reply chips). */
function jobScoutListItems(results: AgentResult[]): Array<{ label: string; ref: string; company: string }> {
  const data = results.find((r) => r.agent === "jobScout" && r.ok)?.data as JobScoutData | null | undefined;
  if (!data?.matches?.length) return [];
  return data.matches.map((m) => ({
    label: `${m.title} — ${stripDemoCompany(m.company)}`,
    ref: m.jobId,
    company: stripDemoCompany(m.company),
  }));
}

export interface ManagerRequest {
  text: string;
  /** Screens address a specialist directly; the Manager still runs, traces and stores it. */
  route?: { agent: SpecialistId; intent: string; args?: Record<string, unknown> };
}

export interface ManagerOutcome {
  reply: AssistantMessage;
  results: AgentResult[];
  run: AgentRun;
  runtime?: AssistantRuntimeState;
}

const MAX_CHAIN = 2;

const reviewPeriods = ["All history", "Last 30 days", "Last week"] as const;
const reviewPrompt = "Which applications should I compare? Choose a period by the date you applied.";

function reviewPeriod(text: string): ReviewPeriod | null {
  return parsePeriod(text);
}

/** Historical fit is stored with the tracker card, not the current CV or an aggregate graph insight. */
async function rejectionReview(req: ManagerRequest, ctx: AgentContext, follow?: RouteDecision | null): Promise<ManagerOutcome | null> {
  if (req.route || hasPendingTrackerFlow(ctx.legacy?.runtime)) return null;
  const focus = ctx.legacy?.runtime?.conversationFocus;
  if (follow?.args.graphKind === "whereToFocus") return null;
  const followGraph = follow?.args?.graphKind === "whatWentWrong" || follow?.args?.expandEvidence;
  const period =
    reviewPeriod(req.text) ||
    (typeof follow?.args?.period === "string" ? follow.args.period : null) ||
    (followGraph && focus?.lastPeriod ? focus.lastPeriod : null);
  const previous = ctx.legacy?.recentMessages.filter(m => m.role === "assistant" && m.status !== "pending").at(-1);
  // Only bare period chip answers (or short period phrases) — not "What should I learn next? (Last week)".
  const answeringPrompt = previous?.rich?.kind === "choices" &&
    previous.rich.choices.some(choice => choice.id === "review-period-0") &&
    Boolean(parsePeriod(req.text)) &&
    !/\blearn\b|\btips?\b|\bskills?\b|\blernen\b/i.test(req.text) &&
    req.text.trim().length <= 48;
  const companies = companyHints(ctx);
  if (!answeringPrompt && detectGraphRead(req.text, companies) !== "whatWentWrong" && !followGraph) return null;
  const started = performance.now();
  const runId = randomId("run");
  const industry = typeof follow?.args?.industry === "string" ? follow.args.industry : null;
  let apps = ctx.applications;
  if (industry) {
    apps = apps.filter((a) => inferIndustry(`${a.company_name} ${a.job_description} ${a.vacancy_title}`)?.name === industry);
  }
  let text: string;
  let rich: AssistantMessage["rich"];
  let answerScope: AnswerScope | null = null;
  const steps: TraceStep[] = [
    ...(follow?.source === "context"
      ? [{ agent: "manager" as const, action: "route", ok: true, ms: 0, engine: "rules" as const, where: "LOCAL" as const, note: follow.reason }]
      : []),
  ];
  if (!period && !followGraph) {
    text = reviewPrompt;
    rich = { kind: "choices", choices: reviewPeriods.map((label, i) => ({ id: `review-period-${i}`, label, value: label })) };
  } else if (industry && !apps.some((a) => a.status === "rejected")) {
    text = `No rejections matched **${industry}** in this review. Try another industry, or review everything.`;
    rich = { kind: "choices", choices: [{ id: "all-industries", label: "All industries", value: period || "All history" }] };
  } else if (follow?.args?.expandEvidence) {
    const rejected = apps.filter((a) => a.status === "rejected").slice(0, 8);
    text = rejected.length
      ? `Here are the applications behind that finding:\n\n${rejected.map((a) => `- **${a.vacancy_title}** at ${a.company_name}${a.applied_on ? ` · applied ${a.applied_on}` : ""}`).join("\n")}`
      : "I don’t have individual applications to list for that finding yet.";
  } else {
    const resolvedPeriod = (period as ReviewPeriod) || "all history";
    answerScope = buildAnswerScope({
      apps,
      period: resolvedPeriod,
      now: ctx.now.getTime(),
      industry,
      source: "review",
    });
    text = rejectionReport(apps, resolvedPeriod, ctx.now.getTime());
    if (industry) text = `Filtered to **${industry}**.\n\n${text}`;
    const periodChips: AssistantChoiceOption[] = reviewPeriods.map((label, i) => ({
      id: `review-period-${i}`,
      label,
      value: label,
    }));
    // Explicit period on the chip value so Learning Coach inherits scope even if focus is lost.
    const learnValue =
      resolvedPeriod === "all history"
        ? "What should I learn next?"
        : `What should I learn next? (${resolvedPeriod === "last week" ? "Last week" : "Last 30 days"})`;
    rich = {
      kind: "choices",
      choices: [
        ...periodChips,
        { id: "learn-next", label: "What should I learn next?", value: learnValue },
      ],
    };
  }
  const reply: AssistantMessage = {
    id: randomId("msg"), role: "assistant", at: Date.now(), status: "done", agents: ["manager"], runId, text, rich,
  };
  const ms = Math.round(performance.now() - started);
  const reviewSnapshot =
    answerScope && period
      ? {
          kind: "rejectionReview" as const,
          period: answerScope.period,
          rows: [],
          totals: {
            applications: answerScope.applicationIds.length,
            rejections: answerScope.rejectionIds.length,
            open: Math.max(0, answerScope.applicationIds.length - answerScope.rejectionIds.length),
            rate:
              answerScope.applicationIds.length > 0
                ? answerScope.rejectionIds.length / answerScope.applicationIds.length
                : 0,
          },
          applicationIds: answerScope.applicationIds,
          rejectionIds: answerScope.rejectionIds,
          at: Date.now(),
        }
      : null;
  const focusNext = updateFocusFromTurn({
    prev: focus,
    primary: { agent: "manager", intent: "general", args: { graphKind: "whatWentWrong", ...(period ? { period } : {}), ...(industry ? { industry } : {}) }, ok: true, handoffs: [], choices: [] },
    graphKind: "whatWentWrong",
    replyChoices: rich?.kind === "choices" ? rich.choices : undefined,
    period: period || answerScope?.period || focus?.lastPeriod,
    scope: answerScope,
    lastAnswer: reviewSnapshot,
    now: Date.now(),
  });
  steps.push({ agent: "manager", action: period || followGraph ? "compare saved applications" : "ask review period", engine: "rules", where: "LOCAL", ok: true, ms });
  const run: AgentRun = {
    id: runId, at: reply.at, request: requestSummary(req), agents: ["manager"], totalMs: ms, ok: true,
    route: {
      agent: "manager",
      intent: "general",
      args: { graphKind: "whatWentWrong" },
      confidence: 1,
      source: follow?.source === "context" ? "context" : "rules",
      reason: follow?.source === "context" ? follow.reason : "review application outcomes",
    },
    steps,
  };
  record(ctx, run);
  return { reply, results: [], run, runtime: withFocus(ctx.legacy?.runtime, focusNext) };
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "AbortError" || e.name === "TimeoutError");
}

const HELP_TEXT = [
  "I’m Soarli — I stay on your device for routing and private notes.",
  "",
  "- **Job Scout** — best matches and CV tips for a role",
  "- **Tracker** — applications, status, interviews, archive",
  "- **Follow-up** — who has gone quiet and when to nudge",
  "- **Interview Coach** — prep and learn from rejections",
  "- **Writer** — cover letters, replies, follow-up drafts (I only draft; nothing is sent)",
  "- **Learning Coach** — courses for skill gaps",
  "- **Optimizer** — rate or polish a draft",
  "",
  "Ask in your own words, or pick a chip when I offer one.",
].join("\n");

function managerDirectOutcome(
  req: ManagerRequest,
  ctx: AgentContext,
  opts: {
    text: string;
    intent: string;
    reason: string;
    rich?: AssistantMessage["rich"];
    focus: ConversationFocus;
    source?: RouteDecision["source"];
    args?: Record<string, unknown>;
  },
): ManagerOutcome {
  const runId = randomId("run");
  const reply: AssistantMessage = {
    id: randomId("msg"),
    role: "assistant",
    at: Date.now(),
    status: "done",
    agents: ["manager"],
    runId,
    text: opts.text,
    rich: opts.rich,
  };
  const primary: AgentResult = {
    agent: "manager",
    intent: opts.intent,
    ok: true,
    text: opts.text,
    data: null,
    engine: "rules",
    where: "LOCAL",
    stored: [],
    choices: opts.rich?.kind === "choices" ? opts.rich.choices.map((c) => ({ label: c.label, value: c.value })) : undefined,
  };
  const run: AgentRun = {
    id: runId,
    at: reply.at,
    request: requestSummary(req),
    agents: ["manager"],
    totalMs: 0,
    ok: true,
    route: {
      agent: "manager",
      intent: opts.intent,
      args: opts.args ?? {},
      confidence: 1,
      source: opts.source ?? "rules",
      reason: opts.reason,
    },
    steps: [{ agent: "manager", action: opts.intent, ok: true, ms: 0, engine: "rules", where: "LOCAL", note: opts.reason }],
  };
  record(ctx, run);
  return { reply, results: [primary], run, runtime: withFocus(ctx.legacy?.runtime, opts.focus) };
}

function dailyPlanText(ctx: AgentContext): string {
  const apps = ctx.applications.filter((a) => !a.archived);
  const due = planFollowUps(apps, ctx.now).filter((p) => p.action !== "wait").slice(0, 3);
  const today = ctx.now.toISOString().slice(0, 10);
  const interviews = apps
    .flatMap((a) =>
      (a.interview_steps ?? [])
        .filter((s) => s.scheduled_at && s.scheduled_at.slice(0, 10) >= today)
        .map((s) => ({ company: a.company_name, title: a.vacancy_title, when: s.scheduled_at!.slice(0, 10) })),
    )
    .sort((a, b) => a.when.localeCompare(b.when))
    .slice(0, 3);
  const matches = ctx.jobs.slice(0, 3);

  const lines = [
    "Here’s a short plan for today (I assumed you wanted priorities across your search — tell me if you meant something else):",
    "",
  ];
  if (due.length) {
    lines.push("**Chase**");
    for (const p of due) lines.push(`- ${p.company}: ${p.reason}`);
    lines.push("");
  } else {
    lines.push("**Chase** — nothing urgent looks due right now.", "");
  }
  if (interviews.length) {
    lines.push("**Interviews**");
    for (const i of interviews) lines.push(`- ${i.when}: ${i.title} at ${i.company}`);
    lines.push("");
  } else {
    lines.push("**Interviews** — none upcoming on the tracker.", "");
  }
  if (matches.length) {
    lines.push("**Worth a look**");
    for (const j of matches) lines.push(`- ${j.title} at ${j.company}`);
  } else {
    lines.push("**Worth a look** — open Job Scout when you want fresh matches.");
  }
  return lines.join("\n");
}

function legacyData(r: AgentResult): LegacyData | null {
  const d = r.data as Partial<LegacyData> | null;
  return d && d.reply && d.runtime ? (d as LegacyData) : null;
}

function routeNote(decision: RouteDecision, rules: RouteDecision): string {
  const pick = `${decision.agent}/${decision.intent}`;
  if (decision.source === "context") return decision.reason;
  if (decision.source === "llm") return `Gemini Nano → ${pick} (${Math.round(decision.confidence * 100)}%) · rules → ${rules.agent}/${rules.intent}`;
  return `${decision.source} → ${pick} · ${decision.reason}`;
}

function withFocus(runtime: AssistantRuntimeState | undefined, focus: ConversationFocus): AssistantRuntimeState {
  const base = runtime ?? {
    pendingConfirmation: null,
    actionAudit: [],
    pendingTemporaryClarification: null,
    pendingIncompleteCreate: null,
    pendingRejection: null,
    pendingApplyConfirm: null,
    pendingInterview: null,
    lastFocusedCompany: null,
    lastInterviewList: null,
    lastInterviewFocusIndex: null,
    activeInterview: null,
  };
  return {
    ...base,
    conversationFocus: focus,
    lastFocusedCompany: focus.lastCompany ?? base.lastFocusedCompany,
  };
}

async function runOne(
  agentId: AgentId,
  intent: string,
  args: Record<string, unknown>,
  text: string,
  ctx: AgentContext,
  registry: AgentRegistry,
  steps: TraceStep[],
  opts: { action?: string; rethrow?: boolean } = {},
): Promise<AgentResult> {
  const t0 = performance.now();
  const req = { requestId: randomId("req"), text, intent, args };
  const agent = isSpecialist(agentId) ? registry[agentId] : undefined;
  let result: AgentResult;
  try {
    if (agent && agent.meta.intents.includes(intent)) result = await agent.run(req, ctx);
    else result = await runLegacyEngine("manager", { ...req, intent: "general" }, ctx);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (isAbort(e) || opts.rethrow) {
      steps.push({ agent: agentId, action: opts.action ?? intent, ok: false, ms: Math.round(performance.now() - t0), engine: "none", note: msg.slice(0, 120) });
      throw e;
    }
    result = { agent: agentId, intent, ok: false, text: `${AGENT_META[agentId].label} couldn’t finish: ${msg}`, data: null, engine: "none", where: "LOCAL", stored: [], error: msg };
  }
  const missing = isSpecialist(agentId) && (!agent || !agent.meta.intents.includes(intent));
  steps.push({
    agent: missing ? "manager" : result.agent,
    action: opts.action ?? intent,
    ok: result.ok,
    ms: Math.round(performance.now() - t0),
    engine: result.engine,
    where: result.where,
    note: missing ? `${AGENT_META[agentId].label} can’t do “${intent}” yet; answered by the Manager` : result.stored.length ? `stored ${result.stored.length} doc(s)` : undefined,
  });
  return result;
}

/**
 * The Manager ("Soarli") is the only agent the user talks to. It routes to one specialist, runs only the
 * follow-ups it planned itself (specialists never call each other) and composes the final answer.
 */
export async function runManager(req: ManagerRequest, ctx: AgentContext, registry: AgentRegistry = AGENT_REGISTRY): Promise<ManagerOutcome> {
  // Bump focus age for this user turn (follow-ups only resolve while ≤ 3).
  if (ctx.legacy?.runtime) {
    ctx.legacy.runtime = {
      ...ctx.legacy.runtime,
      conversationFocus: bumpFocusTurn(ctx.legacy.runtime.conversationFocus),
    };
  }

  const companies = companyHints(ctx);
  let text = req.text;
  let assumptionPrefix = "";
  const focusIn = ctx.legacy?.runtime?.conversationFocus;

  // Phase 5: chip answer to a pending clarification → treat label as the user message.
  const chipHit = !req.route ? matchesClarifyChip(text, focusIn) : null;
  if (chipHit) {
    text = chipHit;
    if (ctx.legacy?.runtime) {
      ctx.legacy.runtime = {
        ...ctx.legacy.runtime,
        conversationFocus: focusAfterClarifyResolved(focusIn) ?? focusIn ?? null,
      };
    }
    // Phase 7: store correction/chip choice as a local Lesson (Relate only; wiped with the graph).
    if (ctx.graph && focusIn?.pendingClarification) {
      const { saveLesson } = await import("@soarli/core");
      void saveLesson(ctx.graph, {
        userId: ctx.uid,
        utterance: req.text,
        resolvedIntent: chipHit,
      }).catch(() => undefined);
    }
  }

  const earlyMeaning =
    !req.route && !hasPendingTrackerFlow(ctx.legacy?.runtime)
      ? await resolveMeaningForTurn(text, ctx)
      : null;
  const earlyFollow =
    !req.route && !hasPendingTrackerFlow(ctx.legacy?.runtime)
      ? resolveFollowUp(text, ctx.legacy?.runtime?.conversationFocus, {
          companies,
          meaning: earlyMeaning?.meaning ?? null,
        })
      : null;
  if (earlyFollow?.decision.intent === "list_positions" && focusIn) {
    const listed = formatPositionsAnswer(text, focusIn, ctx.applications, ctx.now.getTime());
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: listed.text,
      intent: "list_positions",
      reason: earlyFollow.note,
      source: "context",
      rich: listed.chips.length ? { kind: "choices", choices: listed.chips } : undefined,
      focus: updateFocusFromTurn({
        prev: focusIn,
        primary: { agent: "manager", intent: "list_positions", ok: true, args: {} },
        graphKind: focusIn.lastGraphKind,
        scope: focusIn.lastScope,
        lastAnswer: listed.snapshot,
        userText: text,
      }),
    });
  }
  // Fresh chat: meaning decides focus recommendation / apply / bare-positions clarify.
  if (!earlyFollow && !(focusIn?.lastAnswer || focusIn?.lastScope)) {
    const freshPick =
      earlyMeaning?.meaning ??
      pickMeaning(meaningCandidates(text, focusIn, { companies }), text, companies, focusIn)?.pick ??
      null;
    if (
      freshPick?.id === "search_focus" ||
      freshPick?.id === "industry_focus" ||
      freshPick?.id === "industry_advice" ||
      freshPick?.id === "position_advice"
    ) {
      const period = parsePeriod(text) ?? "all history";
      const scope = buildAnswerScope({
        apps: ctx.applications,
        period,
        now: ctx.now.getTime(),
        source: "review",
      });
      const industryOnly =
        freshPick.id === "industry_focus" ||
        freshPick.id === "industry_advice" ||
        Boolean(freshPick.args.industryOnly) ||
        asksIndustryFocus(text) ||
        asksIndustryFit(text);
      const positionAdvice =
        freshPick.id === "position_advice" || Boolean(freshPick.args.positionAdvice);
      const advice = await recommendSearchTargets(ctx, scope, { industryOnly, positionAdvice });
      return managerDirectOutcome({ ...req, text }, ctx, {
        text: advice.text,
        intent: "general",
        reason: "resolved from meaning: recommend search targets (fresh)",
        source: "context",
        args: { graphKind: "whereToFocus", industryOnly, positionAdvice },
        rich: advice.chips?.length ? { kind: "choices", choices: advice.chips } : undefined,
        focus: updateFocusFromTurn({
          prev: focusIn,
          primary: {
            agent: "manager",
            intent: "general",
            ok: true,
            args: { graphKind: "whereToFocus", industryOnly, positionAdvice },
          },
          graphKind: "whereToFocus",
          scope,
          lastAnswer: advice.snapshot,
          userText: text,
        }),
      });
    }
    if (freshPick?.id === "where_to_apply" || freshPick?.kind === "own") {
      // Fall through to normal routing (Job Scout / specialist / learning).
    } else if (isPositionsAsk(text)) {
      return managerDirectOutcome({ ...req, text }, ctx, {
        text: "Positions in which industry or period? I can list all your applications.",
        intent: "clarify",
        reason: "positions ask without focus",
        source: "rules",
        rich: {
          kind: "choices",
          choices: [
            { id: "all-apps", label: "All applications", value: "Show all my applications" },
            { id: "open-apps", label: "Open applications", value: "Show my open applications" },
          ],
        },
        focus: updateFocusFromTurn({
          prev: focusIn,
          primary: { agent: "manager", intent: "clarify", ok: true, args: {} },
          userText: text,
        }),
      });
    }
  }
  if (earlyFollow?.decision.intent === "ask_position_target") {
    const question = typeof earlyFollow.decision.args.question === "string"
      ? earlyFollow.decision.args.question
      : "Which position should I plan for?";
    const chips = Array.isArray(earlyFollow.decision.args.chips)
      ? (earlyFollow.decision.args.chips as Array<{ id: string; label: string; value: string }>)
      : [];
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: question,
      intent: "ask_position_target",
      reason: earlyFollow.note,
      source: "context",
      rich: chips.length ? { kind: "choices", choices: chips } : undefined,
      focus: updateFocusFromTurn({
        prev: focusIn,
        primary: { agent: "manager", intent: "ask_position_target", ok: true, args: earlyFollow.decision.args },
        graphKind: focusIn?.lastGraphKind ?? null,
        scope: focusIn?.lastScope ?? null,
        lastAnswer: focusIn?.lastAnswer ?? null,
      }),
    });
  }
  if ((earlyFollow?.decision.intent === "analyze_review" || earlyFollow?.decision.intent === "improve_applications") && focusIn?.lastScope) {
    const { intent, args, reason } = earlyFollow.decision;
    const analysis = intent === "improve_applications" ? await applicationAdvice(ctx, focusIn.lastScope)
      : await analyzeReview(ctx, focusIn.lastScope, args);
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: analysis.text, intent, args, reason, source: "context",
      focus: updateFocusFromTurn({
        prev: focusIn, primary: { agent: "manager", intent, ok: true, args },
        graphKind: focusIn.lastGraphKind, scope: focusIn.lastScope, lastAnswer: analysis.snapshot,
      }),
    });
  }
  // Search-target follow-ups must not fall through to explain_last / rejection replay.
  if (earlyFollow?.decision.args?.graphKind === "whereToFocus" && focusIn) {
    const inherited = isAnswerScopeFresh(focusIn.turnsSinceFocus) ? focusIn.lastScope : null;
    const period =
      parsePeriod(text) ??
      (earlyMeaning?.nanoPeriod ? parsePeriod(earlyMeaning.nanoPeriod) : null) ??
      inherited?.period ??
      "all history";
    const scope = inherited?.period === period ? inherited : buildAnswerScope({
      apps: ctx.applications, period, now: ctx.now.getTime(), source: "review",
      industry: inherited?.industry, company: inherited?.company,
    });
    const industryOnly = Boolean(earlyFollow.decision.args.industryOnly) || asksIndustryFocus(text) || asksIndustryFit(text);
    const positionAdvice = Boolean(earlyFollow.decision.args.positionAdvice);
    const advice = await recommendSearchTargets(ctx, scope, { industryOnly, positionAdvice });
    const richChoices = advice.chips?.length
      ? advice.chips
      : scope.period !== "all history"
        ? [{
            id: "target-all-history",
            label: "Compare all history",
            value: industryOnly
              ? "Which industry should I focus on across all history?"
              : "Which industries and roles should I target across all history?",
          }]
        : undefined;
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: advice.text,
      intent: "general",
      reason: earlyFollow.note,
      source: "context",
      args: { graphKind: "whereToFocus", industryOnly, positionAdvice },
      rich: richChoices?.length ? { kind: "choices", choices: richChoices } : undefined,
      focus: updateFocusFromTurn({
        prev: focusIn,
        primary: {
          agent: "manager",
          intent: "general",
          ok: true,
          args: { graphKind: "whereToFocus", industryOnly, positionAdvice },
        },
        graphKind: "whereToFocus",
        scope,
        lastAnswer: advice.snapshot,
        userText: text,
      }),
    });
  }
  const review = await rejectionReview({ ...req, text }, ctx, earlyFollow?.decision ?? null);
  if (review) return review;

  const started = performance.now();
  const steps: TraceStep[] = [];

  const tRoute = performance.now();
  let decision: RouteDecision;
  let rules: RouteDecision | undefined;
  if (req.route) {
    decision = { agent: req.route.agent, intent: req.route.intent, args: req.route.args ?? {}, confidence: 1, source: "ui", reason: "opened from a screen" };
  } else {
    const routed = await routeRequest(
      text,
      ctx,
      // Reuse the turn's Nano/meaning result — do not call resolveMeaningForTurn twice.
      earlyMeaning ? { meaning: earlyMeaning } : {},
    );
    decision = routed.decision;
    rules = routed.rules;
  }

  // Phase 5: clarify or assume when the route is still fuzzy.
  if (!req.route && !earlyFollow && decision.source !== "sticky" && decision.source !== "context") {
    const topJob = ctx.jobs[0] ? { company: ctx.jobs[0].company, title: ctx.jobs[0].title } : null;
    const rejectedCount = ctx.applications.filter((a) => !a.archived && a.status === "rejected").length;
    const clar = buildClarification(
      text,
      ctx.legacy?.runtime?.conversationFocus,
      {
        companies,
        applications: ctx.applications.filter((a) => !a.archived).map((a) => ({
          company_name: a.company_name,
          vacancy_title: a.vacancy_title,
          status: a.status,
        })),
        topJob,
        hasDraft: true,
        rejectedCount,
        maybeRejection: maybeRejectionReview(text, { companies }),
      },
      decision,
    );
    if (clar?.kind === "ask") {
      const focus = focusAfterClarifyAsk(ctx.legacy?.runtime?.conversationFocus, clar);
      return managerDirectOutcome(
        { ...req, text },
        ctx,
        {
          text: clar.question,
          intent: "clarify",
          reason: "clarifying question · 2–3 chips from real data",
          rich: {
            kind: "choices",
            choices: clar.chips.map((c) => ({ id: c.id, label: c.label, value: c.value })),
          },
          focus,
          source: "rules",
        },
      );
    }
    if (clar?.kind === "assume") {
      assumptionPrefix = clar.assumption;
      text = clar.viaText;
      if (ctx.legacy?.runtime) {
        ctx.legacy.runtime = {
          ...ctx.legacy.runtime,
          conversationFocus: focusAfterClarifyResolved(ctx.legacy.runtime.conversationFocus) ?? null,
        };
      }
      const reviewAfter = await rejectionReview({ ...req, text }, ctx, null);
      if (reviewAfter) {
        if (assumptionPrefix) {
          reviewAfter.reply = { ...reviewAfter.reply, text: `${assumptionPrefix}\n\n${reviewAfter.reply.text}` };
        }
        return reviewAfter;
      }
      const rerouted = await routeRequest(text, ctx);
      decision = rerouted.decision;
      rules = rerouted.rules;
      steps.push({
        agent: "manager",
        action: "assume",
        ok: true,
        ms: 0,
        engine: "rules",
        where: "LOCAL",
        note: clar.assumption,
      });
    }
  }

  // Local answers about the last analytic reply (never cloud / create / legacy).
  if (!req.route && decision.agent === "manager" && decision.intent === "explain_last") {
    const focusPrev = ctx.legacy?.runtime?.conversationFocus;
    const snapshot = focusPrev?.lastAnswer;
    if (snapshot?.kind === "rejectionsByIndustry" || snapshot?.rows?.length) {
      const explained = explainLastAnswer(text, snapshot, {
        kind: typeof decision.args.kind === "string" ? decision.args.kind : snapshot.kind,
        key: typeof decision.args.key === "string" ? decision.args.key : null,
        compare: Boolean(decision.args.compare),
      });
      const period = parsePeriod(snapshot.period ?? "") ?? "all history";
      const row = snapshot.rows.find(r => r.key === explained.selectedIndustry);
      const base = buildAnswerScope({ apps: ctx.applications, period, now: snapshot.at, source: "review" });
      // Use the displayed row, not the overall breakdown or a new calendar window.
      const selection = row && !row.applicationIds
        ? buildIndustryBreakdown(ctx.applications, { period, now: snapshot.at }).rows.find(r => r.key === row.key)
        : row;
      const scope = { ...base, industry: row?.key,
        applicationIds: row ? selection?.applicationIds ?? [] : snapshot.applicationIds ?? base.applicationIds,
        rejectionIds: row ? selection?.rejectionIds ?? [] : snapshot.rejectionIds ?? base.rejectionIds,
      };
      const focus = updateFocusFromTurn({
        prev: focusPrev,
        primary: { agent: "manager", intent: "explain_last", ok: true, args: decision.args, handoffs: [], choices: [] },
        graphKind: focusPrev?.lastGraphKind ?? "rejectionsByIndustry",
        lastAnswer: snapshot,
        period: snapshot.period ?? focusPrev?.lastPeriod,
        scope,
        now: Date.now(),
      });
      return managerDirectOutcome({ ...req, text }, ctx, {
        text: explained.text,
        intent: "explain_last",
        reason: decision.reason || "explain last answer",
        rich: explained.choices?.length
          ? { kind: "choices", choices: explained.choices.map((c, i) => ({ id: `explain-${i}`, label: c.label, value: c.value })) }
          : undefined,
        focus,
        source: decision.source,
        args: decision.args,
      });
    }
    // Never re-print a rejection review for explain_last — ask with chips instead.
    if (focusPrev?.lastScope && (focusPrev.lastGraphKind === "whatWentWrong" || decision.args.kind === "rejectionReview")) {
      const period = (focusPrev.lastScope.period as ReviewPeriod) || "all history";
      const periodLabel = period === "last week" ? "Last week" : period === "last 30 days" ? "Last 30 days" : "All history";
      const focus = updateFocusFromTurn({
        prev: focusPrev,
        primary: { agent: "manager", intent: "clarify", ok: true, args: decision.args, handoffs: [], choices: [] },
        graphKind: "whatWentWrong",
        period,
        scope: focusPrev.lastScope,
        lastAnswer: focusPrev.lastAnswer,
        now: Date.now(),
      });
      return managerDirectOutcome({ ...req, text }, ctx, {
        text: "What should we look at next for this review?",
        intent: "clarify",
        reason: "explain_last without a snapshot answer — chips instead of replaying the review",
        rich: {
          kind: "choices",
          choices: [
            { id: "improve", label: "What should I improve?", value: "What should I improve based on my rejections?" },
            { id: "learn", label: "What should I learn next?", value: "What should I learn next?" },
            { id: "rereview", label: `Review again (${periodLabel})`, value: `Review my rejections for ${periodLabel}` },
          ],
        },
        focus,
        source: decision.source,
        args: decision.args,
      });
    }
    // Context said explain_last but snapshot is gone — clarify, never legacy create.
    const focus = updateFocusFromTurn({
      prev: focusPrev,
      primary: { agent: "manager", intent: "clarify", ok: true, args: {}, handoffs: [], choices: [] },
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: "Do you mean the breakdown above, or do you want to add a new application?",
      intent: "clarify",
      reason: "explain_last without snapshot",
      rich: {
        kind: "choices",
        choices: [
          { id: "explain-breakdown", label: "Explain the breakdown", value: "Explain the breakdown" },
          { id: "add-application", label: "Add an application", value: "Add an application" },
        ],
      },
      focus,
      source: "rules",
    });
  }

  // Capability overview when she asks for help.
  if (!req.route && decision.agent === "manager" && decision.reason === "help") {
    const focus = updateFocusFromTurn({
      prev: ctx.legacy?.runtime?.conversationFocus,
      primary: { agent: "manager", intent: "general", ok: true, args: {}, handoffs: [], choices: [] },
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: HELP_TEXT,
      intent: "general",
      reason: "help",
      focus,
    });
  }

  // Daily plan: read-only compose from tracker + feed (Phase 5).
  if (!req.route && decision.agent === "manager" && decision.intent === "daily_plan") {
    const plan = dailyPlanText(ctx);
    const focus = updateFocusFromTurn({
      prev: ctx.legacy?.runtime?.conversationFocus,
      primary: { agent: "manager", intent: "daily_plan", ok: true, args: {}, handoffs: [], choices: [] },
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: assumptionPrefix ? `${assumptionPrefix}\n\n${plan}` : plan,
      intent: "daily_plan",
      reason: decision.reason || "daily plan",
      focus,
      source: decision.source,
    });
  }
  steps.push({
    agent: "manager",
    action: "route",
    ok: true,
    ms: Math.round(performance.now() - tRoute),
    engine: decision.source === "llm" ? "nano" : decision.source === "context" ? "rules" : "rules",
    where: "LOCAL",
    note: rules ? routeNote(decision, rules) : `${decision.source} → ${decision.agent}/${decision.intent}`,
  });

  // Part E/F: evidence-grounded answers (honor decision.args.graphKind when text detect is null).
  let graphText: string | null = null;
  let industrySnapshot: ReturnType<typeof buildIndustryBreakdown> | null = null;
  const argsGraph =
    typeof decision.args.graphKind === "string" ? (decision.args.graphKind as ReturnType<typeof detectGraphRead>) : null;
  const graphKind =
    detectGraphRead(text, companies) ||
    (argsGraph === "whatWentWrong" ||
    argsGraph === "whereToFocus" ||
    argsGraph === "whatToLearnNext" ||
    argsGraph === "everythingForCompany" ||
    argsGraph === "alreadyApplied" ||
    argsGraph === "rejectionsByIndustry"
      ? argsGraph
      : null);

  let targetScope: AnswerScope | undefined;
  let searchAnswer: Awaited<ReturnType<typeof recommendSearchTargets>> | null = null;
  if (graphKind === "whereToFocus") {
    const inherited = isAnswerScopeFresh(focusIn?.turnsSinceFocus) ? focusIn?.lastScope : null;
    const period = parsePeriod(text) ?? inherited?.period ?? "all history";
    targetScope = inherited?.period === period ? inherited : buildAnswerScope({
      apps: ctx.applications, period, now: ctx.now.getTime(), source: "review",
      industry: inherited?.industry, company: inherited?.company,
    });
    const industryOnly =
      Boolean(decision.args.industryOnly) || asksIndustryFocus(text) || asksIndustryFit(text);
    const positionAdvice = Boolean(decision.args.positionAdvice);
    searchAnswer = await recommendSearchTargets(ctx, targetScope, { industryOnly, positionAdvice });
    graphText = searchAnswer.text;
  }

  // Industry breakdown: always from tracker applications (apps + rejections + rates).
  if (graphKind === "rejectionsByIndustry") {
    const tGraph = performance.now();
    const period =
      (typeof decision.args.period === "string" ? (decision.args.period as ReviewPeriod) : null) ||
      parsePeriod(text) ||
      "all history";
    industrySnapshot = buildIndustryBreakdown(ctx.applications, { period, now: ctx.now.getTime() });
    graphText = formatIndustryBreakdown(industrySnapshot);
    steps.push({
      agent: "manager",
      action: "industry breakdown from tracker",
      ok: true,
      ms: Math.round(performance.now() - tGraph),
      engine: "rules",
      where: "LOCAL",
      note: `query.rejectionsByIndustry · ${industrySnapshot.rows.length} industries`,
    });
  }

  // whatToLearnNext: Learning Coach builds one plan (weaknesses + optional graph enrichment).
  // Never prepend the empty-state graph string or join with "---".
  if (graphKind === "everythingForCompany") {
    const tGraph = performance.now();
    try {
      if (ctx.graph) {
        const read = await readGraphForChat(ctx, text, graphKind);
        if (read) {
          graphText = read.text;
          steps.push({
            agent: "manager",
            action: "read from graph",
            ok: true,
            ms: Math.round(performance.now() - tGraph),
            engine: "rules",
            where: "LOCAL",
            note: read.queryName,
          });
        }
      } else if (graphKind === "everythingForCompany") {
        const m = text.match(/(?:connected to|everything (?:about|for|on)|history with)\s+(.+?)(?:\?|$)/i);
        const name = m?.[1]?.trim().replace(/[.?]$/, "") || (typeof decision.args.company === "string" ? decision.args.company : "");
        if (name) {
          graphText = formatCompanyFromApplications(ctx.applications, name);
          steps.push({
            agent: "manager",
            action: "company summary from tracker",
            ok: true,
            ms: Math.round(performance.now() - tGraph),
            engine: "rules",
            where: "LOCAL",
            note: name.slice(0, 40),
          });
        }
      }
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      steps.push({
        agent: "manager",
        action: "read from graph",
        ok: false,
        ms: Math.round(performance.now() - tGraph),
        engine: "none",
        note: msg.slice(0, 120),
      });
    }
  }

  // Local company / theme graph answers must never fall through to cloud/legacy.
  if (
    graphText &&
    (graphKind === "everythingForCompany" ||
      graphKind === "whereToFocus" ||
      graphKind === "rejectionsByIndustry")
  ) {
    const scope = industrySnapshot
      ? buildAnswerScope({
          apps: ctx.applications,
          period: (industrySnapshot.period as ReviewPeriod) || "all history",
          now: ctx.now.getTime(),
          source: "review",
        })
      : targetScope;
    const focus = updateFocusFromTurn({
      prev: ctx.legacy?.runtime?.conversationFocus,
      primary: {
        agent: "manager",
        intent: "general",
        ok: true,
        args: { graphKind },
        handoffs: [],
        choices: [],
      },
      graphKind,
      lastAnswer: searchAnswer?.snapshot ?? industrySnapshot,
      scope: scope ?? null,
      period: industrySnapshot?.period ?? scope?.period ?? null,
      replyChoices:
        graphKind === "rejectionsByIndustry"
          ? INDUSTRY_BREAKDOWN_CHIPS.map((c) => ({ id: c.id, label: c.label, value: c.value }))
          : searchAnswer?.chips,
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: graphText,
      intent: "general",
      reason: decision.reason || `local ${graphKind}`,
      rich:
        graphKind === "rejectionsByIndustry"
          ? { kind: "choices", choices: INDUSTRY_BREAKDOWN_CHIPS.map((c) => ({ id: c.id, label: c.label, value: c.value })) }
          : searchAnswer?.chips?.length
            ? { kind: "choices", choices: searchAnswer.chips }
            : undefined,
      focus,
      source: decision.source,
      args: { graphKind, ...decision.args },
    });
  }

  // Context-resolved manager/general with a graphKind must not fall through to legacy/create.
  if (
    decision.source === "context" &&
    decision.agent === "manager" &&
    typeof decision.args.graphKind === "string" &&
    !graphText
  ) {
    const focus = updateFocusFromTurn({
      prev: ctx.legacy?.runtime?.conversationFocus,
      primary: { agent: "manager", intent: "clarify", ok: true, args: decision.args, handoffs: [], choices: [] },
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: "Do you mean the industry breakdown above, or do you want to add a new application?",
      intent: "clarify",
      reason: "context graphKind without local answer",
      rich: {
        kind: "choices",
        choices: [
          { id: "explain-breakdown", label: "Explain the breakdown", value: "Explain the breakdown" },
          { id: "add-application", label: "Add an application", value: "Add an application" },
        ],
      },
      focus,
      source: "context",
      args: decision.args,
    });
  }

  // Inherit review/learning AnswerScope for Learning Coach (chips + typed follow-ups).
  if (decision.agent === "learningCoach" && decision.intent === "recommend") {
    const focusScope = ctx.legacy?.runtime?.conversationFocus;
    const fromChip = /\(\s*last week\s*\)/i.test(text)
      ? "last week"
      : /\(\s*last 30 days\s*\)/i.test(text)
        ? "last 30 days"
        : /\buse all history\b/i.test(text)
          ? "all history"
          : null;
    const periodArg =
      (typeof decision.args.period === "string" && decision.args.period) ||
      fromChip ||
      parsePeriod(text) ||
      (isAnswerScopeFresh(focusScope?.turnsSinceFocus) ? focusScope?.lastScope?.period ?? focusScope?.lastPeriod : null);
    if (periodArg) {
      // Rebuild scope in Learning Coach from period — do not reuse a prior thin lastScope when period changed.
      const samePeriod =
        focusScope?.lastScope?.period === periodArg && isAnswerScopeFresh(focusScope?.turnsSinceFocus);
      decision = {
        ...decision,
        args: {
          ...decision.args,
          period: periodArg,
          ...(samePeriod && focusScope?.lastScope ? { scope: focusScope.lastScope } : {}),
        },
      };
    }
  }

  // Context-resolved manager intents must stay local — never fall through to the legacy cloud planner.
  if (
    decision.source === "context" &&
    decision.agent === "manager" &&
    !isSpecialist(decision.agent) &&
    decision.intent !== "explain_last" &&
    decision.intent !== "daily_plan" &&
    decision.intent !== "clarify" &&
    decision.intent !== "ask_position_target" &&
    decision.intent !== "list_positions" &&
    decision.intent !== "analyze_review" &&
    decision.intent !== "improve_applications" &&
    typeof decision.args.graphKind !== "string"
  ) {
    const focus = updateFocusFromTurn({
      prev: ctx.legacy?.runtime?.conversationFocus,
      primary: { agent: "manager", intent: "clarify", ok: true, args: decision.args, handoffs: [], choices: [] },
      now: Date.now(),
    });
    return managerDirectOutcome({ ...req, text }, ctx, {
      text: "Do you mean the ranking or review above? I can list the positions, compare another period, or show what to learn.",
      intent: "clarify",
      reason: "context manager without local handler",
      rich: {
        kind: "choices",
        choices: [
          { id: "list-pos", label: "Show all positions", value: "Show all positions" },
          { id: "learn", label: "What should I learn next?", value: "What should I learn next?" },
          { id: "all-history", label: "Compare all history", value: "Which industry should I focus on across all history?" },
        ],
      },
      focus,
      source: "context",
      args: decision.args,
    });
  }

  const results: AgentResult[] = [];
  let primary: AgentResult;
  try {
    primary = await runOne(decision.agent, decision.intent, decision.args, text, ctx, registry, steps, { rethrow: true });
  } catch (e) {
    record(ctx, {
      id: randomId("run"),
      at: Date.now(),
      request: requestSummary({ ...req, text }),
      route: decision,
      steps,
      agents: ["manager", decision.agent].filter((a, i, all) => all.indexOf(a) === i) as AgentId[],
      ok: false,
      totalMs: Math.round(performance.now() - started),
    });
    throw e;
  }
  results.push(primary);

  // Manager-planned chain: router follow-ups + auto handoffs the specialist suggested.
  const queued = [
    ...(decision.followUps ?? []),
    ...(primary.handoffs ?? []).filter((h) => h.auto).map((h) => ({ to: h.to, intent: h.intent, args: h.args })),
  ];
  const seen = new Set<string>([`${decision.agent}:${decision.intent}`]);
  for (const next of queued) {
    if (results.length > MAX_CHAIN) break;
    const key = `${next.to}:${next.intent}`;
    if (seen.has(key) || !primary.ok) continue;
    seen.add(key);
    const args = { ...decision.args, ...next.args, ...((primary.data as { handoffArgs?: Record<string, unknown> } | null)?.handoffArgs ?? {}) };
    results.push(await runOne(next.to, next.intent, args, text, ctx, registry, steps, { action: `handoff → ${next.intent}` }));
  }

  const offered: AssistantChoiceOption[] = (primary.handoffs ?? [])
    .filter((h) => !h.auto && h.label && !results.some((r) => r.agent === h.to && r.intent === h.intent))
    .map((h, i) => ({ id: `h${i}`, label: h.label!, value: h.label! }));
  const resultChoices: AssistantChoiceOption[] = results.flatMap((r) => (r.choices ?? []).map((c, i) => ({ id: `${r.agent}-${i}`, label: c.label, value: c.value })));
  const uniqueChoices = (list: AssistantChoiceOption[]): AssistantChoiceOption[] => {
    const seen = new Set<string>();
    const meaningKey = (label: string, value: string) => {
      const norm = `${label}\0${value}`
        .toLowerCase()
        .replace(/\bmy\b/g, " ")
        .replace(/\s+/g, " ")
        .trim();
      // "Show top matches" ≈ "Show my top matches"
      if (/show\s+top\s+matches/.test(norm)) return "show top matches";
      return norm;
    };
    return list.filter((c) => {
      const key = meaningKey(c.label, c.value);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  };

  const tCompose = performance.now();
  const legacy = legacyData(primary);
  const agents: AgentId[] = ["manager", ...results.map((r) => r.agent).filter((a) => a !== "manager")];
  const runId = randomId("run");
  let reply: AssistantMessage;
  if (
    graphText &&
    (graphKind === "whereToFocus" ||
      graphKind === "everythingForCompany" ||
      graphKind === "rejectionsByIndustry")
  ) {
    reply = {
      id: Math.random().toString(36).slice(2, 10),
      role: "assistant",
      text: graphText,
      at: Date.now(),
      status: "done",
      rich: resultChoices.length || offered.length ? { kind: "choices", choices: uniqueChoices([...resultChoices, ...offered]) } : undefined,
      agents,
      runId,
    };
  } else if (
    graphKind === "whatToLearnNext" ||
    results.some((r) => r.agent === "learningCoach" && (r.intent === "recommend" || r.intent === "feedback"))
  ) {
    // Single learning-plan / feedback message from Learning Coach (no graph empty-state, no ---).
    const lc = results.find((r) => r.agent === "learningCoach");
    const others = results.filter((r) => r.agent !== "learningCoach");
    const parts = [
      lc?.text?.trim() || "",
      ...others.map((r) => `**${AGENT_META[r.agent].label}**\n\n${r.text}`),
    ].filter((t) => t.trim());
    // Prefer Learning Coach chips (feedback first); still merge unique handoff offers.
    const lcChoices = (lc?.choices ?? []).map((c, i) => ({ id: `learningCoach-${i}`, label: c.label, value: c.value }));
    const learnChoices = uniqueChoices([...lcChoices, ...resultChoices, ...offered]);
    reply = {
      id: Math.random().toString(36).slice(2, 10),
      role: "assistant",
      text: parts.join("\n\n"),
      at: Date.now(),
      status: "done",
      rich: learnChoices.length ? { kind: "choices", choices: learnChoices } : undefined,
      agents,
      runId,
    };
  } else if (legacy && results.length === 1) {
    reply = { ...legacy.reply, agents, runId };
  } else {
    const parts = results.map((r, i) => (i === 0 ? r.text : `**${AGENT_META[r.agent].label}**\n\n${r.text}`)).filter((t) => t.trim());
    const legacyChoices = legacy?.reply.rich?.kind === "choices" ? legacy.reply.rich.choices : [];
    const allChoices = uniqueChoices([...legacyChoices, ...resultChoices, ...offered]);
    reply = {
      id: Math.random().toString(36).slice(2, 10),
      role: "assistant",
      text: parts.join("\n\n---\n\n"),
      at: Date.now(),
      status: "done",
      rich: allChoices.length ? { kind: "choices", choices: allChoices } : legacy?.reply.rich,
      agents,
      runId,
    };
  }
  if (legacy && results.length === 1 && (resultChoices.length || offered.length) && reply.rich?.kind !== "fitCompare") {
    const prev = reply.rich?.kind === "choices" ? reply.rich.choices : [];
    reply = { ...reply, rich: { kind: "choices", choices: uniqueChoices([...prev, ...resultChoices, ...offered]) } };
  }
  if (assumptionPrefix) {
    reply = { ...reply, text: `${assumptionPrefix}\n\n${reply.text}` };
  }
  steps.push({ agent: "manager", action: "compose", ok: true, ms: Math.round(performance.now() - tCompose), engine: "none", note: results.length > 1 ? `combined ${results.length} specialists` : undefined });

  // Idempotent Relate mirror (Part D). No-op until ctx.graph is opened (WASM OPFS / Node).
  const touchedGraph =
    ctx.graph &&
    results.some((r) => r.ok && (r.agent === "tracker" || r.agent === "interviewCoach" || r.agent === "jobScout" || r.agent === "optimizer"));
  if (touchedGraph) {
    const tGraph = performance.now();
    try {
      const mirror = await mirrorApplicationsToGraph(ctx);
      steps.push({
        agent: "manager",
        action: "wrote to graph",
        ok: true,
        ms: Math.round(performance.now() - tGraph),
        engine: "rules",
        where: "LOCAL",
        note: mirror
          ? `${mirror.applications} apps → Relate · ${mirror.insights.length} insight(s) · ${mirror.wrote.slice(0, 6).join(", ")}`
          : undefined,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      steps.push({
        agent: "manager",
        action: "wrote to graph",
        ok: false,
        ms: Math.round(performance.now() - tGraph),
        engine: "none",
        note: msg.slice(0, 120),
      });
    }
  }

  const run: AgentRun = {
    id: runId,
    at: Date.now(),
    request: requestSummary({ ...req, text }),
    route: decision,
    rulesRoute: rules && decision.source === "llm" ? { agent: rules.agent, intent: rules.intent, confidence: rules.confidence } : undefined,
    steps,
    agents,
    ok: results.every((r) => r.ok),
    totalMs: Math.round(performance.now() - started),
  };
  record(ctx, run);

  const legacyRuntime = results.map(legacyData).find(Boolean)?.runtime;
  const graphKindArg =
    (typeof decision.args.graphKind === "string" ? decision.args.graphKind : null) ||
    detectGraphRead(text, companies);
  const lcPayload = results.find((r) => r.agent === "learningCoach")?.data as
    | {
        scope?: AnswerScope | null;
        feedback?: {
          planId: string;
          resourceIds: string[];
          formats: string[];
          gapIds: string[];
          gapLabels: string[];
          pending: ConversationFocus["pendingLearningFeedback"];
          ratedPlanId?: string;
        };
      }
    | undefined;
  const scoutItems = jobScoutListItems(results);
  let focus = updateFocusFromTurn({
    prev: focusAfterClarifyResolved(ctx.legacy?.runtime?.conversationFocus) ?? ctx.legacy?.runtime?.conversationFocus,
    primary,
    graphKind: graphKindArg === "whatWentWrong" || graphKindArg === "whereToFocus" || graphKindArg === "whatToLearnNext" || graphKindArg === "everythingForCompany" || graphKindArg === "alreadyApplied" || graphKindArg === "rejectionsByIndustry" ? graphKindArg : null,
    replyChoices: reply.rich?.kind === "choices" ? reply.rich.choices : undefined,
    ...(scoutItems.length ? { listItems: scoutItems } : {}),
    period:
      (typeof decision.args.period === "string" ? decision.args.period : null) ||
      lcPayload?.scope?.period ||
      reviewPeriod(text),
    scope: lcPayload?.scope ?? (typeof decision.args.scope === "object" ? (decision.args.scope as AnswerScope) : undefined),
    userText: text,
    now: Date.now(),
  });
  if (lcPayload?.feedback) {
    const fb = lcPayload.feedback;
    const rated = fb.ratedPlanId
      ? [...new Set([...(focus.ratedLearningPlanIds ?? []), fb.ratedPlanId])]
      : focus.ratedLearningPlanIds ?? [];
    focus = {
      ...focus,
      lastLearningPlanId: fb.planId || focus.lastLearningPlanId,
      lastLearningResourceIds: fb.resourceIds?.length ? fb.resourceIds : focus.lastLearningResourceIds,
      lastLearningFormats: fb.formats?.length ? fb.formats : focus.lastLearningFormats,
      lastLearningGapIds: fb.gapIds?.length ? fb.gapIds : focus.lastLearningGapIds,
      lastLearningGapLabels: fb.gapLabels?.length ? fb.gapLabels : focus.lastLearningGapLabels,
      pendingLearningFeedback: fb.pending,
      ratedLearningPlanIds: rated,
    };
  }
  const runtime = withFocus(legacyRuntime ?? ctx.legacy?.runtime, focus);
  return { reply, results, run, runtime };
}

function requestSummary(req: ManagerRequest): string {
  const text = req.text.replace(/\s+/g, " ").trim();
  return (req.route ? `[${AGENT_META[req.route.agent].label}] ${text}`.trim() : text).slice(0, 80);
}

/** Trace in memory + users/{uid}/agentRuns. Route args are dropped (they can hold pasted text). */
function record(ctx: AgentContext, run: AgentRun): void {
  appendRun(run);
  const doc: AgentRunDoc & { createdAt: number } = {
    ...run,
    route: { ...run.route, args: {}, followUps: run.route.followUps?.map((f) => ({ ...f, args: {} })) },
    uid: ctx.uid,
    createdAt: run.at,
  };
  void ctx.store.put("agentRuns", doc).catch(() => undefined);
}
