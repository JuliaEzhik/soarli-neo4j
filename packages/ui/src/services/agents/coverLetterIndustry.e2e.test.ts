/**
 * Cover-letter / specialist commands must not be hijacked by industry words
 * inside a company name after an industry ranking (Wattwagen Mobility → Mobility).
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

const HIJACK = /rejections? of \d+ applications?|Here’s where your applications land|Do you mean the ranking or review above|Okay, nothing was sent/i;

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

function mockApp(): SoarliContext {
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
        throw new Error("cloud text must not run in coverLetterIndustry.e2e");
      },
    },
    profile: {
      cvText: CV,
      prefs: {},
      facts: null,
      dismissals: [],
    },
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
      expect.fail("approve() must not be called — job history stays on device");
      return false;
    },
  } as unknown as SoarliContext;
}

function ctx(over: Partial<AgentContext> = {}): AgentContext {
  return {
    app: mockApp(),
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

async function afterRanking(c: AgentContext, period = "Last 30 days") {
  const review = await runManager({ text: "Review my rejections" }, c, AGENT_REGISTRY);
  const chip =
    review.reply.rich?.kind === "choices"
      ? review.reply.rich.choices.find((x) => new RegExp(period, "i").test(x.label) || new RegExp(period, "i").test(x.value))
      : undefined;
  const periodOut = await runManager(
    { text: chip?.value ?? `Review my rejections for ${period}` },
    withFocus(c, review),
    AGENT_REGISTRY,
  );
  const industry = await runManager(
    { text: "in which industry should i be focused?" },
    withFocus(c, periodOut),
    AGENT_REGISTRY,
  );
  expect(industry.runtime?.conversationFocus?.lastAnswer?.kind).toMatch(/industryFocus|rejectionsByIndustry/);
  return { c: withFocus(c, industry), industry };
}

describe("coverLetterIndustry.e2e", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", () => {
      throw new Error("network fetch must not run");
    });
  });

  it("chip after top matches drafts a cover letter for Wattwagen Mobility", async () => {
    const base = ctx();
    const { c } = await afterRanking(base);
    const matches = await runManager({ text: "Show my top matches" }, c, AGENT_REGISTRY);
    expect(matches.run.route.agent).toBe("jobScout");
    expect(matches.run.route.intent).toBe("top_matches");
    const chip =
      matches.reply.rich?.kind === "choices"
        ? matches.reply.rich.choices.find((x) => /cover letter/i.test(x.label) || /cover letter/i.test(x.value))
        : undefined;
    expect(chip?.value ?? chip?.label).toMatch(/cover letter for /i);

    // Same wording as the Job Scout handoff chip (company may vary by fit ranking).
    const out = await runManager(
      { text: "Write a cover letter for Wattwagen Mobility" },
      withFocus(c, matches),
      AGENT_REGISTRY,
    );
    expect(out.run.route.agent).toBe("writer");
    expect(out.run.route.intent).toBe("cover_letter");
    expect(out.reply.text).toMatch(/Draft cover letter/i);
    expect(out.reply.text).toMatch(/Wattwagen Mobility/i);
    expect(out.reply.text).not.toMatch(HIJACK);
    expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
  });

  it.each([
    ["Write a cover letter for Wattwagen Mobility", "writer", "cover_letter"],
    ["write a cover letter for Wattwagen Mobility", "writer", "cover_letter"],
    ["cover letter for Wattwagen Mobility", "writer", "cover_letter"],
    ["Anschreiben für Wattwagen Mobility", "writer", "cover_letter"],
    ["Draft a recruiter reply for Wattwagen Mobility", "writer", "recruiter_reply"],
    ["write a follow-up email to Wattwagen Mobility", "followUp", "plan_for_company"],
    ["Follow up with Wattwagen Mobility", "followUp", "plan_for_company"],
    ["Write a cover letter for Bytewald Software", "writer", "cover_letter"],
    ["Write a cover letter for Kranich Delivery", "writer", "cover_letter"],
  ] as const)("after ranking, %s → %s/%s", async (text, agent, intent) => {
    const { c } = await afterRanking(ctx());
    const out = await runManager({ text }, c, AGENT_REGISTRY);
    expect(out.run.route.agent, text).toBe(agent);
    expect(out.run.route.intent, text).toBe(intent);
    expect(out.reply.text, text).not.toMatch(HIJACK);
    if (agent === "writer" && intent === "cover_letter") {
      expect(out.reply.text, text).toMatch(/Draft cover letter/i);
    }
  });

  it.each([
    "Wattwagen Mobility",
    "Bytewald Software",
    "Kranich Delivery",
    "Spreeblick Energy",
    "Nordstern Bank",
    "Havelberg Payments",
  ])("all-history ranking: cover letter for %s", async (company) => {
    const base = ctx();
    const review = await runManager({ text: "Review my rejections" }, base, AGENT_REGISTRY);
    const allChip =
      review.reply.rich?.kind === "choices"
        ? review.reply.rich.choices.find((x) => /all history|overall|gesamte/i.test(x.label) || /all history|overall/i.test(x.value))
        : undefined;
    const period = await runManager(
      { text: allChip?.value ?? "Review my rejections across all history" },
      withFocus(base, review),
      AGENT_REGISTRY,
    );
    const industry = await runManager(
      { text: "in which industry should i be focused?" },
      withFocus(base, period),
      AGENT_REGISTRY,
    );
    const out = await runManager(
      { text: `Write a cover letter for ${company}` },
      withFocus(base, industry),
      AGENT_REGISTRY,
    );
    expect(out.run.route.agent).toBe("writer");
    expect(out.run.route.intent).toBe("cover_letter");
    expect(out.reply.text).not.toMatch(HIJACK);
  });

  it.each(["Write a cover letter for Wattwagen Mobility", "Anschreiben für Wattwagen Mobility"])(
    "fresh chat still drafts: %s",
    async (text) => {
      const out = await runManager({ text }, ctx(), AGENT_REGISTRY);
      expect(out.run.route.agent).toBe("writer");
      expect(out.run.route.intent).toBe("cover_letter");
      expect(out.reply.text).toMatch(/Draft cover letter|Anschreiben|Wattwagen/i);
      expect(out.reply.text).not.toMatch(HIJACK);
    },
  );

  it("status of Wattwagen Mobility after ranking is not explain_last", async () => {
    const { c } = await afterRanking(ctx());
    const out = await runManager({ text: "what is the status of Wattwagen Mobility?" }, c, AGENT_REGISTRY);
    expect(out.run.route.intent).not.toBe("explain_last");
    expect(out.reply.text).not.toMatch(/^\*\*Mobility\*\*/);
    expect(out.reply.text).not.toMatch(/0 rejections of 1 application/i);
    expect(out.reply.text).not.toMatch(HIJACK);
  });

  it.each([
    "is it the field or just volume?",
    "so do you think software is not good field for me, or i just applied there the most?",
  ])("still explains the row: %s", async (phrase) => {
    const { c } = await afterRanking(ctx());
    const out = await runManager({ text: phrase }, c, AGENT_REGISTRY);
    expect(out.run.route.intent).toBe("explain_last");
  });

  it("and which positions? after industry ranking advises one position; Show all positions lists", async () => {
    const { c } = await afterRanking(ctx());
    const advice = await runManager({ text: "and which positions?" }, c, AGENT_REGISTRY);
    expect(advice.run.route.intent).toBe("general");
    expect(advice.reply.text).toMatch(/reached interview\/offer|position:/i);
    const list = await runManager({ text: "Show all positions" }, c, AGENT_REGISTRY);
    expect(list.run.route.intent).toBe("list_positions");
    expect(list.reply.text).toMatch(/position|Senior|Analyst|reached interview/i);
  });

  it("learning asks still go to Learning Coach after ranking", async () => {
    const { c } = await afterRanking(ctx());
    const out = await runManager({ text: "What should I learn next?" }, c, AGENT_REGISTRY);
    expect(out.run.agents).toContain("learningCoach");
    expect(out.reply.text).not.toMatch(HIJACK);
  });

  it("fresh chat CV improve does not ask ranking-or-review", async () => {
    const base = mockApp();
    const c = ctx({
      app: {
        ...base,
        // Decline cloud if the low-score path reaches the planner — must not show the old ranking clarify.
        approve: async () => false,
      } as SoarliContext,
    });
    const out = await runManager({ text: "What should I improve in my CV?" }, c, AGENT_REGISTRY);
    expect(out.reply.text).not.toMatch(/Do you mean the ranking or review above/i);
  });
});
