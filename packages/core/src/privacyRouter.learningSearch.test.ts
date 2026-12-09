import { describe, expect, it } from "vitest";
import {
  assertCloudSafe,
  buildCloudPreview,
  findLeaks,
  isAllowedLearningSearchGap,
  learningSearchNeedTag,
  learningSearchPrompt,
  skillLabelLeaks,
} from "./index.ts";

describe("learningSearch privacy", () => {
  it("builds a cloud preview for skill labels only", () => {
    const gaps = ["dbt"];
    const prompt = learningSearchPrompt(gaps, "skill practice");
    const preview = buildCloudPreview({
      task: "learningSearch",
      title: "Search learning resources online",
      fields: [
        { label: "Gaps", value: "dbt" },
        { label: "Need tag", value: "skill practice" },
      ],
      prompt,
      model: "gemini-test",
      allowedGaps: gaps,
    });
    expect(preview.leaks).toEqual([]);
    expect(() => assertCloudSafe(preview)).not.toThrow();
    expect(prompt).toMatch(/dbt/);
    expect(prompt).not.toMatch(/Siemens|CV:|I blanked/i);
  });

  it("rejects a prompt that embeds note or CV-like free text", () => {
    const gaps = ["dbt"];
    const dirty =
      learningSearchPrompt(gaps, "skill practice") +
      "\nPanel said my product sense stories were too shallow and I need more B2B experience.";
    const leaks = skillLabelLeaks(dirty, [{ label: "Gaps", value: "dbt" }], gaps);
    expect(leaks.length).toBeGreaterThan(0);
    const preview = buildCloudPreview({
      task: "learningSearch",
      title: "x",
      fields: [{ label: "Gaps", value: "dbt" }],
      prompt: dirty,
      model: "m",
      allowedGaps: gaps,
    });
    expect(() => assertCloudSafe(preview)).toThrow(/Blocked cloud call/);
  });

  it("refuses free-text gaps before approve (notes, email, salary, company)", () => {
    const companies = ["Siemens", "Kranich GmbH"];
    const bad = [
      "my Siemens interview where I blanked on the product case",
      "julia.zhuravleva@gmail.com",
      "Kranich GmbH salary 85k",
      "Siemens",
    ];
    for (const g of bad) {
      expect(isAllowedLearningSearchGap(g, { companies }), g).toBe(false);
      const prompt = learningSearchPrompt([g], "skill practice");
      const preview = buildCloudPreview({
        task: "learningSearch",
        title: "x",
        fields: [
          { label: "Gaps", value: g },
          { label: "Need tag", value: "skill practice" },
        ],
        prompt,
        model: "m",
        allowedGaps: [g],
        learningAllow: { companies },
        ctx: { cvText: "Julia Zhuravleva\nData Analyst" },
      });
      expect(preview.leaks.length, g).toBeGreaterThan(0);
      expect(() => assertCloudSafe(preview)).toThrow(/Blocked cloud call/);
    }
    expect(isAllowedLearningSearchGap("dbt")).toBe(true);
  });

  it("runs findLeaks for learningSearch skill-labels too", () => {
    const gaps = ["dbt"];
    const prompt = learningSearchPrompt(gaps, "skill practice") + "\nContact julia@example.com";
    const preview = buildCloudPreview({
      task: "learningSearch",
      title: "x",
      fields: [
        { label: "Gaps", value: "dbt" },
        { label: "Need tag", value: "skill practice" },
      ],
      prompt,
      model: "m",
      allowedGaps: gaps,
      ctx: { cvText: "" },
    });
    expect(findLeaks(prompt, {})).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "email" })]));
    expect(preview.leaks.some((l) => l.kind === "email")).toBe(true);
  });

  it("maps origin/stage to fixed need tags", () => {
    expect(learningSearchNeedTag({ origin: "cv_analysis" })).toBe("skill practice");
    expect(learningSearchNeedTag({ origin: "stage_template", stage: "CV screening" })).toBe("CV screening");
    expect(learningSearchNeedTag({ origin: "your_notes", stage: "Technical Interview" })).toBe(
      "technical interview practice",
    );
  });
});
