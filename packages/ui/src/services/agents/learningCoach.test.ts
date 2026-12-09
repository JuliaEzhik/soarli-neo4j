import {
  MemoryAgentStore,
  reportWeaknesses,
  skillId,
  type LearningFeedbackDoc,
  type LearningResourceDoc,
  type WeaknessDoc,
} from "@soarli/core";
import { describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { learningCoachAgent, type LearningCoachData } from "./specialists/learningCoach.ts";

function ctx(opts: { approve?: () => Promise<boolean> } = {}): AgentContext {
  return {
    app: {
      device: "unavailable",
      online: true,
      cfg: { researchModel: "gemini-test", cloudModel: "gemini-test" },
      profile: { cvText: "SQL Python dbt", prefs: { salaryFloor: 0, needsVisaSponsorship: false }, facts: null },
      runner: {
        text: async () => ({ text: "", where: "LOCAL" }),
        json: async () => ({ data: {}, where: "LOCAL" }),
        grounded: async () => ({
          text: "dbt Fundamentals",
          where: "CLOUD",
          renderedContent: "",
          sources: [{ uri: "https://learn.getdbt.com/courses/dbt-fundamentals", title: "dbt Fundamentals" }],
          queries: ["dbt free course"],
        }),
      },
      approve: opts.approve ?? (async () => true),
    } as unknown as SoarliContext,
    uid: "u1",
    jobs: [],
    applications: [],
    feeds: [],
    store: new MemoryAgentStore(),
    now: new Date("2026-12-09T12:00:00Z"),
  };
}

describe("Learning Coach specialist", () => {
  it("recommends verified resources for stored weaknesses and persists them", async () => {
    const c = ctx();
    await reportWeaknesses(c.store, c.uid, [
      { skillId: skillId("SQL"), label: "SQL", kind: "skill", agent: "jobScout", engine: "rules", ref: "cv1" },
      { skillId: skillId("Quantifying impact", "communication"), label: "Quantifying impact", kind: "communication", agent: "optimizer", engine: "rules", ref: "ev1" },
    ]);

    const out = await runManager({ text: "What should I learn next?", route: { agent: "learningCoach", intent: "recommend" } }, c, {
      learningCoach: learningCoachAgent,
    });
    expect(out.run.agents).toEqual(["manager", "learningCoach"]);
    const data = out.results[0].data as LearningCoachData;
    expect(data.resourceCount).toBeGreaterThan(0);
    expect(data.groups.some((g) => g.label === "SQL")).toBe(true);
    expect(data.groups.every((g) => g.resources.every((r) => r.url.startsWith("https://")))).toBe(true);
    expect(out.reply.text).toMatch(/http/);

    const saved = await c.store.list<LearningResourceDoc>("learningResources");
    expect(saved.length).toBe(data.resourceCount);
    expect(saved[0].source).toBe("learningCoach");
  });

  it("explains when nothing is stored yet", async () => {
    const c = ctx();
    const out = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    expect(out.results[0].ok).toBe(true);
    expect((out.results[0].data as LearningCoachData).resourceCount).toBe(0);
    expect(out.reply.text).toMatch(/Nothing to base this on yet|Top matches/i);
    expect(out.reply.text).not.toMatch(/No courses linked|local graph|Mira demo|\n---\n/);
    expect(await c.store.list<WeaknessDoc>("weaknesses")).toHaveLength(0);
  });

  it("one rejection plan is a single section without graph empty-state or ---", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Siemens (demo)",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "stage1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const out = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    expect(out.reply.text).toMatch(/What to learn next/);
    expect(out.reply.text).toMatch(/Observation · 1 application/);
    expect(out.reply.text).not.toMatch(/No courses linked|local graph|Mira|\n---\n|interviewCoach/);
    expect((out.reply.text.match(/^##?#?/gm) || []).length).toBeLessThanOrEqual(1);
    const data = out.results[0].data as LearningCoachData;
    expect(data.plan.items[0]?.level).toBe("observation");
    expect(data.patternGroups).toEqual([]);
    const chips = out.reply.rich?.kind === "choices" ? out.reply.rich.choices.map((x) => x.label) : [];
    expect(chips.filter((l) => l === "Show my top matches")).toHaveLength(1);
    expect(chips).toContain("Review my rejections");
    expect(chips).toContain("Open Siemens (demo)");
    expect(out.reply.text).toContain("Were these tips helpful?");
    expect(chips).toContain("Yes, helpful");
    expect(chips).toContain("Not really");
    expect(chips).toContain("Show me different ones");
    expect(out.runtime?.conversationFocus?.lastLearningPlanId).toBeTruthy();
    expect(out.runtime?.conversationFocus?.pendingLearningFeedback).toBe("rate");
  });

  it("does not ask for tip feedback when there are no resources", async () => {
    const c = ctx();
    const out = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    expect(out.reply.text).not.toContain("Were these tips helpful?");
    const chips = out.reply.rich?.kind === "choices" ? out.reply.rich.choices.map((x) => x.label) : [];
    expect(chips).not.toContain("Yes, helpful");
  });

  it("handles Yes, helpful via follow-up focus and does not ask again for that plan", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Siemens (demo)",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "stage1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const planId = first.runtime?.conversationFocus?.lastLearningPlanId;
    expect(planId).toBeTruthy();
    const rated = await runManager(
      { text: "Yes, helpful" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(rated.run.route).toMatchObject({ agent: "learningCoach", intent: "feedback", source: "context" });
    expect(rated.reply.text).toMatch(/Glad they helped|keep tips/i);
    expect(rated.runtime?.conversationFocus?.ratedLearningPlanIds).toContain(planId);
    expect(rated.runtime?.conversationFocus?.pendingLearningFeedback).toBeNull();
    const savedHelpful = await c.store.list<LearningFeedbackDoc>("learningFeedback");
    expect(savedHelpful).toHaveLength(1);
    expect(savedHelpful[0]).toMatchObject({ planId, rating: "helpful", source: "chip" });
    expect(rated.results[0].stored.some((s) => s.collection === "learningFeedback")).toBe(true);

    const again = await runManager(
      { text: "What should I learn next?" },
      { ...c, legacy: { runtime: rated.runtime!, recentMessages: [rated.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(again.reply.text).not.toContain("Were these tips helpful?");
  });

  it("Not really → reason chip stores not_helpful with reason; Skip stores without reason", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Siemens (demo)",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "stage1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const mid = await runManager(
      { text: "Not really" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(mid.reply.text).toMatch(/What was off/i);
    expect(await c.store.list<LearningFeedbackDoc>("learningFeedback")).toHaveLength(0);

    const done = await runManager(
      { text: "Too basic" },
      { ...c, legacy: { runtime: mid.runtime!, recentMessages: [mid.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(done.reply.text).toMatch(/more in-depth/i);
    const rows = await c.store.list<LearningFeedbackDoc>("learningFeedback");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rating: "not_helpful", reason: "too_basic", source: "chip" });
    expect(rows[0]!.resourceIds.length).toBeGreaterThan(0);
  });

  it("Skip after Not really stores not_helpful without reason", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Siemens (demo)",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "stage1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const mid = await runManager(
      { text: "Not really" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    const skipped = await runManager(
      { text: "Skip" },
      { ...c, legacy: { runtime: mid.runtime!, recentMessages: [mid.reply] } },
      { learningCoach: learningCoachAgent },
    );
    const rows = await c.store.list<LearningFeedbackDoc>("learningFeedback");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rating: "not_helpful", source: "chip" });
    expect(rows[0]!.reason).toBeUndefined();
    expect(skipped.reply.text).toMatch(/avoid repeating/i);
  });

  it("Wrong topic keeps observation level and offers rejection review", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Siemens (demo)",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("Tailoring to the job", "communication"),
        label: "Tailoring to the job",
        kind: "communication",
        agent: "interviewCoach",
        engine: "rules",
        ref: "stage1",
        evidence: {
          applicationId: "a1",
          company: "Siemens (demo)",
          stage: "CV screening",
          origin: "stage_template",
          at: 1,
        },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const levelBefore = (first.results[0].data as LearningCoachData).plan.items[0]?.level;
    expect(levelBefore).toBe("observation");
    const mid = await runManager(
      { text: "Not really" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    const wrong = await runManager(
      { text: "Wrong topic" },
      { ...c, legacy: { runtime: mid.runtime!, recentMessages: [mid.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(wrong.reply.text).toMatch(/CV screening rejection at Siemens \(demo\)|interview notes|Got it/i);
    expect(wrong.reply.rich?.kind === "choices" ? wrong.reply.rich.choices.map((x) => x.label) : []).toContain(
      "Review my rejections",
    );
    const again = await runManager(
      { text: "What should I learn next?" },
      { ...c, legacy: { runtime: wrong.runtime!, recentMessages: [wrong.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect((again.results[0].data as LearningCoachData).plan.items[0]?.level).toBe("observation");
  });

  it("Show me different ones returns another verified set without repeating excluded tips", async () => {
    const c = ctx();
    c.applications = [
      {
        id: "a1",
        company_name: "Acme",
        vacancy_title: "Analyst",
        status: "rejected",
        updated_at: "2026-12-01",
      } as never,
    ];
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("SQL"),
        label: "SQL",
        kind: "skill",
        agent: "interviewCoach",
        engine: "rules",
        ref: "n1",
        evidence: { applicationId: "a1", company: "Acme", origin: "your_notes", at: 1 },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const firstIds = (first.results[0].data as LearningCoachData).plan.uniqueResources.map((r) => r.resource.id);
    expect(firstIds.length).toBeGreaterThan(0);

    const diff = await runManager(
      { text: "Show me different ones" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(diff.run.route).toMatchObject({ agent: "learningCoach", intent: "feedback" });
    const nextIds = (diff.results[0].data as LearningCoachData).plan.uniqueResources.map((r) => r.resource.id);
    if (nextIds.length) {
      expect(nextIds.every((id) => !firstIds.includes(id))).toBe(true);
      expect(diff.reply.text).toMatch(/different tips|Were these tips helpful/i);
    } else {
      expect(diff.reply.text).toMatch(/I've shown all the tips I have/i);
    }
    const levels = (diff.results[0].data as LearningCoachData).plan.items.map((i) => i.level);
    const before = (first.results[0].data as LearningCoachData).plan.items.map((i) => i.level);
    expect(levels).toEqual(before);
  });

  it("offers Search online chip for the top gap and returns grounded links after approve", async () => {
    const c = ctx();
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("dbt"),
        label: "dbt",
        kind: "skill",
        agent: "jobScout",
        engine: "rules",
        ref: "cv1",
        evidence: {
          applicationId: "job_x",
          jobId: "job_x",
          company: "Acme",
          origin: "cv_analysis",
          at: 1,
        },
      },
    ]);
    const first = await runManager({ text: "What should I learn next?" }, c, { learningCoach: learningCoachAgent });
    const chips = first.reply.rich?.kind === "choices" ? first.reply.rich.choices.map((x) => x.label) : [];
    expect(chips.some((l) => /Search online for dbt/i.test(l))).toBe(true);

    const search = await runManager(
      { text: "Search online for dbt" },
      { ...c, legacy: { runtime: first.runtime!, recentMessages: [first.reply] } },
      { learningCoach: learningCoachAgent },
    );
    expect(search.run.route).toMatchObject({ agent: "learningCoach", intent: "search_online" });
    expect(search.reply.text).toMatch(/Online finds for \*\*dbt\*\*/);
    expect(search.reply.text).toMatch(/learn\.getdbt\.com/);
    expect(search.reply.text).toMatch(/Already on device/i);
  });

  it("keeps catalog tips when approve is declined for online search", async () => {
    const c = ctx({ approve: async () => false });
    await reportWeaknesses(c.store, c.uid, [
      {
        skillId: skillId("dbt"),
        label: "dbt",
        kind: "skill",
        agent: "jobScout",
        engine: "rules",
        ref: "cv1",
        evidence: { applicationId: "a1", company: "Acme", origin: "cv_analysis", at: 1 },
      },
    ]);
    const out = await runManager(
      { text: "Search online for dbt", route: { agent: "learningCoach", intent: "search_online", args: { gap: "dbt" } } },
      c,
      { learningCoach: learningCoachAgent },
    );
    expect(out.reply.text).toMatch(/Cloud declined|nothing was sent/i);
    expect(out.reply.text).toMatch(/on-device catalog/i);
    expect(out.results[0].where).toBe("LOCAL");
  });
});
