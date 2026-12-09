import {
  changeStatus,
  createApplication,
  MemoryAgentStore,
  upsertStep,
  type InterviewInsightDoc,
  type InterviewStep,
  type RejectionReasonDoc,
  type WeaknessDoc,
} from "@soarli/core";
import { describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { interviewCoachAgent, type CoachData } from "./specialists/interviewCoach.ts";

const NOTES = "Second round at Kranich. The intro went really well. I struggled with the SQL window functions question and rambled on the stakeholder story.";

function step(over: Partial<InterviewStep>): InterviewStep {
  return {
    id: "s1",
    title: "",
    short_name: "",
    description: "",
    with_people: "",
    scheduled_at: null,
    duration_minutes: null,
    meeting_url: "",
    status: "complete",
    notes: "",
    interview_notes: "",
    answer_wait_days: null,
    answer_expected_on: null,
    sort_order: 1,
    created_at: new Date().toISOString(),
    tasks: [],
    ...over,
  };
}

function setup() {
  const store = new MemoryAgentStore();
  const ctx: AgentContext = {
    app: { device: "unavailable", online: false } as unknown as SoarliContext,
    uid: "u1",
    jobs: [],
    applications: [{ ...createApplication({ company_name: "Kranich Delivery GmbH", vacancy_title: "Data Analyst" }), id: "a1" }],
    feeds: [],
    store,
    now: new Date("2026-12-09T10:00:00Z"),
  };
  return { ctx, store, registry: { interviewCoach: interviewCoachAgent } };
}

describe("Interview Coach specialist", () => {
  it("stores quoted insights linked to the application and reports weak spots as shared weaknesses", async () => {
    const { ctx, store, registry } = setup();
    const out = await runManager({ text: "Analyse my interview notes", route: { agent: "interviewCoach", intent: "analyze_notes", args: { text: NOTES, applicationId: "a1" } } }, ctx, registry);
    const data = out.results[0].data as CoachData;
    expect(data.insights.map((i) => [i.kind, i.skillId])).toEqual([
      ["went_well", null],
      ["weak_answer", "sk_sql"],
      ["weak_answer", "gap_concise-answers"],
    ]);
    const stored = await store.list<InterviewInsightDoc>("interviewInsights");
    expect(stored.every((d) => d.applicationId === "a1" && d.companyId === "co_kranich-delivery" && NOTES.includes(d.evidence))).toBe(true);
    const weak = await store.get<WeaknessDoc>("weaknesses", "sk_sql");
    expect(weak?.reportedBy).toEqual({ interviewCoach: 1 });
    // The run log never keeps the pasted notes.
    expect(JSON.stringify(await store.list("agentRuns"))).not.toContain("window functions");
  });

  it("pasted rejection: Tracker first, then the Coach logs the reason (Manager-planned)", async () => {
    const { ctx, store } = setup();
    const tracker = { meta: { id: "tracker", label: "Tracker", description: "", intents: ["legacy"] }, run: async () => ({ agent: "tracker", intent: "legacy", ok: true, text: "Marked rejected.", data: null, engine: "rules", where: "LOCAL", stored: [] }) } as never;
    const mail = "Dear Julia,\nthank you for your interest in the Data Analyst role at Kranich Delivery GmbH. Unfortunately we have decided not to move forward. We were looking for someone with more hands-on experience with dbt.\nBest regards,\nAnna";
    const out = await runManager({ text: mail }, ctx, { tracker, interviewCoach: interviewCoachAgent });
    expect(out.run.agents).toEqual(["manager", "tracker", "interviewCoach"]);
    const reasons = await store.list<RejectionReasonDoc>("rejectionReasons");
    expect(reasons[0]).toMatchObject({ reason: "skill_gap", skillId: "sk_dbt", applicationId: "a1" });
  });

  it("patterns aggregate across stored notes", async () => {
    const { ctx, registry } = setup();
    for (const t of [NOTES, "Call with Wattwagen. I struggled with SQL joins again and forgot the syntax for CTEs."]) {
      await runManager({ text: "Analyse", route: { agent: "interviewCoach", intent: "analyze_notes", args: { text: t } } }, ctx, registry);
    }
    const out = await runManager({ text: "What patterns do you see in my interview notes?" }, ctx, registry);
    const p = (out.results[0].data as CoachData).patterns!;
    expect(p.notes).toBe(2);
    expect(p.weak[0]).toMatchObject({ key: "sk_sql", count: 2 });
  });

  it("from_application: technical rejection uses step interview notes", async () => {
    const { ctx, registry } = setup();
    let app = ctx.applications[0];
    app = changeStatus(app, "interviewing");
    app = upsertStep(
      app,
      step({
        short_name: "Technical",
        title: "SQL live coding",
        interview_notes: "I struggled with SQL window functions and had no concrete metric in my pipeline story.",
        status: "failed",
      }),
    );
    app = changeStatus(app, "rejected");
    ctx.applications = [app];
    const out = await runManager(
      { text: "Learn from this rejection", route: { agent: "interviewCoach", intent: "from_application", args: { applicationId: "a1" } } },
      ctx,
      registry,
    );
    const data = out.results[0].data as CoachData;
    expect(data.stage).toBe("technical");
    expect(data.advice?.headline).toMatch(/technical/i);
    expect(data.noteChunks?.some((c) => c.source === "step_interview")).toBe(true);
    expect(out.reply.text).toMatch(/window functions|technical|SQL/i);
  });
});
