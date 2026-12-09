import { createApplication, MemoryAgentStore, routeByRules, type Application } from "@soarli/core";
import { describe, expect, it } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AgentContext } from "./context.ts";
import { trackerAgent, type TrackerData } from "./specialists/tracker.ts";

function app(id: string, company: string, title: string, extra: Partial<Application> = {}): Application {
  return { ...createApplication({ company_name: company, vacancy_title: title, applied_on: "2026-11-20" }), id, ...extra };
}

function setup(apps: Application[]) {
  const writes: Application[] = [];
  const ctx: AgentContext = {
    app: {} as SoarliContext,
    uid: "u1",
    jobs: [{ id: "j1", company: "Kranich Delivery (demo)", title: "Senior Data Analyst", url: "https://x/j1" } as never],
    // Clone so in-memory graph sync updates don't leak archived flags across tests.
    applications: apps.map((a) => ({ ...a, interview_steps: [...(a.interview_steps ?? [])] })),
    feeds: [],
    store: new MemoryAgentStore(),
    now: new Date("2026-12-09T10:00:00Z"),
    writeApplication: async (a) => void writes.push(a),
  };
  const run = (text: string, args: Record<string, unknown> = {}) => {
    const route = routeByRules(text, { companies: apps.map((a) => a.company_name) });
    return trackerAgent.run({ requestId: "r", text, intent: route.intent, args: { ...route.args, ...args } }, ctx);
  };
  return { ctx, writes, run };
}

describe("Tracker specialist", () => {
  const apps = [app("a1", "Kranich Delivery GmbH", "Senior Data Analyst"), app("a2", "Siemens AG", "Product Manager"), app("a3", "Siemens AG", "Data Engineer")];

  it("archives instead of deleting, with an undo chip", async () => {
    const { writes, run } = setup(apps);
    const r = await run("Archive my Kranich Delivery application");
    expect(r.intent).toBe("archive");
    expect(writes[0]).toMatchObject({ id: "a1", archived: true, archived_at: "2026-12-09T10:00:00.000Z", company_id: "co_kranich-delivery" });
    expect(r.choices?.[0].value).toBe("Unarchive my Senior Data Analyst application at Kranich Delivery GmbH");
  });

  it("asks which one when a company has several applications", async () => {
    const { writes, run } = setup(apps);
    const r = await run("Archive my Siemens application");
    expect(writes).toHaveLength(0);
    expect(r.choices).toHaveLength(2);
    const again = await run(r.choices![1].value);
    expect(writes[0]).toMatchObject({ id: "a3", archived: true });
    expect(again.ok).toBe(true);
  });

  it("restores and lists archived applications", async () => {
    const archived = [app("a1", "Kranich Delivery GmbH", "Senior Data Analyst", { archived: true, archived_at: "2026-12-01T00:00:00Z" })];
    const { writes, run } = setup(archived);
    expect((await run("show my archived applications")).text).toContain("Senior Data Analyst at Kranich Delivery GmbH — archived 2026-12-01");
    await run("Unarchive my Kranich Delivery application");
    expect(writes[0]).toMatchObject({ archived: false, archived_at: null });
  });

  it("records the CV version and document references", async () => {
    const { writes, run } = setup(apps);
    await run("I sent CV v3 to Kranich Delivery", { company: "Kranich Delivery GmbH" });
    expect(writes[0].cv_version).toBe("v3");
    const d = await trackerAgent.run(
      { requestId: "r", text: "add my portfolio https://github.com/mira/demo to Kranich Delivery", intent: "add_document", args: { company: "Kranich Delivery GmbH" } },
      setup(apps).ctx,
    );
    expect(d.text).toContain("Portfolio (github.com)");
  });

  it("flags a repost before applying", async () => {
    const { run } = setup(apps);
    const r = await run("check duplicate", { jobId: "j1" });
    const data = r.data as TrackerData;
    expect(data.duplicates?.[0]).toMatchObject({ applicationId: "a1", reason: "repost" });
    expect(r.text).toMatch(/^Yes/);
  });

  it("says no when the company isn't tracked", async () => {
    const { run } = setup(apps);
    expect((await run("did I already apply to Kranich Delivery?", { company: "Wattwagen Mobility" })).text).toMatch(/^No/);
  });
});
