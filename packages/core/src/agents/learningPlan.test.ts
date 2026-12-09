import { describe, expect, it } from "vitest";
import { skillId } from "./ids.ts";
import { buildLearningPlan, exhaustedTipsMessage, formatLearningPlanMarkdown, learningEmptyState } from "./learningPlan.ts";
import type { LearningFeedbackDoc, WeaknessDoc } from "./model.ts";
import { deriveTipPreferences } from "./optimizer.ts";

function w(
  label: string,
  kind: WeaknessDoc["kind"],
  evidence: NonNullable<WeaknessDoc["evidence"]>,
): WeaknessDoc {
  const id = skillId(label, kind);
  return {
    id,
    uid: "u1",
    createdAt: 1,
    source: "interviewCoach",
    engine: "rules",
    skillId: id,
    label,
    kind,
    reportedBy: { interviewCoach: evidence.length },
    occurrences: evidence.length,
    lastSeenAt: 1,
    refs: evidence.map((e) => e.applicationId),
    evidence,
  };
}

describe("buildLearningPlan (Phase 2)", () => {
  it("1 cv_screen rejection → Observation items with stage_template wording and ≤2 starters", () => {
    const evidence = [
      {
        applicationId: "a1",
        company: "Siemens (demo)",
        stage: "CV screening",
        origin: "stage_template" as const,
        at: 1,
      },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 1,
      forChat: true,
      weaknesses: [
        w("Tailoring to the job", "communication", evidence),
        w("Quantifying impact", "communication", evidence),
      ],
    });
    expect(plan.items.every((i) => i.level === "observation")).toBe(true);
    expect(plan.items.every((i) => i.gap.origin === "stage_template")).toBe(true);
    expect(plan.items.every((i) => i.count === 1)).toBe(true);
    expect(plan.scopeIntro).toMatch(/one data point/i);
    expect(formatLearningPlanMarkdown(plan, { forChat: true })).toMatch(/one data point/i);
    expect(formatLearningPlanMarkdown(plan, { forChat: true }).match(/one data point/gi)?.length).toBe(1);
    expect(plan.uniqueResources.length).toBeLessThanOrEqual(5);
    for (const item of plan.startHere) {
      expect(item.resources.length).toBeLessThanOrEqual(2);
    }
    const joined = plan.items.flatMap((i) => i.resources.map((r) => r.why)).join("\n");
    expect(joined).toMatch(/typical for this stage|CV screening|Siemens/i);
  });

  it("MIT CAPD appears once with both gaps; per-gap why stays correct", () => {
    const evidence = [
      { applicationId: "a1", company: "Siemens (demo)", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 1,
      forChat: true,
      weaknesses: [
        w("Quantifying impact", "communication", evidence),
        w("Tailoring to the job", "communication", evidence),
      ],
    });
    const mitHits = plan.uniqueResources.filter((r) => r.resource.id === "mit-resumes");
    expect(mitHits).toHaveLength(1);
    expect(mitHits[0]!.helpsWith.sort()).toEqual(["Quantifying impact", "Tailoring to the job"].sort());
    const qId = skillId("Quantifying impact", "communication");
    const tId = skillId("Tailoring to the job", "communication");
    expect(mitHits[0]!.whyByGap[qId]).not.toMatch(/^For Quantifying impact:/);
    expect(mitHits[0]!.whyByGap[tId]).not.toMatch(/^For Tailoring to the job:/);
    expect(mitHits[0]!.whyByGap[qId]).not.toMatch(/Addresses/);
    expect(mitHits[0]!.whyByGap[tId]).not.toMatch(/Addresses/);
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(md).toMatch(/Helps with:.*Quantifying impact.*Tailoring to the job|Helps with:.*Tailoring to the job.*Quantifying impact/);
    expect(md).not.toMatch(/Why: For /);
    expect(md).not.toMatch(/Addresses [“"]/);
  });

  it("note-derived gaps: 2 apps → possible_pattern, 3 → pattern; stage_template stays observation", () => {
    const note = (id: string, company: string) => ({
      applicationId: id,
      company,
      origin: "your_notes" as const,
      at: 1,
    });
    const two = buildLearningPlan({
      rejectedCount: 2,
      weaknesses: [w("SQL", "skill", [note("a1", "Acme"), note("a2", "Beta")])],
    });
    expect(two.items[0]?.level).toBe("possible_pattern");
    expect(two.items[0]?.count).toBe(2);

    const three = buildLearningPlan({
      rejectedCount: 3,
      weaknesses: [w("SQL", "skill", [note("a1", "Acme"), note("a2", "Beta"), note("a3", "Gamma")])],
    });
    expect(three.items[0]?.level).toBe("pattern");

    const staged = buildLearningPlan({
      rejectedCount: 3,
      weaknesses: [
        w("Tailoring to the job", "communication", [
          { applicationId: "a1", company: "A", stage: "CV screening", origin: "stage_template", at: 1 },
          { applicationId: "a2", company: "B", stage: "CV screening", origin: "stage_template", at: 1 },
          { applicationId: "a3", company: "C", stage: "CV screening", origin: "stage_template", at: 1 },
        ]),
      ],
    });
    expect(staged.items[0]?.level).toBe("observation");
    expect(staged.items[0]?.count).toBe(3);
  });

  it("0 rejections / 0 gaps → plain empty state (no developer words)", () => {
    const plan = buildLearningPlan({ rejectedCount: 0, weaknesses: [] });
    expect(plan.items).toHaveLength(0);
    expect(learningEmptyState(plan)).toMatch(/Nothing to base this on yet/i);
    expect(learningEmptyState(plan)).not.toMatch(/Mira|local graph|sync|interviewCoach/i);
  });

  it("every returned resource is verified ok", async () => {
    const checks = (await import("./resources.verified.json")).default as Record<string, { ok: boolean }>;
    const plan = buildLearningPlan({
      rejectedCount: 1,
      weaknesses: [
        w("SQL", "skill", [{ applicationId: "a1", company: "Acme", origin: "your_notes", at: 1 }]),
        w("Tailoring to the job", "communication", [
          { applicationId: "a1", company: "Acme", stage: "CV screening", origin: "stage_template", at: 1 },
        ]),
      ],
    });
    expect(plan.uniqueResources.length).toBeGreaterThan(0);
    expect(plan.uniqueResources.every((r) => r.resource.url.startsWith("https://") && r.verifiedAt)).toBe(true);
    expect(plan.uniqueResources.every((r) => checks[r.resource.id]?.ok === true)).toBe(true);
  });

  it("formatter and empty states never use developer wording", () => {
    const empty = learningEmptyState({ rejectedCount: 0, items: [] });
    expect(empty).not.toMatch(/Mira|local graph|sync rejections|interviewCoach|freemium/i);

    const plan = buildLearningPlan({
      rejectedCount: 1,
      forChat: true,
      weaknesses: [
        w("Tailoring to the job", "communication", [
          {
            applicationId: "a1",
            company: "Siemens (demo)",
            stage: "CV screening",
            origin: "stage_template",
            at: 1,
          },
        ]),
      ],
    });
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(md).toMatch(/Observation · 1 application/);
    expect(md).toMatch(/typical for a rejection at this stage|Links last checked/);
    expect(md).not.toMatch(/Mira|local graph|sync rejections|interviewCoach|freemium|Possible patterns \/ Patterns/i);
    expect(md).not.toMatch(/\(interviewCoach\)/);
  });

  it("intro never says repeats when every item is an Observation", () => {
    const evidence = [
      { applicationId: "a1", company: "A", stage: "CV screening", origin: "stage_template" as const, at: 1 },
      { applicationId: "a2", company: "B", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 2,
      forChat: true,
      weaknesses: [
        w("Tailoring to the job", "communication", evidence),
        w("Quantifying impact", "communication", evidence),
      ],
    });
    expect(plan.items.every((i) => i.level === "observation")).toBe(true);
    expect(plan.stateNote).not.toMatch(/repeats across/i);
    expect(plan.stateNote).toMatch(/Nothing repeats enough|one data point/i);
  });

  it("merges duplicate Start here headings and drops Addresses prefixes", () => {
    const evidence = [
      { applicationId: "a1", company: "Siemens", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 1,
      forChat: true,
      weaknesses: [
        w("Tailoring to the job", "communication", evidence),
        w("Quantifying impact", "communication", evidence),
      ],
    });
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    const starts = md.match(/\*\*Start here — make your CV and letter match the posting\*\*/g) ?? [];
    expect(starts.length).toBe(1);
    expect(md).not.toMatch(/Addresses [“"]/);
    expect(md).toMatch(/Why:/);
    expect(md).not.toMatch(/\*\*Start here — Tailoring to the job\*\*/);
  });

  it("period intro says the last 30 days; theme without catalogue demotes stage tips", () => {
    const evidence = [
      { applicationId: "a1", company: "Siemens", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 12,
      forChat: true,
      scope: {
        period: "last 30 days",
        toDay: 1,
        applicationIds: ["a1"],
        rejectionIds: ["a1"],
        source: "learning",
        setAt: 1,
      },
      rejectionExamples: [{ company: "Siemens", role: "PM", stage: "CV screening" }],
      strongestTheme: {
        label: "Data & Analytics",
        dimension: "roleFamily",
        level: "pattern",
        evidenceCount: 10,
        rejectionTotal: 12,
      },
      weaknesses: [
        w("Tailoring to the job", "communication", evidence),
        w("Quantifying impact", "communication", evidence),
      ],
    });
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(plan.scopeIntro).toMatch(/from the last 30 days/i);
    expect(md).toMatch(/Here’s what repeats.*Data & Analytics/i);
    expect(md).not.toMatch(/won’t substitute unrelated CV tips/i);
    expect(md).toMatch(/Other tips/i);
    expect(md).not.toMatch(/\*\*Start here —/);
    expect(plan.stateNote).not.toMatch(/Nothing repeats/i);
  });

  it("scoped intro names the period; Pattern gaps lead over stage-template Observations", () => {
    const note = (id: string, company: string) => ({
      applicationId: id,
      company,
      origin: "your_notes" as const,
      at: 1,
    });
    const plan = buildLearningPlan({
      rejectedCount: 3,
      forChat: true,
      scope: {
        period: "all history",
        toDay: 1,
        applicationIds: ["a1", "a2", "a3"],
        rejectionIds: ["a1", "a2", "a3"],
        source: "learning",
        setAt: 1,
      },
      rejectionExamples: [{ company: "Acme", role: "Analyst" }],
      strongestTheme: {
        label: "Data & Analytics",
        dimension: "roleFamily",
        level: "pattern",
        evidenceCount: 3,
        rejectionTotal: 3,
      },
      weaknesses: [
        w("SQL", "skill", [note("a1", "Acme"), note("a2", "Beta"), note("a3", "Gamma")]),
        w("Tailoring to the job", "communication", [
          { applicationId: "a1", company: "Acme", stage: "CV screening", origin: "stage_template", at: 1 },
        ]),
      ],
    });
    expect(plan.items[0]?.gap.label).toBe("SQL");
    expect(plan.items[0]?.level).toBe("pattern");
    expect(plan.startHere.every((i) => i.gap.origin !== "stage_template")).toBe(true);
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(md).toMatch(/I looked at your 3 rejected applications/);
    expect(md).toMatch(/Data & Analytics.*Pattern · 3 of 3/);
    expect(md).toMatch(/Focus first — SQL/);
    expect(md).not.toMatch(/repeats across[\s\S]*Observation · 1 application · typical for a rejection at this stage/);
  });

  it("excludes rejected resources and prefers liked formats without changing evidence level", () => {
    const evidence = [
      { applicationId: "a1", company: "Siemens (demo)", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const weaknesses = [
      w("Tailoring to the job", "communication", evidence),
      w("Quantifying impact", "communication", evidence),
    ];
    const base = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true });
    expect(base.items.every((i) => i.level === "observation")).toBe(true);
    const mit = base.uniqueResources.find((r) => r.resource.id === "mit-resumes");
    expect(mit).toBeTruthy();

    const feedback: LearningFeedbackDoc[] = [
      {
        id: "f1",
        uid: "u1",
        createdAt: 1,
        planId: base.id,
        gapIds: [skillId("Tailoring to the job", "communication")],
        gapLabels: ["Tailoring to the job"],
        resourceIds: ["mit-resumes"],
        formats: ["article"],
        rating: "not_helpful",
        reason: "too_basic",
        source: "chip",
      },
      {
        id: "f2",
        uid: "u1",
        createdAt: 2,
        planId: "other",
        gapIds: [skillId("Tailoring to the job", "communication")],
        gapLabels: ["Tailoring to the job"],
        resourceIds: ["harvard-cover-letter"],
        formats: ["article"],
        rating: "helpful",
        source: "chip",
      },
    ];
    const prefs = deriveTipPreferences(feedback);
    expect(prefs.excludedResourceIds).toContain("mit-resumes");
    const next = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true, preferences: prefs });
    expect(next.uniqueResources.every((r) => r.resource.id !== "mit-resumes")).toBe(true);
    expect(next.items.every((i) => i.level === "observation")).toBe(true);
    expect(next.items.every((i) => i.count === 1)).toBe(true);
  });

  it("returns a different set when excluding the previous resource ids", () => {
    const evidence = [
      { applicationId: "a1", company: "Acme", origin: "your_notes" as const, at: 1 },
    ];
    const weaknesses = [w("SQL", "skill", evidence)];
    const first = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true, maxResourcesTotal: 2 });
    expect(first.uniqueResources.length).toBeGreaterThan(0);
    const shown = first.uniqueResources.map((r) => r.resource.id);
    const second = buildLearningPlan({
      rejectedCount: 1,
      weaknesses,
      forChat: true,
      maxResourcesTotal: 2,
      excludeResourceIds: shown,
      introNote: "Here are different tips for SQL:",
    });
    expect(second.uniqueResources.every((r) => !shown.includes(r.resource.id))).toBe(true);
    if (second.uniqueResources.length) {
      expect(formatLearningPlanMarkdown(second)).toMatch(/Here are different tips for SQL/);
    } else {
      expect(second.stateNote).toMatch(/I've shown all the tips I have for SQL/);
    }
  });

  it("exhaustedTipsMessage is plain English", () => {
    expect(exhaustedTipsMessage(["Quantifying impact"])).toBe("I've shown all the tips I have for Quantifying impact.");
    expect(exhaustedTipsMessage(["SQL", "Python"])).not.toMatch(/Mira|local graph|sync/i);
  });
});
