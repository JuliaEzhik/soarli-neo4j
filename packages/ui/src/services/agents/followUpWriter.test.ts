import { createApplication, emptyStep, MemoryAgentStore, type Application, type DraftDoc, type FollowUpDoc } from "@soarli/core";
import { describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AgentContext } from "./context.ts";
import { runManager } from "./manager.ts";
import { followUpAgent, type FollowUpData } from "./specialists/followUp.ts";
import { writerAgent, type WriterData } from "./specialists/writer.ts";

const CV = [
  "Data Analyst with 5 years of experience in e-commerce analytics.",
  "Built Tableau dashboards for the operations team and automated weekly reporting in Python.",
  "Skills: SQL, Python, Tableau, A/B testing.",
].join("\n");
const NOW = new Date("2026-12-09T10:00:00");

function app(id: string, company: string, extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({ company_name: company, vacancy_title: "Senior Data Analyst", applied_on: "2026-11-28", job_description: "SQL, Python and Tableau dashboards.", now: NOW }),
    id,
    ...extra,
  };
}

function setup(apps: Application[], soarli: Partial<SoarliContext> = {}) {
  const store = new MemoryAgentStore();
  const ctx: AgentContext = {
    app: { device: "unavailable", online: false, profile: { cvText: CV, prefs: {}, facts: null, dismissals: [] }, ...soarli } as unknown as SoarliContext,
    uid: "u1",
    jobs: [],
    applications: apps,
    feeds: [],
    store,
    now: NOW,
  };
  return { ctx, store, registry: { followUp: followUpAgent, writer: writerAgent } };
}

describe("Follow-up → Writer via the Manager", () => {
  it("plans the follow-up, stores it, and the Writer drafts from the stored plan", async () => {
    const { ctx, store, registry } = setup([app("a1", "Kranich Delivery GmbH")]);
    const out = await runManager({ text: "Follow up with Kranich Delivery GmbH and draft an email" }, ctx, registry);

    expect(out.run.agents).toEqual(["manager", "followUp", "writer"]);
    const fu = out.results[0].data as FollowUpData;
    expect(fu.plans[0]).toMatchObject({ action: "follow_up_now", applicationId: "a1", daysSince: 11 });
    const stored = await store.get<FollowUpDoc>("followUps", fu.plans[0].followUpId);
    expect(stored).toMatchObject({ applicationId: "a1", companyId: "co_kranich-delivery", action: "follow_up_now", anchor: "2026-11-28" });

    const w = out.results[1].data as WriterData;
    expect(w.kind).toBe("follow_up_email");
    expect(w.draft).toMatch(/applied for the Senior Data Analyst role on 2026-11-28/);
    const drafts = await store.list<DraftDoc>("drafts");
    expect(drafts[0]).toMatchObject({ applicationId: "a1", followUpId: fu.plans[0].followUpId, engine: "rules", companyId: "co_kranich-delivery" });
    expect(JSON.stringify(drafts[0])).not.toContain(w.draft.slice(0, 30));
    expect(out.reply.text).toMatch(/\*\*Writer\*\*/);
    // The draft already ran, so no duplicate "Draft a follow-up email" chip.
    const chips = out.reply.rich?.kind === "choices" ? out.reply.rich.choices.map((c) => c.label) : [];
    expect(chips.some((c) => /^Draft a follow-up/.test(c))).toBe(false);
  });

  it("drafts anyway when it's too early, but says when to send it", async () => {
    const { ctx, registry } = setup([app("a1", "Kranich Delivery GmbH", { applied_on: "2026-12-09", vacancy_title: "Staff Product Analyst (m/w/d)" })]);
    const out = await runManager({ text: "Follow up with Kranich Delivery GmbH and draft an email" }, ctx, registry);
    const writer = out.results[1];
    expect(writer.text).toMatch(/sending this on \*\*2026-12-16\*\*/);
    expect(writer.text).toMatch(/Dear Kranich Delivery team,/);
    expect(writer.text).not.toMatch(/m\/w\/d/);
  });

  it("lists stale applications with draft chips, without drafting", async () => {
    const steps = [{ ...emptyStep(1, NOW), title: "Case interview", scheduled_at: "2026-12-08T10:00:00.000Z", status: "complete" as const }];
    const { ctx, registry } = setup([app("a1", "Kranich Delivery GmbH"), app("a2", "Wattwagen Mobility", { applied_on: "2026-12-07" }), app("a3", "Siemens", { status: "interviewing", interview_steps: steps })]);
    const out = await runManager({ text: "Which applications should I follow up on?" }, ctx, registry);
    expect(out.run.agents).toEqual(["manager", "followUp"]);
    expect(out.reply.text).toMatch(/Due now \(2\)[\s\S]*Send a thank-you[\s\S]*Siemens[\s\S]*Coming up[\s\S]*Wattwagen/);
    const chips = out.reply.rich?.kind === "choices" ? out.reply.rich.choices.map((c) => c.label) : [];
    expect(chips).toEqual(["Draft a follow-up thank-you note to Siemens", "Draft a follow-up email to Kranich Delivery GmbH"]);
  });

  it("Writer asks which job when none is named, and never invents numbers", async () => {
    const { ctx, registry } = setup([app("a1", "Kranich Delivery GmbH")]);
    const ask = await runManager({ text: "Write a cover letter" }, ctx, registry);
    expect(ask.results[0].ok).toBe(false);
    expect(ask.reply.rich?.kind === "choices" && ask.reply.rich.choices[0].value).toBe("Write a cover letter for Kranich Delivery GmbH");

    const nanoLetter = [
      "Dear Kranich Delivery team,",
      "",
      "What draws me to the Senior Data Analyst role at Kranich Delivery is the chance to build Tableau dashboards for operations. I work as a Data Analyst with 5 years of experience in e-commerce analytics, so this is what I do every day.",
      "",
      "I built Tableau dashboards for the operations team and automated weekly reporting in Python — matching the ad's Tableau and Python. Across those projects I cut reporting time by 73% and later managed 14 people at Kranich while keeping the SQL models trustworthy for stakeholders.",
      "",
      "I'd be glad to walk you through these projects and hear where Kranich Delivery wants to take this team next year.",
      "",
      "Best regards,",
      "Mira Beispiel",
    ].join("\n");
    const nano = setup([app("a1", "Kranich Delivery GmbH")], {
      device: "available",
      runner: { text: async () => ({ text: nanoLetter, where: "LOCAL" }) } as never,
    });
    const out = await runManager({ text: "Write a cover letter for Kranich Delivery GmbH" }, nano.ctx, nano.registry);
    const w = out.results[0].data as WriterData;
    expect(out.results[0].engine).toBe("nano");
    expect(w.replaced).toEqual(expect.arrayContaining(["14"]));
    expect(w.draft).toContain("[add your real number]");
  });
});
