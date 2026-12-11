/**
 * Intent first, context second: self-contained questions keep their own route
 * after every previous answer; genuine elliptical follow-ups still use context.
 */
import {
  MemoryAgentStore,
  buildMiraApplications,
  changeStatus,
  createApplication,
  type Application,
  type Job,
} from "@soarli/core";
import { beforeEach, describe, expect, it, vi } from "vitest";
import seedJobs from "../../../../../demo/jobs_seed.json";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { AGENT_REGISTRY } from "./registry.ts";

const NOW = new Date("2026-12-10T12:00:00Z");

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

const CONTEXT_HIJACK =
  /Do you mean the (?:ranking|review|industry)|What should we look at next for this review|Positions in which industry or period|^\*\*(?:Software|FinTech|Logistics|Mobility|Industry not known)\*\*.*rejections? of \d+ applications?/i;

const CV = "SQL Python Excel Statistics product analytics dashboards marketplace pricing";

function demoJobs(): Job[] {
  const now = NOW.getTime();
  return (seedJobs as Array<Job & { postedMinutesAgo?: number }>).map((j) => ({
    ...j,
    postedAt: now - (j.postedMinutesAgo ?? 0) * 60_000,
    description: j.description ?? "",
    postedBy: "seed" as const,
  }));
}

function siemensPm(): Application {
  return changeStatus(
    {
      ...createApplication({
        company_name: "Siemens",
        vacancy_title: "Product Manager",
        applied_on: "2026-12-05",
        job_description: "Product Manager role at Siemens AG",
        status: "applied",
        now: NOW,
      }),
      id: "siemens_pm",
    },
    "rejected",
    { date: "2026-12-08", now: NOW, result: "fail" },
  );
}

function mockApp(softApprove = false): SoarliContext {
  return {
    device: "unavailable",
    online: false,
    cloudAvailable: false,
    services: {
      platform: "web",
      db: {} as never,
      local: { get: async () => undefined, set: async () => {}, del: async () => {}, clear: async () => {} },
      ai: {} as never,
      app: {} as never,
      auth: {} as never,
      rc: null,
      cloudAvailable: false,
    },
    runner: {
      json: async () => ({ data: {}, where: "LOCAL" }),
      text: async () => {
        throw new Error("cloud text must not run in followConversation.e2e");
      },
    },
    profile: { cvText: CV, prefs: {}, facts: null, dismissals: [] },
    cfg: {
      cloudModel: "gemini-test",
      researchModel: "gemini-test",
      maxOnDeviceJdChars: 12000,
      fitExcerptChars: 3500,
      minMatchScore: 55,
      triageMinScore: 40,
      ingestIntervalMinutes: 60,
    },
    approve: async () => {
      if (softApprove) return false;
      expect.fail("approve() must not be called — answer stays on device");
      return false;
    },
  } as unknown as SoarliContext;
}

function ctx(over: Partial<AgentContext> = {}, softApprove = false): AgentContext {
  return {
    app: mockApp(softApprove),
    uid: "u1",
    jobs: demoJobs(),
    applications: [...buildMiraApplications(), siemensPm()],
    feeds: [],
    store: new MemoryAgentStore(),
    now: NOW,
    legacy: { runtime: { ...RUNTIME }, recentMessages: [] },
    ...over,
  };
}

function withFocus(c: AgentContext, out: Awaited<ReturnType<typeof runManager>>): AgentContext {
  return {
    ...c,
    legacy: {
      runtime: { ...RUNTIME, ...(out.runtime ?? {}), conversationFocus: out.runtime?.conversationFocus ?? null },
      recentMessages: [out.reply],
    },
  };
}

type Scene = { name: string; build: () => Promise<AgentContext> };

async function afterReview(base = ctx()): Promise<AgentContext> {
  const review = await runManager({ text: "Review my rejections" }, base, AGENT_REGISTRY);
  const chip =
    review.reply.rich?.kind === "choices"
      ? review.reply.rich.choices.find((x) => /Last 30 days/i.test(x.label) || /Last 30 days/i.test(x.value))
      : undefined;
  const period = await runManager(
    { text: chip?.value ?? "Last 30 days" },
    withFocus(base, review),
    AGENT_REGISTRY,
  );
  return withFocus(base, period);
}

async function afterRanking(base = ctx()): Promise<AgentContext> {
  const reviewed = await afterReview(base);
  const industry = await runManager(
    { text: "in which industry should i be focused?" },
    reviewed,
    AGENT_REGISTRY,
  );
  return withFocus(reviewed, industry);
}

