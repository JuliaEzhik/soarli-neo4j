/**
 * Phase 7 — chat-level scope, routing and wording with the real AGENT_REGISTRY.
 * No network; approve() must never run for job-history answers.
 */
import {
  MemoryAgentStore,
  buildMiraApplications,
  changeStatus,
  createApplication,
  migrateApplicationNotes,
  reportWeaknesses,
  skillId,
  type Application,
} from "@soarli/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { AGENT_REGISTRY } from "./registry.ts";

const NOW_DEC9 = new Date("2026-12-09T12:00:00Z");
const NOW_DEC10 = new Date("2026-12-10T12:00:00Z");
const NOW_DEC16 = new Date("2026-12-16T12:00:00Z");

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

const FORBIDDEN = [
  /ats_screening/,
  /cv_screen/,
  /For [A-Za-z][^:]{0,40}:/,
  /```json/,
  /\([^)]*\([^)]*\)/,
  /\*\*airflow\*\*/i,
  /\bMira\b/,
  /local graph/i,
  /won't substitute unrelated CV tips/i,
  /Nothing repeats enough yet/i,
];

function assertClean(text: string, label: string) {
  for (const re of FORBIDDEN) {
    expect(text, `${label} must not match ${re}`).not.toMatch(re);
  }
  expect(text, label).not.toMatch(/No problem — I did not send anything to the cloud/i);
}

function rejectApp(input: {
  id: string;
  company: string;
  title: string;
  applied: string;
  rejected?: string;
  jobId?: string;
  notes?: string;
  job_description?: string;
}): Application {
  const base = {
    ...createApplication({
      company_name: input.company,
      vacancy_title: input.title,
      applied_on: input.applied,
      jobId: input.jobId ?? `job_${input.id}`,
      job_description: input.job_description ?? `${input.title} analytics at ${input.company}`,
      now: NOW_DEC9,
    }),
    id: input.id,
    notes: input.notes ?? "",
  };
  return changeStatus(base, "rejected", {
    date: input.rejected ?? input.applied,
    now: NOW_DEC9,
    result: "fail",
  });
}

/** Fixture matching the Phase 7 QA harness shape. */
function buildApps(): Application[] {
  const outside = [
    "2026-09-02",
    "2026-09-05",
    "2026-09-10",
    "2026-09-14",
    "2026-09-20",
    "2026-10-01",
    "2026-10-05",
    "2026-10-08",
    "2026-11-01",
    "2026-11-06",
  ];
  const inside = [
    "2026-11-11",
    "2026-11-13",
    "2026-11-15",
    "2026-11-18",
    "2026-11-20",
    "2026-11-22",
    "2026-11-25",
    "2026-11-27",
    "2026-11-29",
    "2026-12-01",
  ];
  const companies = [
    "Spree Analytics",
    "Elbe Insights",
    "Nordstern Bank",
    "Rhine Pay",
    "Bytewald Software",
    "Looker Labs",
    "Grünstrom Energy",
    "Fleetwise Mobility",
    "ParcelFox Logistics",
    "Wattwagen Mobility",
  ];
  const apps: Application[] = [];
  outside.forEach((applied, i) => {
    apps.push(
      rejectApp({
        id: `da_out_${i + 1}`,
        company: companies[i]!,
        title: `Data Analyst — ${companies[i]}`,
        applied,
      }),
    );
  });
  inside.forEach((applied, i) => {
    apps.push(
      rejectApp({
        id: `da_in_${i + 1}`,
        company: companies[i]!,
        title: `Analytics Engineer — ${companies[i]}`,
        applied,
      }),
    );
  });
  apps.push(
    rejectApp({
      id: "bosch1",
      company: "Bosch",
      title: "Product Owner",
      applied: "2026-11-19",
      job_description: "Product Owner industrial IoT",
    }),
  );
  apps.push(
    rejectApp({
      id: "siemens1",
      company: "Siemens",
      title: "Product Manager",
      applied: "2026-12-05",
      notes: "I just applied for a Product Manager position at Siemens.",
      job_description: "Industrial product management",
    }),
  );
  apps.push({
    ...createApplication({
      company_name: "Allianz",
      vacancy_title: "Data Analyst",
      applied_on: "2026-12-07",
      status: "applied",
      jobId: "job_allianz1",
      job_description: "Insurance analytics",
      now: NOW_DEC9,
    }),
    id: "allianz1",
  });
  return apps;
}

/** Job Scout–style evidence: applicationId is the job id (legacy). */
async function seedWeaknesses(store: MemoryAgentStore, apps: Application[]) {
  const byId = new Map(apps.map((a) => [a.id, a]));
  // dbt on 9 D&A apps: 5 in-month + 4 outside
  const dbtAppIds = [
    "da_in_1",
    "da_in_2",
    "da_in_3",
    "da_in_4",
    "da_in_5",
    "da_out_1",
    "da_out_2",
    "da_out_3",
    "da_out_4",
  ];
  const airflowAppIds = ["da_out_5", "da_out_6", "da_in_6", "da_in_7"];

  const reports = [
    ...dbtAppIds.map((id, i) => {
      const a = byId.get(id)!;
      const jobId = a.jobId!;
      return {
        skillId: skillId("dbt"),
        label: "dbt",
        kind: "skill" as const,
        agent: "jobScout" as const,
        engine: "rules" as const,
        ref: `cvw_dbt_${i}`,
        evidence: {
          applicationId: jobId,
          jobId,
          company: a.company_name,
          origin: "cv_analysis" as const,
          at: NOW_DEC9.getTime() + i,
        },
      };
    }),
    ...airflowAppIds.map((id, i) => {
      const a = byId.get(id)!;
      const jobId = a.jobId!;
      return {
        skillId: skillId("Airflow"),
        label: "Airflow",
        kind: "skill" as const,
        agent: "jobScout" as const,
        engine: "rules" as const,
        ref: `cvw_air_${i}`,
        evidence: {
          applicationId: jobId,
          jobId,
          company: a.company_name,
          origin: "cv_analysis" as const,
          at: NOW_DEC9.getTime() + 100 + i,
        },
      };
    }),
    {
      skillId: skillId("Tailoring to the job", "communication"),
      label: "Tailoring to the job",
      kind: "communication" as const,
      agent: "interviewCoach" as const,
      engine: "rules" as const,
      ref: "stage_siemens_tailor",
      evidence: {
        applicationId: "siemens1",
        company: "Siemens",
        stage: "CV screening",
        origin: "stage_template" as const,
        at: NOW_DEC9.getTime(),
      },
    },
    {
      skillId: skillId("Quantifying impact", "communication"),
      label: "Quantifying impact",
      kind: "communication" as const,
      agent: "interviewCoach" as const,
      engine: "rules" as const,
      ref: "stage_siemens_quant",
      evidence: {
        applicationId: "siemens1",
        company: "Siemens",
        stage: "CV screening",
        origin: "stage_template" as const,
        at: NOW_DEC9.getTime(),
      },
    },
  ];
  await reportWeaknesses(store, "u1", reports, NOW_DEC9.getTime());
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
        throw new Error("cloud text must not run in chatScope.e2e");
      },
    },
    profile: {
      cvText: "SQL Python dbt Airflow product analytics",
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
    jobs: [],
    applications: [],
    feeds: [],
    store: new MemoryAgentStore(),
    now: NOW_DEC9,
    legacy: { runtime: { ...RUNTIME }, recentMessages: [] },
    ...over,
  };
}

async function primedCtx(now = NOW_DEC9): Promise<AgentContext> {
  const store = new MemoryAgentStore();
  const applications = buildApps();
  await seedWeaknesses(store, applications);
  return ctx({ store, applications, now });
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

describe("chatScope.e2e (Phase 7)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", () => {
      throw new Error("fetch blocked in chatScope.e2e");
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([0, 3])("tests an industry hypothesis against the reviewed cohort (%i open Software applications)", async softOpen => {
    const industries = ["Software", "Software", "Health", "Logistics", "FinTech",
      ...Array<string>(softOpen).fill("Software"), ...Array<string>(4 - softOpen).fill("Health")];
    const applications = industries.map((industry, i) => {
      const a = { ...createApplication({ company_name: `Company ${i}`, vacancy_title: "Data Analyst",
        job_description: industry, applied_on: "2026-12-03", status: "applied", now: NOW_DEC9 }), id: `app_${i}` };
      return i < 5 ? changeStatus(a, "rejected", { now: NOW_DEC9 }) : a;
    });
    const c = ctx({ applications: [...applications, rejectApp({
      company: "Older Software", title: "Data Analyst", applied: "2026-09-01", id: "outside",
    })] });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const follow = await runManager({ text: "what you think could my rejections be because of the industry i applying?" }, withFocus(c, review));
    expect(follow.run.route.intent).toBe("analyze_review");
    expect(follow.reply.text).toContain("5 of 9 (56%)");
    expect(follow.reply.text).toContain(softOpen ? "2 of 5 (40%)" : "2 of 2 (100%)");
    expect(follow.reply.text).toContain(softOpen ? "no higher in Software" : "higher in Software");
    expect(follow.reply.text).toContain("Possible pattern · 2 of 5");
    expect(follow.reply.text).toContain("Pattern · 5 of 5");
    expect(follow.reply.text).toContain("4 applications are still open");
    expect(follow.reply.text).not.toContain("Clearest themes");
  });

  it("routes focused-on positions after a review instead of replaying it", async () => {
    const make = (id: string, day: string, title: string) => ({
      ...createApplication({ company_name: "Acme", vacancy_title: title, job_description: "Software",
        applied_on: day, status: "applied", now: NOW_DEC9 }), id,
    });
    const c = ctx({ applications: [
      changeStatus(make("hit", "2026-12-02", "Data Analyst"), "interviewing", { now: NOW_DEC9 }),
      make("pending", "2026-12-02", "Product Manager"),
      rejectApp({ id: "rej", company: "Acme", title: "Data Analyst", applied: "2026-12-03", job_description: "Software" }),
    ] });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const out = await runManager({ text: "which positions i should be more focused on?" }, withFocus(c, review));
    expect(out.runtime?.conversationFocus?.lastGraphKind).toBe("whereToFocus");
    expect(out.reply.text).toMatch(/Data Analyst|interview|offer/i);
    expect(out.reply.text).not.toMatch(/What the rejections show|Clearest themes/);
  });

  it.each([false, true])("recommends actual positions from the reviewed period (graph: %s)", async linked => {
    const make = (id: string, day: string, title: string) => ({
      ...createApplication({ company_name: "Acme", vacancy_title: title, job_description: "Software",
        applied_on: day, status: "applied", now: NOW_DEC9 }), id,
    });
    const c = ctx({ applications: [
      changeStatus(make("hit", "2026-12-02", "Data Analyst"), "interviewing", { now: NOW_DEC9 }),
      make("pending", "2026-12-02", "Data Analyst"),
      changeStatus(make("older", "2026-09-01", "Product Designer"), "offer", { now: NOW_DEC9 }),
    ] });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const follow = withFocus(c, review);
    if (linked) follow.graph = { run: vi.fn(async () => ({ rows: ["hit", "pending"].map(applicationId => ({
      applicationId, industries: ["Energy"], roles: ["Data & Analytics"],
    })), columns: [], stats: {} })) };
    const out = await runManager({ text: "so which industry and positions i can be more focus on" }, follow);
    expect(out.runtime?.conversationFocus?.lastGraphKind).toBe("whereToFocus");
    expect(out.reply.text).toContain(linked ? "Energy" : "Software");
    expect(out.reply.text).toContain("position: Data Analyst");
    expect(out.reply.text).toContain("Last 30 days · 1 of 2");
    expect(out.reply.text).toContain("One result is a lead to test");
    expect(out.reply.text).not.toMatch(/Product Designer|What the rejections show/);
    const wider = await runManager({ text: "Which industries and roles should I target across all history?" }, withFocus(follow, out));
    expect(wider.reply.text).toContain("Product Designer");
    expect(wider.reply.text).toContain("All history · 2 of 3");
  });

  it.each([false, true])("ranks industries by outcomes instead of replaying the review (saved fit: %s)", async saved => {
    const applications = ["Software", "Energy", "Energy", "Logistics"].map((industry, i) => ({
      ...createApplication({ company_name: "Acme", vacancy_title: i === 1 ? "Analyst" : "Designer",
        applied_on: i === 3 ? "2026-09-01" : "2026-12-03", job_description: industry,
        status: i === 0 ? "interviewing" : "rejected", now: NOW_DEC9,
        card: saved ? { jobId: `${i}`, sourceId: "", title: "", url: "", company: "", location: "",
          postedLabel: "", summary: "", missing: "", cvTip: "", hrContact: null, linkedinMessage: "",
          matchScore: [64, 80, 90, 99][i]!, hasFit: true, matchBy: "LOCAL", applyUrl: "" } : null,
      }), id: `app_${i}`,
    }));
    const c = ctx({ applications });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const answer = await runManager({ text: "what is the strongest match for me industry wise?" }, withFocus(c, review));
    expect(answer.runtime?.conversationFocus?.lastGraphKind).toBe("whereToFocus");
    expect(answer.runtime?.conversationFocus?.lastAnswer?.kind).toBe("industryFocus");
    expect(answer.reply.text).toContain("Last 30 days · 3 applications");
    expect(answer.reply.text).toMatch(/Best lead from the last 30 days: \*\*Software\*\*/);
    expect(answer.reply.text).toMatch(/1 of 1 application reached an interview/);
    expect(answer.reply.text).toMatch(/1 sent: 1 open · 1 reached an interview/);
    expect(answer.reply.text).toContain("Energy");
    expect(answer.reply.text).not.toMatch(/Too early to pick|What the rejections show|position:/);
    if (saved) expect(answer.reply.text).toMatch(/saved CV-to-posting fit is highest for Energy \(85%/);
    else expect(answer.reply.text).not.toMatch(/85%|2 of 2 scored/);
  });

  it.each([false, true])("answers improvement follow-ups inside the displayed industry list (chip: %s)", async chip => {
    const make = (industry: string, i: number, applied = "2026-12-02") => rejectApp({
      id: `app_${i}`, company: `Company ${i}`, title: "Data Analyst", job_description: industry, applied,
    });
    const c = ctx({ applications: [make("Software", 1), make("Software", 2),
      ...[3,4].map(i => ({ ...make("Software", i), status: "applied" as const })),
      make("FinTech", 5), make("Software", 6, "2026-09-01")] });
    const table = await runManager({ text: "which industries reject me most in the last 30 days?" }, c);
    const list = await runManager({ text: "Show Software applications" }, withFocus(c, table));
    expect(list.reply.text).toContain("Software** (4)");
    expect(list.runtime?.conversationFocus?.lastScope?.applicationIds).toEqual(["app_1","app_2","app_3","app_4"]);
    const follow = withFocus(c, list);
    if (chip) follow.graph = { run: vi.fn(async () => ({ rows: [1,2].map(i => ({
      applicationId: `app_${i}`, gaps: ["SQL", "SQL"],
    })), columns: [], stats: {} })) };
    const choice = list.reply.rich?.kind === "choices" && list.reply.rich.choices.find(c => c.label === "What should I improve?");
    expect(choice).toBeTruthy();
    const answer = await runManager({ text: chip && choice ? choice.value : "what should i improve?" }, follow);
    expect(answer.run.route.intent).toBe("improve_applications");
    expect(answer.reply.text).toMatch(chip ? /start with \*\*sql/i : /matching achievement near the top of your CV/);
    expect(answer.reply.text).toContain("Possible pattern · 2 of 2 rejections");
    expect(answer.reply.text).toContain("Last 30 days · 2 rejections in 4 Software applications");
    expect(answer.reply.text).not.toMatch(/FinTech|where your applications land|Overall:/i);
  });

  it("does not recommend a target from rejections alone", async () => {
    const c = ctx({ applications: [rejectApp({ id: "no", company: "Software", title: "Analyst", applied: "2026-12-02" })] });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const out = await runManager({ text: "which roles should I target last week?" }, withFocus(c, review));
    expect(out.reply.text).toContain("Last week");
    expect(out.reply.text).toContain("wouldn’t narrow your search");
  });

  it("uses linked industries and skill gaps without dropping applications missing from the mirror", async () => {
    const applications = [
      rejectApp({ id: "linked", company: "Acme", title: "Analyst", applied: "2026-12-04" }),
      rejectApp({ id: "tracker", company: "Other Bank", title: "Analyst", applied: "2026-12-04" }),
    ];
    const c = ctx({ applications });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const run = vi.fn(async () => ({ rows: [{ applicationId: "linked", industries: ["Energy"],
      roles: ["Data & Analytics"], gaps: ["dbt"] }], columns: [], stats: {} }));
    const follow = withFocus(c, review);
    follow.graph = { run };
    const industry = await runManager({ text: "Could Energy be the reason?" }, follow);
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ name: "query.reviewFactors",
      params: { userId: "u1", applicationIds: ["linked", "tracker"] } }));
    expect(industry.reply.text).toContain("In **Energy**, 1 of 1 (100%)");
    expect(industry.reply.text).toContain("other known industries");
    const skill = await runManager({ text: "Was it because of dbt?" }, withFocus(follow, industry));
    expect(skill.reply.text).toMatch(/dbt was recorded as a gap in 1/i);
  });

  it("1. Last 30 days learn: dbt Pattern · 5, Data & Analytics · 10 of 12", async () => {
    const c = await primedCtx();
    const month = await runManager({ text: "Review my rejections for Last 30 days" }, c, AGENT_REGISTRY);
    assertClean(month.reply.text, "month review");
    expect(month.reply.text).toMatch(/\*\*Last 30 days\*\*/);
    expect(month.reply.text).toMatch(/12 /);

    const learn = await runManager(
      { text: "What should I learn next? (Last 30 days)" },
      withFocus(c, month),
      AGENT_REGISTRY,
    );
    assertClean(learn.reply.text, "month learn");
    expect(learn.reply.text).toMatch(/12 rejection/i);
    expect(learn.reply.text).toMatch(/the last 30 days/i);
    expect(learn.reply.text).toMatch(/dbt/i);
    expect(learn.reply.text).toMatch(/Pattern · 5/);
    expect(learn.reply.text).toMatch(/Data & Analytics.*Pattern · 10 of 12/s);
    expect(learn.reply.text).not.toMatch(/ats_screening|Nothing repeats|won't substitute/i);
    expect(learn.runtime?.conversationFocus?.lastScope?.period).toBe("last 30 days");
  });

  it("2. Last week learn: Siemens only, one data point once, widen chips", async () => {
    const c = await primedCtx();
    const week = await runManager({ text: "Review my rejections for Last week" }, c, AGENT_REGISTRY);
    assertClean(week.reply.text, "week review");
    expect(week.reply.text).toMatch(/Siemens/);
    expect(week.reply.text).not.toMatch(/\bdbt\b|\bAirflow\b/i);

    const learn = await runManager(
      { text: "What should I learn next? (Last week)" },
      withFocus(c, week),
      AGENT_REGISTRY,
    );
    assertClean(learn.reply.text, "week learn");
    expect(learn.reply.text).toMatch(/one data point/i);
    expect((learn.reply.text.match(/one data point/gi) ?? []).length).toBe(1);
    expect(learn.reply.text).toMatch(/Siemens/i);
    expect(learn.reply.text).not.toMatch(/\bdbt\b|\bAirflow\b/i);
    const chips =
      learn.reply.rich?.kind === "choices" ? learn.reply.rich.choices.map((x) => x.label) : [];
    expect(chips).toContain("Use all history");
    expect(chips.some((l) => /Stay with last week/i.test(l))).toBe(true);
  });

  it("3. Empty week (16 Dec) learn: no tips, no one data point, no dbt", async () => {
    const c = await primedCtx(NOW_DEC16);
    const week = await runManager({ text: "Review my rejections for Last week" }, c, AGENT_REGISTRY);
    const learn = await runManager(
      { text: "What should I learn next? (Last week)" },
      withFocus(c, week),
      AGENT_REGISTRY,
    );
    assertClean(learn.reply.text, "empty week learn");
    expect(learn.reply.text).toMatch(/no rejections/i);
    expect(learn.reply.text).not.toMatch(/one data point/i);
    expect(learn.reply.text).not.toMatch(/\bdbt\b/i);
    expect(learn.reply.text).not.toMatch(/Focus first|Start here|http/i);
  });

  it("4. Period follow-ups after Last week review stay local", async () => {
    const c = await primedCtx();
    const week = await runManager({ text: "Review my rejections for Last week" }, c, AGENT_REGISTRY);
    expect(week.runtime?.conversationFocus?.lastPeriod).toBe("last week");

    for (const phrase of ["and for the month?", "and this month?", "und im letzten Monat?"]) {
      const out = await runManager({ text: phrase }, withFocus(c, week), AGENT_REGISTRY);
      assertClean(out.reply.text, phrase);
      expect(out.reply.text, phrase).toMatch(/\*\*Last 30 days\*\*/);
      expect(out.runtime?.conversationFocus?.lastPeriod, phrase).toBe("last 30 days");
      expect(out.run.steps.every((s) => s.where !== "CLOUD"), phrase).toBe(true);
    }

    const overall = await runManager({ text: "and overall?" }, withFocus(c, week), AGENT_REGISTRY);
    assertClean(overall.reply.text, "and overall?");
    expect(overall.reply.text).toMatch(/\*\*All history\*\*/);
    expect(overall.runtime?.conversationFocus?.lastPeriod).toBe("all history");
    expect(overall.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
  });

  it("5. Phase 4 routing rows: right agent, no cloud", async () => {
    const c = await primedCtx();
    const cases: Array<{ text: string; expectAgent?: string; expectText?: RegExp; notText?: RegExp }> = [
      { text: "what was the problem this week?", expectText: /\*\*Last week\*\*/ },
      { text: "what was the problem this month?", expectText: /\*\*Last 30 days\*\*/ },
      { text: "what went wrong with my applications last week?", expectText: /\*\*Last week\*\*/ },
      { text: "Was war diese Woche das Problem?", expectText: /\*\*Last week\*\*/ },
      { text: "Woran lag es diesen Monat?", expectText: /\*\*Last 30 days\*\*/ },
      { text: "Analysiere meine Absagen der letzten Woche", expectText: /\*\*Last week\*\*/ },
      { text: "what should I learn from last week?", expectAgent: "learningCoach", expectText: /one data point|Siemens|What to learn next/i },
      { text: "tips for this month", expectAgent: "learningCoach", expectText: /dbt|What to learn next|last 30 days/i },
      { text: "was soll ich als nächstes lernen?", expectAgent: "learningCoach" },
      { text: "what skills would help me most right now", expectAgent: "learningCoach" },
      { text: "Welche Skills fehlen mir?", expectAgent: "learningCoach" },
      { text: "What went wrong at Siemens?", expectAgent: "interviewCoach", expectText: /Siemens/i },
      { text: "Show me everything connected to Siemens", expectText: /Siemens/i, notText: /```json/ },
    ];

    for (const row of cases) {
      let out: Awaited<ReturnType<typeof runManager>>;
      try {
        out = await runManager({ text: row.text }, c, AGENT_REGISTRY);
      } catch (e) {
        throw new Error(`failed on: ${row.text}\n${e instanceof Error ? e.stack : e}`);
      }
      assertClean(out.reply.text, row.text);
      expect(out.run.steps.every((s) => s.where !== "CLOUD"), row.text).toBe(true);
      if (row.expectAgent) {
        expect(out.run.agents, row.text).toContain(row.expectAgent);
      }
      if (row.expectText) expect(out.reply.text, row.text).toMatch(row.expectText);
      if (row.notText) expect(out.reply.text, row.text).not.toMatch(row.notText);
    }
  });

  it("6. Note migration: rich notes kept; Siemens create-command cleared; review says No notes saved", async () => {
    const rich = [
      "I applied for the Product Manager role at Siemens through a referral; the recruiter said they wanted more B2B experience.",
      "Just applied at Siemens via Anna (referral). Follow up with her on Friday.",
    ];
    for (const note of rich) {
      const app = {
        ...createApplication({
          company_name: "Siemens",
          vacancy_title: "Product Manager",
          status: "rejected",
          now: NOW_DEC9,
        }),
        id: "siemens_rich",
        notes: note,
      };
      expect(migrateApplicationNotes(app).notes).toBe(note);
    }

    const c = await primedCtx();
    const siemens = c.applications.find((a) => a.id === "siemens1")!;
    expect(migrateApplicationNotes(siemens).notes).toBe("");

    const week = await runManager({ text: "Review my rejections for Last week" }, c, AGENT_REGISTRY);
    expect(week.reply.text).toMatch(/No notes saved/i);
    expect(week.reply.text).not.toMatch(/Notes say:.*just applied/i);
  });

  it("7. Forbidden strings never appear on review or learn answers", async () => {
    const c = await primedCtx();
    const answers: string[] = [];
    for (const text of [
      "Review my rejections for All history",
      "Review my rejections for Last 30 days",
      "Review my rejections for Last week",
      "What should I learn next?",
      "What should I learn next? (Last 30 days)",
      "What should I learn next? (Last week)",
      "Show me everything connected to Siemens",
      "What went wrong at Siemens?",
    ]) {
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      answers.push(out.reply.text);
      assertClean(out.reply.text, text);
    }
    const joined = answers.join("\n");
    expect(joined).not.toMatch(/\*\*airflow\*\*/i);
    expect(joined).not.toMatch(/\bDBT\b/);
    expect(joined).not.toMatch(/Rejected right after apply/i);
    expect(joined).not.toMatch(/\bATS\b/);
    expect(joined).not.toMatch(/firebasevertexai|API key/i);
  });

  it("8. Period words in normal messages do not re-run Last week review", async () => {
    const { emptyFocus, resolveFollowUp } = await import("@soarli/core");
    const focus = {
      ...emptyFocus(),
      lastAgent: "manager" as const,
      lastIntent: "general",
      lastGraphKind: "whatWentWrong" as const,
      lastPeriod: "last week" as const,
      lastTurnAt: Date.now(),
      turnsSinceFocus: 1,
    };
    for (const phrase of [
      "my Siemens interview moved to next month",
      "Ist alles gut?",
      "what should I focus on this month?",
    ]) {
      expect(resolveFollowUp(phrase, focus, { companies: ["Siemens"] }), phrase).toBeNull();
    }
    // After a review, “everything I applied to” is a tracker list — never a create.
    expect(resolveFollowUp("show me everything I applied to", focus, { companies: ["Siemens"] })?.decision.agent).toBe(
      "tracker",
    );
    // Real elliptical switches still work after a Last week review.
    expect(resolveFollowUp("and this month?", focus, { companies: ["Siemens"] })?.decision.args.period).toBe(
      "last 30 days",
    );
  });

  it("9. Industry breakdown follow-ups stay local with application vs rejection counts", async () => {
    const c = await primedCtx();
    // Seed open Software apps so Software has more applications than rejections.
    const { createApplication } = await import("@soarli/core");
    c.applications = [
      ...c.applications,
      {
        ...createApplication({
          company_name: "Cloudspan Software",
          vacancy_title: "Data Analyst",
          applied_on: "2026-11-12",
          status: "applied",
          jobId: "job_soft_open1",
          job_description: "Software SaaS analytics platform",
          now: NOW_DEC9,
        }),
        id: "soft_open1",
      },
      {
        ...createApplication({
          company_name: "Devtools Cloud",
          vacancy_title: "Analytics Engineer",
          applied_on: "2026-11-14",
          status: "applied",
          jobId: "job_soft_open2",
          job_description: "cloud software platform SQL",
          now: NOW_DEC9,
        }),
        id: "soft_open2",
      },
    ];
    // Unknown industry: names/descriptions must not hit inferIndustry keywords.
    const { changeStatus } = await import("@soarli/core");
    c.applications.push(
      changeStatus(
        {
          ...createApplication({
            company_name: "Auto1",
            vacancy_title: "Data Analyst",
            applied_on: "2026-10-02",
            jobId: "job_unk1",
            job_description: "reporting and dashboards",
            now: NOW_DEC9,
          }),
          id: "unk_auto1",
        },
        "rejected",
        { date: "2026-10-02", now: NOW_DEC9, result: "fail" },
      ),
      changeStatus(
        {
          ...createApplication({
            company_name: "Wolt",
            vacancy_title: "Data Analyst",
            applied_on: "2026-10-03",
            jobId: "job_unk2",
            job_description: "reporting and dashboards",
            now: NOW_DEC9,
          }),
          id: "unk_wolt",
        },
        "rejected",
        { date: "2026-10-03", now: NOW_DEC9, result: "fail" },
      ),
    );

    const first = await runManager({ text: "which industries reject me most" }, c, AGENT_REGISTRY);
    expect(first.reply.text).toMatch(/Overall:|Software|FinTech/i);
    expect(first.reply.text).toMatch(/rejection/i);
    expect(first.runtime?.conversationFocus?.lastAnswer?.kind).toBe("rejectionsByIndustry");
    expect(first.runtime?.pendingIncompleteCreate).toBeNull();
    c.legacy = { runtime: first.runtime!, recentMessages: [first.reply] };

    const forbidden = [/I need both company and role/i, /Got the company \(/i, /No problem — I did not send anything to the cloud/i];

    const followUps: Array<{ text: string; must: RegExp }> = [
      {
        text: "so do you think software is not good field for me, or i just applied there the most?",
        must: /Software|volume|overall|application/i,
      },
      { text: "is FinTech better for me?", must: /FinTech/i },
      { text: "did I apply mostly to software?", must: /Software|application/i },
      { text: "why is unknown industry there?", must: /Auto1|Wolt|guess|industry/i },
      { text: "what about logistics?", must: /Logistics/i },
      { text: "and energy?", must: /Energy|too few/i },
      { text: "so is it the field or just volume?", must: /volume|overall|Software/i },
      {
        text: "heißt das, Software passt nicht zu mir?",
        must: /Software|Volumen|Gesamt|Bewerbung/i,
      },
      { text: "which industry should I focus on then?", must: /interview|focus|industry/i },
      {
        text: "I mean the industry breakdown you just showed",
        must: /Overall:|Software|rejection/i,
      },
    ];

    for (const { text, must } of followUps) {
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.runtime?.pendingIncompleteCreate, text).toBeNull();
      expect(out.reply.text, text).toMatch(must);
      for (const re of forbidden) {
        expect(out.reply.text, `${text} must not match ${re}`).not.toMatch(re);
      }
      if (out.runtime) c.legacy = { runtime: out.runtime, recentMessages: [...(c.legacy?.recentMessages ?? []), out.reply] };
    }
  });

  it("ranks industries by outcomes after a 30-day review (Mira + Siemens)", async () => {
    const siemens = changeStatus(
      {
        ...createApplication({
          company_name: "Siemens",
          vacancy_title: "Product Manager",
          applied_on: "2026-12-05",
          job_description: "Product Manager role at Siemens AG",
          status: "applied",
          now: NOW_DEC10,
        }),
        id: "siemens_pm",
      },
      "rejected",
      { date: "2026-12-08", now: NOW_DEC10, result: "fail" },
    );
    const c = ctx({ applications: [...buildMiraApplications(), siemens], now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const industry = await runManager({ text: "which industry i should be focused?" }, withFocus(c, review));
    expect(industry.runtime?.conversationFocus?.lastAnswer?.kind).toBe("industryFocus");
    expect(industry.reply.text).toMatch(/Best lead from the last 30 days: \*\*Software\*\*/i);
    expect(industry.reply.text).toMatch(/All history gives a stronger signal: \*\*Logistics\*\*/i);
    expect(industry.reply.text).toMatch(/Software|FinTech|Logistics|Mobility|Industry not known/i);
    expect(industry.reply.text).toMatch(/\d+ sent:/);
    expect(industry.reply.text).not.toMatch(/Too early to pick|position:/i);
    expect(industry.reply.text).toMatch(/Last 30 days/);
    const snapRows = industry.runtime?.conversationFocus?.lastAnswer?.rows ?? [];
    expect(snapRows.some((r) => (r.positions?.length ?? 0) > 0)).toBe(true);
    for (const row of snapRows) {
      expect(row.applications).toBe(row.rejections + row.open);
      expect(row.rate).toBeCloseTo(row.applications ? row.rejections / row.applications : 0);
      if (row.reachedRate != null) {
        expect(row.reachedRate).toBeCloseTo(row.applications ? row.reachedInterview / row.applications : 0);
      }
    }
    const chip = industry.reply.rich?.kind === "choices"
      ? industry.reply.rich.choices.find((x) => x.id === "industry-all-history" || /all history/i.test(x.label))
      : undefined;
    expect(chip?.value).toMatch(/industry/i);
    expect(chip?.value).not.toMatch(/roles/i);

    const all = await runManager(
      { text: chip?.value ?? "Which industry should I focus on across all history?" },
      withFocus(c, industry),
    );
    expect(all.reply.text).toMatch(/\*\*Logistics\*\*.*4 of 6|reach interviews most/i);
    expect(all.reply.text).toMatch(/Software/);
    expect(all.reply.text).not.toMatch(/position:/i);
    expect(all.reply.text).toMatch(/All history/);
  });

  it.each([
    "show me the positions",
    "Show all positions",
    "which positions in Software?",
    "which positions did I apply to?",
  ])("explicit list after industry ranking: %s", async phrase => {
    const siemens = changeStatus(
      {
        ...createApplication({
          company_name: "Siemens",
          vacancy_title: "Product Manager",
          applied_on: "2026-12-05",
          job_description: "Product Manager role at Siemens AG",
          status: "applied",
          now: NOW_DEC10,
        }),
        id: "siemens_pm",
      },
      "rejected",
      { date: "2026-12-08", now: NOW_DEC10, result: "fail" },
    );
    const c = ctx({ applications: [...buildMiraApplications(), siemens], now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const industry = await runManager({ text: "which industry i should be focused?" }, withFocus(c, review));
    const out = await runManager({ text: phrase }, withFocus(c, industry));
    expect(out.run.route.intent).toBe("list_positions");
    expect(out.reply.text).toMatch(/Senior \/ Staff Product Analyst|Alexander Thamm|Software/i);
    expect(out.reply.text).toMatch(/reached interview|None of these reached/i);
    expect(out.reply.text).toMatch(/Last 30 days|applications sent/i);
    expect(out.reply.text).not.toMatch(/No problem — I did not send anything to the cloud/i);
    expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
  });

  it.each([
    "and which positions?",
    "which positions?",
    "and which roles?",
    "und welche Stellen?",
  ])("after industry ranking, %s advises one position (not the full list)", async phrase => {
    const siemens = changeStatus(
      {
        ...createApplication({
          company_name: "Siemens",
          vacancy_title: "Product Manager",
          applied_on: "2026-12-05",
          job_description: "Product Manager role at Siemens AG",
          status: "applied",
          now: NOW_DEC10,
        }),
        id: "siemens_pm",
      },
      "rejected",
      { date: "2026-12-08", now: NOW_DEC10, result: "fail" },
    );
    const c = ctx({ applications: [...buildMiraApplications(), siemens], now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const industry = await runManager({ text: "which industry i should be focused?" }, withFocus(c, review));
    const out = await runManager({ text: phrase }, withFocus(c, industry));
    expect(out.run.route.intent).toBe("general");
    expect(out.reply.text).toMatch(/Senior \/ Staff Product Analyst/);
    expect(out.reply.text).toMatch(/1 of 4 reached interview\/offer/);
    expect(out.reply.text).not.toMatch(/Looker Labs|Rhine Pay|Industry not known/);
    expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
  });

  it("lists Software positions with correct rejection counts", async () => {
    const c = ctx({ applications: buildMiraApplications(), now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const industry = await runManager({ text: "which industry i should be focused?" }, withFocus(c, review));
    const out = await runManager({ text: "which positions in Software?" }, withFocus(c, industry));
    expect(out.run.route.intent).toBe("list_positions");
    expect(out.reply.text).toMatch(/\*\*Software\*\*/);
    expect(out.reply.text).not.toMatch(/25%/);
    expect(out.reply.text).toMatch(/Last 30 days|applications sent/i);
  });

  it("fresh chat positions ask stays local with chips", async () => {
    const c = ctx({ applications: buildMiraApplications(), now: NOW_DEC10 });
    const out = await runManager({ text: "which positions?" }, c);
    expect(out.run.route.intent).toBe("clarify");
    expect(out.reply.text).toMatch(/industry or period|all your applications/i);
    expect(out.reply.rich?.kind).toBe("choices");
    expect(out.reply.text).not.toMatch(/No problem — I did not send anything to the cloud/i);
    expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
  });

  it("nobody-reached: position advice says so; Show all positions still lists", async () => {
    const apps = [
      rejectApp({ id: "a1", company: "Acme Soft", title: "Analyst", applied: "2026-12-08", job_description: "Software" }),
      rejectApp({ id: "a2", company: "Beta Soft", title: "Engineer", applied: "2026-12-08", job_description: "Software" }),
    ];
    const c = ctx({ applications: apps, now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last week" }, c);
    const industry = await runManager({ text: "which industry should I focus on?" }, withFocus(c, review));
    const advice = await runManager({ text: "and which positions?" }, withFocus(c, industry));
    expect(advice.run.route.intent).toBe("general");
    expect(advice.reply.text).toMatch(/no interview or offer|0 of 2/i);
    const list = await runManager({ text: "Show all positions" }, withFocus(c, industry));
    expect(list.run.route.intent).toBe("list_positions");
    expect(list.reply.text).toMatch(/None of these reached an interview or offer yet/i);
  });

  it.each([
    "which industry should I focus on?",
    "which industries are best for me?",
    "what industry fits me?",
    "auf welche Branche sollte ich mich konzentrieren?",
  ])("industry ask after a review does not replay it: %s", async phrase => {
    const c = ctx({ applications: buildMiraApplications(), now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const out = await runManager({ text: phrase }, withFocus(c, review));
    expect(out.reply.text).not.toMatch(/\*\*(All history|Last 30 days)\*\* · applications sent/);
    expect(out.reply.text).not.toMatch(/What the rejections show|Clearest themes/);
    expect(out.reply.text).not.toMatch(/position:/i);
    expect(out.runtime?.conversationFocus?.lastAnswer?.kind).toBe("industryFocus");
  });

  it.each([
    "what should i learn to fit for this position?",
    "what should I learn for this role?",
    "what should I learn to fit these positions?",
    "what should I learn next?",
    "was soll ich als nächstes lernen?",
  ])("learning ask after a review goes to Learning Coach: %s", async phrase => {
    const c = ctx({ applications: buildMiraApplications(), now: NOW_DEC10 });
    const review = await runManager({ text: "Review my rejections for Last 30 days" }, c);
    const out = await runManager({ text: phrase }, withFocus(c, review));
    expect(out.run.route.intent).not.toBe("explain_last");
    expect(out.reply.text).not.toMatch(/\*\*(All history|Last 30 days)\*\* · applications sent/);
    expect(out.reply.text).not.toMatch(/What the rejections show|Clearest themes/);
    if (/this position|this role|these positions/i.test(phrase)) {
      expect(out.run.route.intent === "ask_position_target" || out.run.agents.includes("learningCoach")).toBe(true);
    } else {
      expect(out.run.agents).toContain("learningCoach");
    }
  });

  it("resolves this/these positions from the last search-targets answer", async () => {
    const make = (id: string, day: string, title: string, company: string) =>
      changeStatus(
        {
          ...createApplication({
            company_name: company,
            vacancy_title: title,
            job_description: "Software analytics",
            applied_on: day,
            status: "applied",
            now: NOW_DEC10,
          }),
          id,
        },
        "interviewing",
        { now: NOW_DEC10 },
      );
    const c = ctx({
      applications: [
        make("p1", "2026-12-02", "Senior Data Analyst", "Kranich"),
        make("p2", "2026-12-02", "Analytics Engineer", "ParcelFox"),
        make("p3", "2026-12-03", "Senior / Staff Product Analyst", "Alexander Thamm"),
      ],
      now: NOW_DEC10,
    });
    const targets = await runManager({ text: "Which industries and roles should I target across all history?" }, c);
    expect(targets.runtime?.conversationFocus?.lastAnswer?.kind).toBe("searchTargets");
    expect(targets.runtime?.conversationFocus?.lastAnswer?.rows.length).toBeGreaterThanOrEqual(1);

    const ask = await runManager({ text: "what should i learn to fit for this position?" }, withFocus(c, targets));
    if ((targets.runtime?.conversationFocus?.lastAnswer?.rows.flatMap((r) => r.positions ?? []) ?? []).length > 1) {
      expect(ask.run.route.intent).toBe("ask_position_target");
      expect(ask.reply.text).toMatch(/Which position/i);
      expect(ask.reply.rich?.kind).toBe("choices");
    } else {
      expect(ask.run.agents).toContain("learningCoach");
      expect(ask.reply.text).toMatch(/Senior Data Analyst|Analytics Engineer|Product Analyst/i);
    }

    const plural = await runManager({ text: "what should I learn to fit these positions?" }, withFocus(c, targets));
    expect(plural.run.agents).toContain("learningCoach");
    expect(plural.reply.text).not.toMatch(/What the rejections show/);
  });

  describe("industry/position advice after Last 30 days review (Mira + Siemens)", () => {
    async function afterReview30() {
      const siemens = changeStatus(
        {
          ...createApplication({
            company_name: "Siemens",
            vacancy_title: "Product Manager",
            applied_on: "2026-12-05",
            job_description: "Product Manager role at Siemens AG",
            status: "applied",
            now: NOW_DEC10,
          }),
          id: "siemens_pm",
        },
        "rejected",
        { date: "2026-12-08", now: NOW_DEC10, result: "fail" },
      );
      const siemensAg = changeStatus(
        {
          ...createApplication({
            company_name: "Siemens AG",
            vacancy_title: "Product Manager",
            applied_on: "2026-12-05",
            job_description: "Product Manager at Siemens AG",
            status: "applied",
            now: NOW_DEC10,
          }),
          id: "siemens_ag_pm",
        },
        "rejected",
        { date: "2026-12-08", now: NOW_DEC10, result: "fail" },
      );
      const c = ctx({ applications: [...buildMiraApplications(), siemens, siemensAg], now: NOW_DEC10 });
      const review = await runManager({ text: "Review my rejections" }, c);
      const period = await runManager({ text: "Last 30 days" }, withFocus(c, review));
      return withFocus(c, period);
    }

    it.each([
      "and which industry works better for me?",
      "which industry works better for me?",
      "which industry is better for me?",
      "in which industry do I do better?",
      "which industry i can focus more?",
      "Auf welche Branche sollte ich mich konzentrieren?",
      "welche Branche funktioniert für mich besser?",
    ])("advises industry for %s", async (text) => {
      const c = await afterReview30();
      const out = await runManager({ text }, c, AGENT_REGISTRY);
      expect(out.run.route.intent).toBe("general");
      expect(out.reply.text).toMatch(
        /Best lead from the last 30 days: \*\*Software\*\* — 1 of 4 applications? reached an interview · Observation/,
      );
      expect(out.reply.text).toMatch(
        /All history gives a stronger signal: \*\*Logistics\*\* — 4 of 6 applications? reached an interview · Pattern/,
      );
      expect(out.reply.text).not.toMatch(/Too early to pick|What should we look at next|rejection of \d+ application/i);
      expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
    });

    it("fresh chat industry advice leads with Logistics", async () => {
      const c = ctx({ applications: buildMiraApplications(), now: NOW_DEC10 });
      const out = await runManager({ text: "which industry works better for me?" }, c, AGENT_REGISTRY);
      expect(out.reply.text).toMatch(/\*\*Logistics\*\* is where you reach interviews most: 4 of 6 applications · Pattern/);
      expect(out.reply.text).not.toMatch(/7 rejections of 11|Too early/);
    });

    it.each([
      "and which position?",
      "which position?",
      "and in which position?",
      "and which position works better for me?",
      "which positions i should be focused more?",
      "und welche Stelle?",
      "Welche Rollen sollte ich anpeilen?",
    ])("advises one position for %s", async (text) => {
      const c = await afterReview30();
      const industry = await runManager({ text: "which industry i can focus more?" }, c, AGENT_REGISTRY);
      const out = await runManager({ text }, withFocus(c, industry), AGENT_REGISTRY);
      expect(out.run.route.intent).toBe("general");
      expect(out.reply.text).toMatch(/Senior \/ Staff Product Analyst/);
      expect(out.reply.text).toMatch(/1 of 4 reached interview\/offer/);
      expect(out.reply.text).toMatch(/Observation/);
      expect(out.reply.text).toMatch(/All history gives a stronger signal: \*\*Data & Analytics in Logistics\*\* — 4 of 6/);
      expect(out.reply.text).not.toMatch(/Looker Labs|Rhine Pay|Industry not known/);
      expect(out.run.steps.every((s) => s.where !== "CLOUD")).toBe(true);
    });

    it("Show all positions lists; and which positions? after industry advises; rejection table stays", async () => {
      const c = await afterReview30();
      const industry = await runManager({ text: "which industry i can focus more?" }, c, AGENT_REGISTRY);
      const advice = await runManager({ text: "and which positions?" }, withFocus(c, industry), AGENT_REGISTRY);
      expect(advice.run.route.intent).toBe("general");
      expect(advice.reply.text).toMatch(/Senior \/ Staff Product Analyst/);
      expect(advice.reply.text).not.toMatch(/Looker Labs|Rhine Pay|Industry not known/);
      const list = await runManager({ text: "Show all positions" }, withFocus(c, industry), AGENT_REGISTRY);
      expect(list.run.route.intent).toBe("list_positions");
      const rej = await runManager({ text: "which industry rejected me most?" }, withFocus(c, industry), AGENT_REGISTRY);
      expect(rej.reply.text).toMatch(/rejection/i);
      expect(rej.reply.text).not.toMatch(/Best lead from the last 30 days/);
    });
  });
});
