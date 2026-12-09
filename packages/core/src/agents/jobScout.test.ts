import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildCvTips, rankTopMatches, type MatchCandidate } from "./jobScout.ts";
import { MemoryAgentStore, mergeWeakness, reportWeaknesses } from "./store.ts";
import type { WeaknessDoc } from "./model.ts";

const CV = readFileSync(new URL("../../../../demo/cv_demo.txt", import.meta.url), "utf8");

describe("Job Scout CV tips", () => {
  it("flags missing skills without telling the user to claim them", () => {
    const tips = buildCvTips(CV, ["SQL", "Snowflake", "Tableau"]);
    const snow = tips.find((t) => t.skill === "Snowflake");
    expect(snow?.kind).toBe("missing");
    expect(snow?.tip).toMatch(/if not, leave it out/);
  });

  it("asks for a metric when the CV mentions a skill without numbers", () => {
    const tips = buildCvTips(CV, ["Statistics"]);
    expect(tips).toEqual([{ skill: "Statistics", kind: "strengthen", tip: expect.stringMatching(/^Add a metric to your Statistics work/) }]);
  });

  it("stays quiet when the CV already proves the skill with a number", () => {
    expect(buildCvTips(CV, ["dbt", "Airflow"])).toEqual([]);
  });

  it("spots skills that are only listed", () => {
    expect(buildCvTips(CV, ["Data modeling"])[0]).toMatchObject({ kind: "strengthen", tip: expect.stringMatching(/only listed/) });
  });

  it("never invents numbers and skips soft skills", () => {
    const tips = buildCvTips(CV, ["Snowflake", "Stakeholder", "Statistics", "Power BI", "Kafka"], 5);
    expect(tips.map((t) => t.skill)).not.toContain("Stakeholder");
    for (const t of tips) expect(t.tip).not.toMatch(/\d/);
  });

  it("gives nothing without a CV", () => {
    expect(buildCvTips("", ["SQL"])).toEqual([]);
  });
});

describe("Job Scout ranking", () => {
  const m = (jobId: string, score: number, passes = true): MatchCandidate => ({ jobId, title: jobId, company: "C", url: "", score, passes, jdSkills: [] });
  it("prefers passing jobs, then higher fit, and skips excluded ones", () => {
    const ranked = rankTopMatches([m("a", 90, false), m("b", 70), m("c", 80), m("d", 95)], new Set(["d"]), 3);
    expect(ranked.map((r) => r.jobId)).toEqual(["c", "b", "a"]);
  });
});

describe("weakness node", () => {
  it("doesn't double-count a re-run on the same ref", async () => {
    const store = new MemoryAgentStore();
    const r = { skillId: "sk_snowflake", label: "Snowflake", kind: "skill" as const, agent: "jobScout" as const, engine: "rules" as const, ref: "cvw_1" };
    await reportWeaknesses(store, "u", [r, r, { ...r, ref: "cvw_2" }]);
    const doc = await store.get<WeaknessDoc>("weaknesses", "sk_snowflake");
    expect(doc?.occurrences).toBe(2);
    expect(mergeWeakness(doc, { ...r, agent: "optimizer", ref: "ev_1" }, "u").reportedBy).toEqual({ jobScout: 2, optimizer: 1 });
  });
});