async function afterPositions(base = ctx()): Promise<AgentContext> {
  const ranked = await afterRanking(base);
  // Explicit list chip wording — not "and which positions?" (advice after industry).
  const positions = await runManager({ text: "Show all positions" }, ranked, AGENT_REGISTRY);
  return withFocus(ranked, positions);
}

async function afterTopMatches(base = ctx()): Promise<AgentContext> {
  const out = await runManager({ text: "Show my top matches" }, base, AGENT_REGISTRY);
  return withFocus(base, out);
}

async function afterLearning(base = ctx()): Promise<AgentContext> {
  const reviewed = await afterReview(base);
  const learn = await runManager({ text: "What should I learn next?" }, reviewed, AGENT_REGISTRY);
  return withFocus(reviewed, learn);
}

async function afterDraft(base = ctx()): Promise<AgentContext> {
  const out = await runManager({ text: "Write a cover letter for Wattwagen Mobility" }, base, AGENT_REGISTRY);
  return withFocus(base, out);
}

const APPLY_FORMS = [
  "which positions i can apply?",
  "which positions can I apply to?",
  "which positions should I apply to?",
  "which jobs can I apply for?",
  "what positions fit me?",
  "welche Stellen kann ich mich bewerben?",
] as const;

const FOCUS_FORMS = [
  "which positions i should be focused more?",
  "which positions should I focus on more?",
  "which roles should I focus on more?",
  "which positions are worth more of my time?",
  "auf welche Stellen sollte ich mich mehr konzentrieren?",
  "welche Positionen soll ich mehr fokussieren?",
  "welche Rollen sollte ich anpeilen?",
  "what roles should I target?",
] as const;

const FOCUS_HIJACK =
  /Do you mean the (?:ranking|review|industry)|Positions in which industry or period|list_positions/i;

const SCENES: Scene[] = [
  { name: "fresh", build: async () => ctx() },
  { name: "review", build: afterReview },
  { name: "ranking", build: afterRanking },
  { name: "positions", build: afterPositions },
  { name: "topMatches", build: afterTopMatches },
  { name: "learning", build: afterLearning },
  { name: "draft", build: afterDraft },
];

