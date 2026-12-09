import { describe, expect, it } from "vitest";
import { MemoryAgentStore, mergeWeakness, reportWeaknesses } from "./store.ts";
import type { WeaknessDoc } from "./model.ts";
import type { WeaknessReport } from "./store.ts";
import { distinctApplicationCount, dominantOrigin, levelForWeakness } from "./weaknessEvidence.ts";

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
});
