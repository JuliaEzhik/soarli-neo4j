/**
 * Phase 6 checklist for scoped memory (review → learn next → preferences).
 */
import { describe, expect, it } from "vitest";
import { buildAnswerScope } from "./answerScope.ts";
import { skillId } from "./agents/ids.ts";
import { buildLearningPlan, formatLearningPlanMarkdown } from "./agents/learningPlan.ts";
import type { WeaknessDoc } from "./agents/model.ts";
import { rejectionReport } from "./rejectionReport.ts";
import { createApplication, type Application } from "./tracker.ts";

const now = Date.parse("2026-12-09T12:00:00Z");

function app(extra: Partial<Application> = {}): Application {
  return {
    ...createApplication({
      company_name: "Example",
      vacancy_title: "Analyst",
      status: "rejected",
      now: new Date(now),
    }),
    id: "a",
    applied_on: "2026-12-08",
    interview_steps: [],
    ...extra,
  };
}

function weakness(label: string, applicationIds: string[], company = "Acme"): WeaknessDoc {
  const id = skillId(label, "skill");
  return {
    id,
    uid: "u1",
    createdAt: 1,
    source: "interviewCoach",
    engine: "rules",
    skillId: id,
    label,
    kind: "skill",
    reportedBy: { interviewCoach: applicationIds.length },
    occurrences: applicationIds.length,
    lastSeenAt: 1,
    refs: applicationIds,
    evidence: applicationIds.map((applicationId, i) => ({
      applicationId,
      company: `${company}${i}`,
      origin: "your_notes" as const,
      at: 1,
    })),
  };
}

describe("memory design Phase 6 checklist", () => {
  it("chat-created note text is not quoted in the period review", () => {
    const siemens = app({
      id: "siemens1",
      company_name: "Siemens",
      vacancy_title: "Product Manager",
      applied_on: "2026-12-05",
      notes: "I just applied for a Product Manager position at Siemens.",
    });
    const review = rejectionReport([siemens], "last week", now);
    expect(review).toContain("No notes saved");
    expect(review).not.toMatch(/Notes say:.*just applied/i);
  });

  it("last week learn scope intro names Siemens and never claims 22 rejections", () => {
    const apps = [
      app({
        id: "siemens1",
        company_name: "Siemens",
        vacancy_title: "Product Manager",
        applied_on: "2026-12-05",
        notes: "",
      }),
      ...Array.from({ length: 21 }, (_, i) =>
        app({ id: `old${i}`, applied_on: "2026-09-01", company_name: `Old${i}`, job_description: "FinTech" }),
      ),
    ];
    const scope = buildAnswerScope({ apps, period: "last week", now, source: "learning" });
    expect(scope.rejectionIds).toEqual(["siemens1"]);
    const plan = buildLearningPlan({
      rejectedCount: 1,
      forChat: true,
      scope,
      rejectionExamples: [{ company: "Siemens", role: "Product Manager", stage: "CV / screening" }],
      weaknesses: [
        {
          ...weakness("Tailoring to the job", ["siemens1"], "Siemens"),
          kind: "communication",
          skillId: skillId("Tailoring to the job", "communication"),
          id: skillId("Tailoring to the job", "communication"),
          evidence: [
            {
              applicationId: "siemens1",
              company: "Siemens",
              stage: "CV screening",
              origin: "stage_template",
              at: 1,
            },
          ],
        },
      ],
    });
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(md).toMatch(/Siemens/);
    expect(md).toMatch(/last week/i);
    expect(md).not.toMatch(/22 rejected/);
    expect(md).not.toMatch(/Addresses [“"]/);
    expect((md.match(/\*\*Start here —/g) ?? []).length).toBeLessThanOrEqual(1);
  });

  it("all-history Pattern theme shows count; intro agrees with items", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `a${i}`);
    const apps = ids.map((id) =>
      app({ id, applied_on: "2026-08-01", vacancy_title: "Data Analyst", job_description: "analytics" }),
    );
    const scope = buildAnswerScope({ apps, period: "all history", now, source: "learning" });
    const plan = buildLearningPlan({
      rejectedCount: 20,
      forChat: true,
      scope,
      strongestTheme: {
        label: "Data & Analytics",
        dimension: "roleFamily",
        level: "pattern",
        evidenceCount: 20,
        rejectionTotal: 20,
      },
      weaknesses: [weakness("SQL", ids)],
    });
    const md = formatLearningPlanMarkdown(plan, { forChat: true });
    expect(md).toMatch(/I looked at your 20 rejected applications/);
    expect(md).toMatch(/Data & Analytics.*Pattern · 20 of 20/);
    expect(md).toMatch(/Focus first — SQL/);
    expect(plan.stateNote).toMatch(/repeats across/i);
  });

  it("observation-only plan never says what repeats", () => {
    const evidence = [
      { applicationId: "a1", company: "A", stage: "CV screening", origin: "stage_template" as const, at: 1 },
      { applicationId: "a2", company: "B", stage: "CV screening", origin: "stage_template" as const, at: 1 },
    ];
    const plan = buildLearningPlan({
      rejectedCount: 2,
      forChat: true,
      weaknesses: [
        {
          ...weakness("Tailoring to the job", ["a1", "a2"]),
          kind: "communication",
          skillId: skillId("Tailoring to the job", "communication"),
          id: skillId("Tailoring to the job", "communication"),
          evidence,
        },
      ],
    });
    expect(plan.items.every((i) => i.level === "observation")).toBe(true);
    expect(plan.stateNote).not.toMatch(/Here’s what repeats/i);
  });
});
