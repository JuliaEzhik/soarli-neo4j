import { describe, expect, it } from "vitest";
import { MemoryAgentStore, mergeWeakness, reportWeaknesses } from "./store.ts";
import type { WeaknessDoc } from "./model.ts";
import type { WeaknessReport } from "./store.ts";
import {
  distinctApplicationCount,
  dominantOrigin,
  levelForWeakness,
  resolveEvidenceApplicationId,
  scopeWeaknessesToApplications,
} from "./weaknessEvidence.ts";

const base = (over: Partial<WeaknessReport> & Pick<WeaknessReport, "skillId" | "label" | "ref">): WeaknessReport => ({
  kind: "communication",
  agent: "interviewCoach",
  engine: "rules",
  ...over,
});

describe("weakness evidence (Phase 1)", () => {
  it("one cv_screen rejection → stage_template gaps, count 1, level observation", async () => {
    const store = new MemoryAgentStore();
    const now = 1_700_000_000_000;
    await reportWeaknesses(
      store,
      "u",
      [
        base({
          skillId: "sk_tailoring-to-the-job",
          label: "Tailoring to the job",
          ref: "stage_a1_cv_tailor",
          evidence: {
            applicationId: "a1",
            company: "Siemens (demo)",
            stage: "CV screening",
            origin: "stage_template",
            at: now,
          },
        }),
        base({
          skillId: "sk_quantifying-impact",
          label: "Quantifying impact",
          ref: "stage_a1_cv_quant",
          evidence: {
            applicationId: "a1",
            company: "Siemens (demo)",
            stage: "CV screening",
            origin: "stage_template",
            at: now,
          },
        }),
      ],
      now,
    );

    const tailor = await store.get<WeaknessDoc>("weaknesses", "sk_tailoring-to-the-job");
    const quant = await store.get<WeaknessDoc>("weaknesses", "sk_quantifying-impact");
    expect(tailor?.evidence).toEqual([
      expect.objectContaining({ applicationId: "a1", origin: "stage_template", company: "Siemens (demo)" }),
    ]);
    expect(distinctApplicationCount(tailor!)).toBe(1);
    expect(dominantOrigin(tailor!)).toBe("stage_template");
    expect(levelForWeakness(tailor!)).toBe("observation");
    expect(levelForWeakness(quant!)).toBe("observation");
  });

  it("two rejections with the same note-derived gap → possible_pattern; three → pattern", async () => {
    const store = new MemoryAgentStore();
    const mk = (appId: string, company: string, ref: string): WeaknessReport =>
      base({
        skillId: "sk_sql",
        label: "SQL",
        kind: "skill",
        ref,
        evidence: { applicationId: appId, company, origin: "your_notes", at: Date.now() },
      });

    await reportWeaknesses(store, "u", [mk("a1", "Acme", "n1")]);
    let doc = await store.get<WeaknessDoc>("weaknesses", "sk_sql");
    expect(levelForWeakness(doc!)).toBe("observation");
    expect(distinctApplicationCount(doc!)).toBe(1);

    await reportWeaknesses(store, "u", [mk("a2", "Beta", "n2")]);
    doc = await store.get<WeaknessDoc>("weaknesses", "sk_sql");
    expect(distinctApplicationCount(doc!)).toBe(2);
    expect(levelForWeakness(doc!)).toBe("possible_pattern");
    expect(dominantOrigin(doc!)).toBe("your_notes");

    await reportWeaknesses(store, "u", [mk("a3", "Gamma", "n3")]);
    doc = await store.get<WeaknessDoc>("weaknesses", "sk_sql");
    expect(distinctApplicationCount(doc!)).toBe(3);
    expect(levelForWeakness(doc!)).toBe("pattern");
  });

  it("stage_template never exceeds observation even with 3 applications", async () => {
    const store = new MemoryAgentStore();
    for (const [id, co] of [
      ["a1", "A"],
      ["a2", "B"],
      ["a3", "C"],
    ] as const) {
      await reportWeaknesses(store, "u", [
        base({
          skillId: "sk_tailoring-to-the-job",
          label: "Tailoring to the job",
          ref: `stage_${id}`,
          evidence: { applicationId: id, company: co, stage: "CV screening", origin: "stage_template", at: 1 },
        }),
      ]);
    }
    const doc = await store.get<WeaknessDoc>("weaknesses", "sk_tailoring-to-the-job");
    expect(distinctApplicationCount(doc!)).toBe(3);
    expect(levelForWeakness(doc!)).toBe("observation");
  });

  it("legacy docs without evidence stay observation; evidence dedupes by applicationId", () => {
    const legacy: WeaknessDoc = {
      id: "sk_sql",
      uid: "u",
      createdAt: 1,
      source: "interviewCoach",
      engine: "rules",
      skillId: "sk_sql",
      label: "SQL",
      kind: "skill",
      reportedBy: { interviewCoach: 3 },
      occurrences: 3,
      lastSeenAt: 1,
      refs: ["a", "b", "c"],
    };
    expect(levelForWeakness(legacy)).toBe("observation");
    expect(distinctApplicationCount(legacy)).toBe(3);

    const once = mergeWeakness(
      null,
      base({
        skillId: "sk_sql",
        label: "SQL",
        kind: "skill",
        ref: "n1",
        evidence: { applicationId: "a1", company: "Acme", origin: "your_notes", at: 1 },
      }),
      "u",
      1,
    );
    const again = mergeWeakness(
      once,
      base({
        skillId: "sk_sql",
        label: "SQL",
        kind: "skill",
        ref: "n1b",
        evidence: { applicationId: "a1", company: "Acme", origin: "your_notes", at: 2 },
      }),
      "u",
      2,
    );
    expect(again.evidence).toHaveLength(1);
    expect(again.occurrences).toBe(2); // different refs still bump occurrences
  });

  it("your_notes origin wins over stage_template on the same application", () => {
    const staged = mergeWeakness(
      null,
      base({
        skillId: "sk_sql",
        label: "SQL",
        kind: "skill",
        ref: "stage1",
        evidence: { applicationId: "a1", company: "Acme", origin: "stage_template", at: 1 },
      }),
      "u",
      1,
    );
    const noted = mergeWeakness(
      staged,
      base({
        skillId: "sk_sql",
        label: "SQL",
        kind: "skill",
        ref: "note1",
        evidence: { applicationId: "a1", company: "Acme", origin: "your_notes", at: 2 },
      }),
      "u",
      2,
    );
    expect(noted.evidence).toEqual([expect.objectContaining({ applicationId: "a1", origin: "your_notes" })]);
    expect(dominantOrigin(noted)).toBe("your_notes");
  });

  it("resolves Job Scout jobId evidence onto tracker applications in a period scope", () => {
    const apps = [
      { id: "app_siemens", jobId: "job_siemens" },
      { id: "app_dbt1", jobId: "job_dbt1" },
      { id: "app_dbt2", jobId: "job_dbt2" },
      { id: "app_old", jobId: "job_old" },
    ];
    const weakness: WeaknessDoc = {
      id: "sk_dbt",
      uid: "u",
      createdAt: 1,
      source: "jobScout",
      engine: "rules",
      skillId: "sk_dbt",
      label: "dbt",
      kind: "skill",
      reportedBy: { jobScout: 3 },
      occurrences: 3,
      lastSeenAt: 1,
      refs: ["cvw_old"],
      evidence: [
        { applicationId: "job_dbt1", jobId: "job_dbt1", company: "A", origin: "cv_analysis", at: 1 },
        { applicationId: "job_dbt2", company: "B", origin: "cv_analysis", at: 2 },
        { applicationId: "job_old", jobId: "job_old", company: "C", origin: "cv_analysis", at: 3 },
      ],
    };
    expect(resolveEvidenceApplicationId(weakness.evidence![0]!, apps)).toBe("app_dbt1");
    const scoped = scopeWeaknessesToApplications([weakness], new Set(["app_dbt1", "app_dbt2"]), apps);
    expect(scoped).toHaveLength(1);
    expect(scoped[0]!.evidence?.map((e) => e.applicationId).sort()).toEqual(["app_dbt1", "app_dbt2"]);
    expect(distinctApplicationCount(scoped[0]!)).toBe(2);
    // Legacy refs must not pull the gap into an unrelated scope.
    expect(scopeWeaknessesToApplications([weakness], new Set(["app_siemens"]), apps)).toHaveLength(0);
  });
});
