import {
  AGENT_META,
  buildMiraApplications,
  MemoryAgentStore,
  reportWeaknesses,
  skillId,
  type Agent,
  type AgentResult,
  type AgentRunDoc,
  type SpecialistId,
} from "@soarli/core";
import { beforeEach, describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import type { AgentRegistry } from "./registry.ts";
import { learningCoachAgent } from "./specialists/learningCoach.ts";
import { clearRuns, getRuns } from "./traceLog.ts";

const RUNTIME: AssistantRuntimeState = {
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
  conversationFocus: null,
};

function app(opts: { device?: "available" | "unavailable"; nano?: unknown } = {}): SoarliContext {
  return {
    device: opts.device ?? "unavailable",
    runner: { json: async () => ({ data: opts.nano ?? {}, where: "LOCAL" }) },
  } as unknown as SoarliContext;
}

function ctx(over: Partial<AgentContext> = {}): AgentContext {
  return {
    app: app(),
    uid: "u1",
    jobs: [],
    applications: [{ id: "a1", company_name: "Kranich Delivery", vacancy_title: "Data Analyst" } as never],
    feeds: [],
    store: new MemoryAgentStore(),
    now: new Date("2026-12-09T10:00:00Z"),
    ...over,
  };
}

function fake(id: SpecialistId, run?: (intent: string, args: Record<string, unknown>) => Partial<AgentResult>): Agent<AgentContext> {
  return {
    meta: AGENT_META[id],
    async run(req) {
      return { agent: id, intent: req.intent, ok: true, text: `${id}:${req.intent}`, data: null, engine: "rules", where: "LOCAL", stored: [], ...run?.(req.intent, req.args) };
    },
  };
}

const ALL: AgentRegistry = {
  jobScout: fake("jobScout"),
  tracker: fake("tracker"),
  followUp: fake("followUp"),
  interviewCoach: fake("interviewCoach"),
  writer: fake("writer"),
  learningCoach: fake("learningCoach"),
  optimizer: fake("optimizer"),
};

describe("Manager", () => {
  beforeEach(() => clearRuns());

  it("asks once for the period, then compares the user's tracker snapshots without a graph or model", async () => {
    const c = ctx({ applications: buildMiraApplications() });
    const ask = await runManager({ text: "What should I improve based on my rejections?" }, c, ALL);
    const rich = ask.reply.rich;
    if (rich?.kind !== "choices") throw new Error("Expected review periods");
    expect(rich.choices.map(x => x.label)).toEqual(["All history", "Last 30 days", "Last week"]);
    for (const choice of rich.choices) {
      const out = await runManager({ text: choice.value }, { ...c, legacy: { runtime: RUNTIME, recentMessages: [ask.reply] } }, ALL);
      const direct = await runManager({ text: `Review my rejections for ${choice.label}` }, c, ALL);
      expect(out.reply.text).toBe(direct.reply.text);
      expect(out.run.steps[0].action).toBe("compare saved applications");
      expect(out.reply.rich?.kind === "choices" && out.reply.rich.choices.some(c => c.label === "Last week")).toBe(true);
      expect(out.reply.text).not.toMatch(/Graph insights|many of your rejections|\bMira\b|local graph/i);
      if (choice.label === "All history") {
        expect(out.reply.text).toContain("**All history**");
        expect(out.reply.text).toMatch(/What the rejections show|rejections/);
      }
      if (choice.label === "Last week") {
        expect(out.runtime?.conversationFocus?.lastPeriod).toBe("last week");
        expect(out.reply.text).toContain("**Last week**");
      }
    }
  });

  it("keeps last week on a follow-up after a period review", async () => {
    const c = ctx({ applications: buildMiraApplications() });
    const week = await runManager({ text: "Review my rejections for Last week" }, c, ALL);
    expect(week.runtime?.conversationFocus?.lastPeriod).toBe("last week");
    expect(week.runtime?.conversationFocus?.lastScope?.period).toBe("last week");
    expect(week.reply.text).toContain("**Last week**");
    expect(week.reply.text).not.toMatch(/Graph insights|\bMira\b|local graph/i);
    const learnChip = week.reply.rich?.kind === "choices"
      ? week.reply.rich.choices.find((x) => x.id === "learn-next")
      : undefined;
    expect(learnChip?.value).toMatch(/Last week/i);

    const follow = await runManager(
      { text: "and what about fintech?" },
      {
        ...c,
        legacy: {
          runtime: { ...RUNTIME, conversationFocus: week.runtime?.conversationFocus ?? null },
          recentMessages: [week.reply],
        },
      },
      ALL,
    );
    expect(follow.runtime?.conversationFocus?.lastPeriod).toBe("last week");
    expect(follow.reply.text).toContain("**Last week**");
    expect(follow.reply.text).not.toMatch(/Graph insights|many of your rejections|\bMira\b|local graph/i);
  });

  it("passes last-week AnswerScope into What should I learn next?", async () => {
    const c = ctx({ applications: buildMiraApplications() });
    const week = await runManager({ text: "Review my rejections for Last week" }, c, ALL);
    const learn = await runManager(
      { text: "What should I learn next? (Last week)" },
      {
        ...c,
        legacy: {
          runtime: { ...RUNTIME, conversationFocus: week.runtime?.conversationFocus ?? null },
          recentMessages: [week.reply],
        },
      },
      {
        ...ALL,
        learningCoach: learningCoachAgent,
      },
    );
    expect(learn.reply.text).toMatch(/Last week has no rejections|I looked at your 1 rejection from last week|one data point/i);
    expect(learn.reply.text).not.toMatch(/I looked at your 22 rejected applications/i);
    expect(learn.runtime?.conversationFocus?.lastScope?.period).toBe("last week");
  });

  it("Use all history after a thin last-week learn switches scope", async () => {
    const c = ctx({ applications: buildMiraApplications() });
    const week = await runManager({ text: "Review my rejections for Last week" }, c, ALL);
    const learn = await runManager(
      { text: "What should I learn next? (Last week)" },
      {
        ...c,
        legacy: {
          runtime: { ...RUNTIME, conversationFocus: week.runtime?.conversationFocus ?? null },
          recentMessages: [week.reply],
        },
      },
      { ...ALL, learningCoach: learningCoachAgent },
    );
    const switched = await runManager(
      { text: "Use all history for tips" },
      {
        ...c,
        legacy: {
          runtime: { ...RUNTIME, conversationFocus: learn.runtime?.conversationFocus ?? null },
          recentMessages: [learn.reply],
        },
      },
      { ...ALL, learningCoach: learningCoachAgent },
    );
    expect(switched.reply.text).toMatch(/All history|I looked at your \d+ rejected/i);
    expect(switched.runtime?.conversationFocus?.lastScope?.period).toBe("all history");
    expect(switched.reply.text).not.toMatch(/Addresses [“"]|Graph insights|\bMira\b|local graph/i);
  });

  it("typed what should I learn next after Last 30 days keeps that period", async () => {
    const c = ctx({ applications: buildMiraApplications() });
    const month = await runManager({ text: "Review my rejections for Last 30 days" }, c, ALL);
    expect(month.runtime?.conversationFocus?.lastScope?.period).toBe("last 30 days");
    const learn = await runManager(
      { text: "what should I learn next?" },
      {
        ...c,
        legacy: {
          runtime: { ...RUNTIME, conversationFocus: month.runtime?.conversationFocus ?? null },
          recentMessages: [month.reply],
        },
      },
      { ...ALL, learningCoach: learningCoachAgent },
    );
    expect(learn.runtime?.conversationFocus?.lastScope?.period).toBe("last 30 days");
    expect(learn.reply.text).toMatch(/Last 30 days|last 30 days/i);
    expect(learn.reply.text).not.toMatch(/I looked at your 22 rejected applications/i);
  });

  it("uses the rule router when Gemini Nano is unavailable", async () => {
    const out = await runManager({ text: "What should I learn next?" }, ctx(), ALL);
    expect(out.run.route).toMatchObject({ agent: "learningCoach", intent: "recommend", source: "rules" });
    expect(out.reply.text).toBe("learningCoach:recommend");
    expect(out.reply.agents).toEqual(["manager", "learningCoach"]);
  });

  it("prefers a confident Gemini Nano route and records the rules pick", async () => {
    const c = ctx({ app: app({ device: "available", nano: { agent: "optimizer", intent: "evaluate", confidence: 0.92, company: "" } }) });
    const out = await runManager({ text: "is this any good? Dear hiring team, …" }, c, ALL);
    expect(out.run.route).toMatchObject({ agent: "optimizer", source: "llm" });
    expect(out.run.rulesRoute?.agent).toBeDefined();
    expect(out.run.steps[0]).toMatchObject({ agent: "manager", action: "route", engine: "nano" });
  });

  it("falls back to rules when Nano is unsure", async () => {
    const c = ctx({ app: app({ device: "available", nano: { agent: "writer", intent: "cover_letter", confidence: 0.2 } }) });
    const out = await runManager({ text: "What should I learn next?" }, c, ALL);
    expect(out.run.route.source).toBe("rules");
  });

  it("orchestrates Follow-up → Writer itself and composes both answers", async () => {
    const out = await runManager({ text: "Draft a follow-up email for Kranich Delivery" }, ctx(), ALL);
    expect(out.results.map((r) => `${r.agent}/${r.intent}`)).toEqual(["followUp/plan_for_company", "writer/follow_up_email"]);
    expect(out.reply.text).toContain("followUp:plan_for_company");
    expect(out.reply.text).toContain("**Writer**");
    expect(out.run.steps.map((s) => s.action)).toEqual(["route", "plan_for_company", "handoff → follow_up_email", "compose"]);
  });

  it("runs auto handoffs and offers the rest as choice chips", async () => {
    const reg: AgentRegistry = {
      ...ALL,
      learningCoach: fake("learningCoach", () => ({
        handoffs: [
          { to: "optimizer", intent: "progress", args: {}, reason: "x", auto: true },
          { to: "jobScout", intent: "top_matches", args: {}, reason: "y", auto: false, label: "Show my top matches" },
        ],
      })),
    };
    const out = await runManager({ text: "What should I learn next?" }, ctx(), reg);
    expect(out.results.map((r) => r.agent)).toEqual(["learningCoach", "optimizer"]);
    expect(out.reply.rich).toEqual({ kind: "choices", choices: [{ id: "h0", label: "Show my top matches", value: "Show my top matches" }] });
  });

  it("passes the primary agent's stored ids to the follow-up (no direct agent-to-agent call)", async () => {
    let seen: Record<string, unknown> = {};
    const reg: AgentRegistry = {
      ...ALL,
      followUp: fake("followUp", () => ({ data: { handoffArgs: { followUpId: "fu_1" } } })),
      writer: fake("writer", (_i, args) => ((seen = args), {})),
    };
    await runManager({ text: "Draft a follow-up email for Kranich Delivery" }, ctx(), reg);
    expect(seen).toMatchObject({ followUpId: "fu_1", company: "Kranich Delivery" });
  });

  it("keeps the answer when a follow-up specialist fails", async () => {
    const reg: AgentRegistry = {
      ...ALL,
      writer: {
        meta: AGENT_META.writer,
        run: async () => {
          throw new Error("boom");
        },
      },
    };
    const out = await runManager({ text: "Draft a follow-up email for Kranich Delivery" }, ctx(), reg);
    expect(out.results[1]).toMatchObject({ ok: false, error: "boom" });
    expect(out.reply.text).toContain("Writer couldn’t finish: boom");
    expect(out.run.ok).toBe(false);
  });

  it("rethrows a failing primary specialist and still records the run", async () => {
    const reg: AgentRegistry = { ...ALL, learningCoach: { meta: AGENT_META.learningCoach, run: async () => Promise.reject(new Error("quota")) } };
    await expect(runManager({ text: "What should I learn next?" }, ctx(), reg)).rejects.toThrow("quota");
    expect(getRuns()[0]).toMatchObject({ ok: false, agents: ["manager", "learningCoach"] });
  });

  it("answers as the Manager when the specialist isn't registered", async () => {
    const out = await runManager({ text: "What should I learn next?" }, ctx(), {});
    expect(out.run.steps[1].agent).toBe("manager");
    expect(out.run.steps[1].note).toMatch(/Learning Coach can’t do/);
  });

  it("keeps multi-step tracker flows sticky", async () => {
    const runtime = { ...RUNTIME, pendingRejection: { stage: "askCompany" } as never };
    const out = await runManager({ text: "Siemens" }, ctx({ legacy: { runtime, recentMessages: [] } }), ALL);
    expect(out.run.route).toMatchObject({ agent: "tracker", intent: "legacy", source: "sticky" });
  });

  it("lets screens address a specialist directly", async () => {
    const out = await runManager({ text: "", route: { agent: "optimizer", intent: "progress" } }, ctx(), ALL);
    expect(out.run.route.source).toBe("ui");
    expect(out.run.request).toBe("[Optimizer]");
  });

  it("stores the trace without pasted text in route args", async () => {
    const store = new MemoryAgentStore();
    const out = await runManager({ text: "Draft a follow-up email for Kranich Delivery" }, ctx({ store }), ALL);
    await new Promise((r) => setTimeout(r, 0));
    const doc = await store.get<AgentRunDoc>("agentRuns", out.run.id);
    expect(doc?.uid).toBe("u1");
    expect(doc?.route.args).toEqual({});
    expect(doc?.route.followUps?.[0].args).toEqual({});
    expect(getRuns()[0].id).toBe(out.run.id);
  });

  it("answers help alone with a capability overview (not a bare menu question)", async () => {
    const out = await runManager({ text: "help" }, ctx({ legacy: { runtime: RUNTIME, recentMessages: [] } }), ALL);
    expect(out.reply.text).toMatch(/Job Scout/i);
    expect(out.reply.text.toLowerCase()).not.toBe("what would you like to do?");
    expect(out.run.route.reason).toBe("help");
  });

  it("asks one clarifying question with 2–3 chips for a bare company", async () => {
    const out = await runManager({ text: "Siemens" }, ctx({
      applications: [{ id: "a1", company_name: "Siemens", vacancy_title: "Analyst" } as never],
      legacy: { runtime: RUNTIME, recentMessages: [] },
    }), ALL);
    expect(out.run.route.intent).toBe("clarify");
    expect(out.reply.rich?.kind).toBe("choices");
    if (out.reply.rich?.kind === "choices") {
      expect(out.reply.rich.choices.length).toBeGreaterThanOrEqual(2);
      expect(out.reply.rich.choices.length).toBeLessThanOrEqual(3);
      expect(out.reply.rich.choices[0].value).toMatch(/Siemens/);
    }
    expect(out.runtime?.conversationFocus?.pendingClarification?.question).toBeTruthy();
  });

  it("runs a daily plan when asked what to do today", async () => {
    const out = await runManager({ text: "what should I do today" }, ctx({ legacy: { runtime: RUNTIME, recentMessages: [] } }), ALL);
    expect(out.run.route.intent).toBe("daily_plan");
    expect(out.reply.text).toMatch(/plan for today|Chase|Interviews|Worth a look/i);
  });

  it("composes one learn-next section with empty graph and one rejection (no --- / No courses linked)", async () => {
    const store = new MemoryAgentStore();
    const c = ctx({
      store,
      applications: [
        {
          id: "a1",
          company_name: "Siemens (demo)",
          vacancy_title: "Analyst",
          status: "rejected",
          updated_at: "2026-12-01",
        } as never,
      ],
    });
    await reportWeaknesses(store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "a1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const out = await runManager({ text: "What should I learn next?" }, c, {
      ...ALL,
      learningCoach: learningCoachAgent,
    });
    expect(out.reply.agents).toEqual(["manager", "learningCoach"]);
    expect(out.reply.text).toMatch(/What to learn next/);
    expect(out.reply.text).toMatch(/Observation · 1 of 1 rejections/);
    expect(out.reply.text).not.toMatch(/No courses linked|\n---\n|Mira|local graph/);
    expect((out.reply.text.match(/^## /gm) || []).length).toBeLessThanOrEqual(1);
    // AgentChip renders "via Learning Coach" from reply.agents
    expect(out.reply.agents).toContain("learningCoach");
  });
});
