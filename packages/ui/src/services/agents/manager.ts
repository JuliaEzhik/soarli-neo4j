import {
  AGENT_META,
  isSpecialist,
  randomId,
  rejectionReport,
  type AgentId,
  type AgentResult,
  type AgentRun,
  type AgentRunDoc,
  type RouteDecision,
  type SpecialistId,
  type TraceStep,
} from "@soarli/core";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AssistantChoiceOption, AssistantMessage } from "../assistant/types.ts";
import type { AgentContext, LegacyData } from "./context.ts";
import { AGENT_REGISTRY, type AgentRegistry } from "./registry.ts";
import { detectGraphRead, readGraphForChat } from "./graphReads.ts";
import { mirrorApplicationsToGraph } from "./graphMirror.ts";
import { hasPendingTrackerFlow, routeRequest } from "./route.ts";
import { runLegacyEngine } from "./specialists/legacy.ts";
import { appendRun } from "./traceLog.ts";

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

function reviewPeriod(text: string) {
  if (/\b(?:all history|all time|entire history)\b/i.test(text)) return "all history";
  if (/\b(?:last|past) 30 days\b/i.test(text)) return "last 30 days";
  if (/\b(?:last week|(?:last|past) 7 days)\b/i.test(text)) return "last week";
  return null;
}

/** Historical fit is stored with the tracker card, not the current CV or an aggregate graph insight. */
function rejectionReview(req: ManagerRequest, ctx: AgentContext): ManagerOutcome | null {
  if (req.route || hasPendingTrackerFlow(ctx.legacy?.runtime)) return null;
  const period = reviewPeriod(req.text);
  const previous = ctx.legacy?.recentMessages.filter(m => m.role === "assistant" && m.status !== "pending").at(-1);
  const answeringPrompt = previous?.rich?.kind === "choices" &&
    previous.rich.choices.some(choice => choice.id === "review-period-0") &&
    /^(?:please[ ,]+)?(?:the )?(?:all history|all time|entire history|(?:last|past) (?:30|7) days|last week)(?:[ ,]+please)?[.!]?$/i.test(req.text.trim());
  if (!answeringPrompt && detectGraphRead(req.text) !== "whatWentWrong") return null;
  const started = performance.now();
  const runId = randomId("run");
  const reply: AssistantMessage = {
    id: randomId("msg"), role: "assistant", at: Date.now(), status: "done", agents: ["manager"], runId,
    text: period ? rejectionReport(ctx.applications, period, ctx.now.getTime()) : reviewPrompt,
    ...(!period && { rich: { kind: "choices" as const, choices: reviewPeriods.map((label, i) => ({ id: `review-period-${i}`, label, value: label })) } }),
  };
  const ms = Math.round(performance.now() - started);
  const run: AgentRun = {
    id: runId, at: reply.at, request: requestSummary(req), agents: ["manager"], totalMs: ms, ok: true,
    route: { agent: "manager", intent: "general", args: {}, confidence: 1, source: "rules", reason: "review application outcomes" },
    steps: [{ agent: "manager", action: period ? "compare saved applications" : "ask review period", engine: "rules", where: "LOCAL", ok: true, ms }],
  };
  record(ctx, run);
  return { reply, results: [], run };
}

function isAbort(e: unknown): boolean {
  return e instanceof DOMException && (e.name === "AbortError" || e.name === "TimeoutError");
}

function legacyData(r: AgentResult): LegacyData | null {
  const d = r.data as Partial<LegacyData> | null;
  return d && d.reply && d.runtime ? (d as LegacyData) : null;
}

