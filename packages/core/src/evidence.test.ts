import { describe, expect, it } from "vitest";
import { analyzeJob, buildCardSnapshot, changeStatus, createApplication, DEFAULT_PREFERENCES, deleteStatusEvent, updateStatusEventDate, type Job, type ModelRunner } from "./index.ts";

const job: Job = {
  id: "job", title: "Engineer", company: "Co", location: "", url: "", sourceId: "web",
  description: "We need Kubernetes and SQL.", postedAt: 1234,
};
const cvText = "I maintained production databases and wrote SQL queries for the reporting team.";
const ctx = { cvText, prefs: DEFAULT_PREFERENCES, runner: null };
const now = new Date("2026-12-09T14:06:00Z");
const input = { company_name: "Co", vacancy_title: "Engineer", now };

describe("snapshot evidence", () => {
  it("keeps deterministic skill evidence with either scoring engine, including a real zero fit", async () => {
    const rules = await analyzeJob(job, ctx);
    const runner: ModelRunner = { json: async () => ({ where: "LOCAL", data: { score: 0, missing: "model prose", missingSkills: ["fabricated"] } }) };
    const nano = await analyzeJob(job, { ...ctx, runner, skipTriage: true });
    for (const analysis of [rules, nano]) {
      expect(buildCardSnapshot({ ...job, publishedAt: 1000 }, analysis)).toMatchObject({
        hasFit: true, matchedSkills: ["SQL"], missingSkills: ["Kubernetes"], postedAt: 1234, publishedAt: 1000,
      });
    }
    expect(buildCardSnapshot(job, nano)).toMatchObject({ matchScore: 0, postedAt: 1234 });
    expect(buildCardSnapshot(job, nano)).not.toHaveProperty("publishedAt");
  });

  it("does not treat pending, no-CV, or legacy placeholders as measured scores", async () => {
    const noCv = await analyzeJob(job, { ...ctx, cvText: "" });
    for (const analysis of [null, noCv]) {
      const card = buildCardSnapshot(job, analysis);
      expect(card.hasFit).toBe(false);
      expect(card.postedAt).toBe(1234);
      for (const key of ["publishedAt", "matchedSkills", "missingSkills"]) expect(card).not.toHaveProperty(key);
    }
    const { hasFit: _, ...legacy } = noCv;
    expect(buildCardSnapshot(job, legacy)).not.toHaveProperty("hasFit");
  });

  it("freezes the position posted time onto the application when marking applied now", () => {
    const card = buildCardSnapshot({ ...job, publishedAt: 1000 }, null);
    const app = createApplication({ ...input, status: "applied", appliedNow: true, card });
    expect(app.appliedAt).toBe(+now);
    expect(app.card).toMatchObject({ postedAt: 1234, publishedAt: 1000 });
  });
});

describe("application-time evidence", () => {
  it("only records an exact instant for an explicit now action", () => {
    expect(createApplication({ ...input, appliedNow: true }).appliedAt).toBe(+now);
    for (const extra of [{}, { applied_on: "2026-12-01", appliedNow: true }, { applied_on: "2026-12-09" }, { status: "pre_applied" as const, appliedNow: true }]) {
      expect(createApplication({ ...input, ...extra })).not.toHaveProperty("appliedAt");
    }
  });

  it("keeps the original instant on retries and later stages but invalidates corrected evidence", () => {
    const saved = { ...createApplication({ ...input, status: "pre_applied" }), id: "app" };
    expect(changeStatus(saved, "applied", { date: "2026-12-01", now })).not.toHaveProperty("appliedAt");
    expect(changeStatus(saved, "applied", { now })).not.toHaveProperty("appliedAt");
    const applied = changeStatus(saved, "applied", { now, appliedNow: true });
    expect(applied.appliedAt).toBe(+now);
    expect(changeStatus(applied, "applied", { now: new Date(+now + 1000) }).appliedAt).toBe(+now);
    expect(changeStatus(applied, "interviewing").appliedAt).toBe(+now);
    const event = applied.status_history[1];
    expect(updateStatusEventDate(applied, event.id, "2026-12-01")).not.toHaveProperty("appliedAt");
    expect(deleteStatusEvent(applied, event.id)).not.toHaveProperty("appliedAt");
    expect(changeStatus(applied, "applied", { date: "2026-12-01" })).not.toHaveProperty("appliedAt");
  });
});