describe("followConversation.e2e", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", () => {
      throw new Error("network fetch must not run");
    });
  });

  describe("apply/fit asks → jobScout/top_matches in every context", () => {
    for (const scene of SCENES) {
      it.each(APPLY_FORMS)(`${scene.name}: %s`, async (text) => {
        const c = await scene.build();
        const out = await runManager({ text }, c, AGENT_REGISTRY);
        expect(out.run.route.agent, `${scene.name} · ${text}`).toBe("jobScout");
        expect(out.run.route.intent, `${scene.name} · ${text}`).toBe("top_matches");
        expect(out.reply.text, `${scene.name} · ${text}`).toMatch(/top matches|fit|scored on this device/i);
        expect(out.reply.text, `${scene.name} · ${text}`).not.toMatch(CONTEXT_HIJACK);
        expect(out.reply.text, `${scene.name} · ${text}`).not.toMatch(/Positions in which industry/i);
        expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
      });
    }
  });

  describe("focus asks → search-target recommendation in every context", () => {
    for (const scene of SCENES) {
      it.each(FOCUS_FORMS)(`${scene.name}: %s`, async (text) => {
        const c = await scene.build();
        const out = await runManager({ text }, c, AGENT_REGISTRY);
        expect(out.runtime?.conversationFocus?.lastGraphKind, `${scene.name} · ${text}`).toBe("whereToFocus");
        expect(out.reply.text, `${scene.name} · ${text}`).toMatch(
          /For your next applications|interview or offer|reached an interview|industry|position:/i,
        );
        expect(out.reply.text, `${scene.name} · ${text}`).not.toMatch(FOCUS_HIJACK);
        expect(out.reply.text, `${scene.name} · ${text}`).not.toMatch(CONTEXT_HIJACK);
        expect(out.run.route.intent, `${scene.name} · ${text}`).not.toBe("list_positions");
        expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
      });
    }
  });

  describe("self-contained specialist asks keep their route after ranking", () => {
    it.each([
      ["Write a cover letter for Wattwagen Mobility", "writer", "cover_letter"],
      ["Write a cover letter for Bytewald Software", "writer", "cover_letter"],
      ["Draft a recruiter reply for Wattwagen Mobility", "writer", "recruiter_reply"],
      ["write a follow-up email to Wattwagen Mobility", "followUp", "plan_for_company"],
      ["what should I learn next?", "learningCoach", "recommend"],
      ["Show my top matches", "jobScout", "top_matches"],
    ] as const)("%s → %s/%s", async (text, agent, intent) => {
      const c = await afterRanking();
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.agent).toBe(agent);
      expect(out.run.route.intent).toBe(intent);
      expect(out.reply.text).not.toMatch(CONTEXT_HIJACK);
    });
  });

  describe("open / rejected / CV questions are never answered from the ranking", () => {
    it.each([
      "how many applications are open?",
      "which companies rejected me?",
      "what should I improve in my CV?",
    ])("%s", async (text) => {
      const c = await afterRanking(ctx({}, true));
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.intent).not.toBe("explain_last");
      expect(out.run.route.intent).not.toBe("list_positions");
      expect(out.reply.text).not.toMatch(CONTEXT_HIJACK);
      expect(out.reply.text).not.toMatch(/What should we look at next for this review/i);
    });
  });

  describe("genuine follow-ups still resolve from context", () => {
    it.each([
      "Show all positions",
      "show all positions",
      "which positions in Software?",
      "which positions did I apply to?",
    ])("after ranking, explicit list %s lists positions", async (text) => {
      const c = await afterRanking();
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.intent).toBe("list_positions");
      expect(out.reply.text).toMatch(/position|Senior|Analyst|Software|sent/i);
    });

    it.each([
      "and which position?",
      "and in which position?",
      "which position?",
      "and which positions?",
      "which positions?",
      "and which roles?",
      "und welche Stellen?",
      "Which positions?",
    ])("after ranking, %s advises one position (conversation, not plural=list)", async (text) => {
      const c = await afterRanking();
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.intent).toBe("general");
      expect(out.reply.text).toMatch(/reached interview\/offer|Senior|Analyst|Observation|Pattern/i);
      expect(out.reply.text).not.toMatch(/Looker Labs|Rhine Pay|Industry not known/i);
    });

    it.each([
      "is it the field or just volume?",
      "so do you think software is not good field for me, or i just applied there the most?",
      "did I apply mostly to software?",
      "and FinTech?",
      "what about Software?",
    ])("after ranking, %s explains the row", async (text) => {
      const c = await afterRanking();
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.intent).toBe("explain_last");
    });

    it.each(["and FinTech?", "Last week", "and which positions?", "Show all positions", "What should I improve?"])(
      "after review, %s stays local",
      async (text) => {
        const c = await afterReview();
        const out = await runManager({ text }, c, AGENT_REGISTRY);
        expect(out.reply.text).not.toMatch(/Do you mean the ranking or review above/i);
        expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
      },
    );

    it("after positions list, learning for these positions stays on Learning Coach", async () => {
      const c = await afterPositions();
      const out = await runManager({ text: "what should I learn for these positions?" }, c, AGENT_REGISTRY);
      expect(out.run.agents).toContain("learningCoach");
    });

    it("after top matches, the second one / make my cv fit that one use listed jobs", async () => {
      const c = await afterTopMatches();
      const items = c.legacy?.runtime?.conversationFocus?.lastListItems ?? [];
      expect(items.length).toBeGreaterThan(0);
      expect(items[0]?.ref).toMatch(/seed-|job_/);
      expect(items[0]?.label).not.toMatch(/cover letter|learn next/i);

      const second = await runManager({ text: "and the second one?" }, c, AGENT_REGISTRY);
      expect(second.reply.text).not.toMatch(/couldn'?t find that job/i);

      const cv = await runManager({ text: "make my cv fit that one" }, withFocus(c, second), AGENT_REGISTRY);
      expect(cv.run.route.agent).toBe("jobScout");
      expect(cv.reply.text).not.toMatch(/couldn'?t find that job/i);

      const tweak = await runManager(
        { text: "Can you tell me what to tweak on my CV for this role?" },
        c,
        AGENT_REGISTRY,
      );
      expect(tweak.run.route.agent).toBe("jobScout");
      expect(tweak.reply.text).not.toMatch(/couldn'?t find that job/i);
    });

    it("after learning, period / format follow-ups stay on Learning Coach", async () => {
      const c = await afterLearning();
      const all = await runManager({ text: "Use all history for tips" }, c, AGENT_REGISTRY);
      expect(all.run.agents).toContain("learningCoach");
      const watch = await runManager({ text: "something I can watch instead" }, withFocus(c, all), AGENT_REGISTRY);
      expect(watch.run.agents).toContain("learningCoach");
    });
  });

  it.todo("tracker queries by status answered locally (open / rejected counts)");
});