function routeNote(decision: RouteDecision, rules: RouteDecision): string {
  const pick = `${decision.agent}/${decision.intent}`;
  if (decision.source === "llm") return `Gemini Nano → ${pick} (${Math.round(decision.confidence * 100)}%) · rules → ${rules.agent}/${rules.intent}`;
  return `${decision.source} → ${pick} · ${decision.reason}`;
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
  const review = rejectionReview(req, ctx);
  if (review) return review;
  const started = performance.now();
  const steps: TraceStep[] = [];

  const tRoute = performance.now();
  let decision: RouteDecision;
  let rules: RouteDecision | undefined;
  if (req.route) {
    decision = { agent: req.route.agent, intent: req.route.intent, args: req.route.args ?? {}, confidence: 1, source: "ui", reason: "opened from a screen" };
  } else {
    const routed = await routeRequest(req.text, ctx);
    decision = routed.decision;
    rules = routed.rules;
  }
  steps.push({
    agent: "manager",
    action: "route",
    ok: true,
    ms: Math.round(performance.now() - tRoute),
    engine: decision.source === "llm" ? "nano" : "rules",
    where: "LOCAL",
    note: rules ? routeNote(decision, rules) : `${decision.source} → ${decision.agent}/${decision.intent}`,
  });

  // Part E/F: evidence-grounded graph answers (Manager reads Relate before specialists invent).
  let graphText: string | null = null;
  const graphKind = detectGraphRead(req.text);
  if (ctx.graph && graphKind && graphKind !== "alreadyApplied" && graphKind !== "whatWentWrong") {
    const tGraph = performance.now();
    try {
      const read = await readGraphForChat(ctx, req.text, graphKind);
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

  const results: AgentResult[] = [];
  let primary: AgentResult;
  try {
    primary = await runOne(decision.agent, decision.intent, decision.args, req.text, ctx, registry, steps, { rethrow: true });
  } catch (e) {
    record(ctx, {
      id: randomId("run"),
      at: Date.now(),
      request: requestSummary(req),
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
    results.push(await runOne(next.to, next.intent, args, req.text, ctx, registry, steps, { action: `handoff → ${next.intent}` }));
  }

  const offered: AssistantChoiceOption[] = (primary.handoffs ?? [])
    .filter((h) => !h.auto && h.label && !results.some((r) => r.agent === h.to && r.intent === h.intent))
    .map((h, i) => ({ id: `h${i}`, label: h.label!, value: h.label! }));
  const resultChoices: AssistantChoiceOption[] = results.flatMap((r) => (r.choices ?? []).map((c, i) => ({ id: `${r.agent}-${i}`, label: c.label, value: c.value })));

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
      rich: resultChoices.length || offered.length ? { kind: "choices", choices: [...resultChoices, ...offered] } : undefined,
      agents,
      runId,
    };
  } else if (graphText && graphKind === "whatToLearnNext") {
    const parts = [graphText, ...results.map((r) => (r.agent === "learningCoach" ? r.text : `**${AGENT_META[r.agent].label}**\n\n${r.text}`)).filter((t) => t.trim())];
    reply = {
      id: Math.random().toString(36).slice(2, 10),
      role: "assistant",
      text: parts.join("\n\n---\n\n"),
      at: Date.now(),
      status: "done",
      rich: resultChoices.length || offered.length ? { kind: "choices", choices: [...resultChoices, ...offered] } : undefined,
      agents,
      runId,
    };
  } else if (legacy && results.length === 1) {
    reply = { ...legacy.reply, agents, runId };
  } else {
    const parts = results.map((r, i) => (i === 0 ? r.text : `**${AGENT_META[r.agent].label}**\n\n${r.text}`)).filter((t) => t.trim());
    const legacyChoices = legacy?.reply.rich?.kind === "choices" ? legacy.reply.rich.choices : [];
    const allChoices = [...legacyChoices, ...resultChoices, ...offered];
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
    reply = { ...reply, rich: { kind: "choices", choices: [...prev, ...resultChoices, ...offered] } };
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
    request: requestSummary(req),
    route: decision,
    rulesRoute: rules && decision.source === "llm" ? { agent: rules.agent, intent: rules.intent, confidence: rules.confidence } : undefined,
    steps,
    agents,
    ok: results.every((r) => r.ok),
    totalMs: Math.round(performance.now() - started),
  };
  record(ctx, run);

  const runtime = results.map(legacyData).find(Boolean)?.runtime;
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
