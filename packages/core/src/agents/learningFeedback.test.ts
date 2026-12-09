import { describe, expect, it } from "vitest";
import { skillId } from "./ids.ts";
import {
  allLearningFeedbackUserStrings,
  appendFeedbackQuestion,
  buildLearningFeedbackDoc,
  differentTipsIntro,
  FEEDBACK_QUESTION,
  feedbackAck,
  feedbackRatingChips,
  feedbackReasonChips,
  feedbackSourceFromText,
  isFinalLearningFeedback,
  parseLearningFeedbackText,
  shouldAskTipFeedback,
  wrongTopicAck,
} from "./learningFeedback.ts";
import { buildLearningPlan } from "./learningPlan.ts";
import type { WeaknessDoc } from "./model.ts";

function w(label: string, kind: WeaknessDoc["kind"]): WeaknessDoc {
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
    reportedBy: { interviewCoach: 1 },
    occurrences: 1,
    lastSeenAt: 1,
    refs: ["a1"],
    evidence: [
      {
        applicationId: "a1",
        company: "Siemens (demo)",
        stage: "CV screening",
        origin: "stage_template",
        at: 1,
      },
    ],
  };
}

describe("learning tip feedback (Phase 1)", () => {
  it("asks only when the plan has resources and is not yet rated", () => {
    const plan = buildLearningPlan({
      rejectedCount: 1,
      weaknesses: [w("Tailoring to the job", "communication")],
    });
    expect(plan.uniqueResources.length).toBeGreaterThan(0);
    expect(shouldAskTipFeedback(plan, [])).toBe(true);
    expect(shouldAskTipFeedback(plan, [plan.id])).toBe(false);
    expect(shouldAskTipFeedback(buildLearningPlan({ rejectedCount: 0, weaknesses: [] }), [])).toBe(false);
  });

  it("appends the feedback question once", () => {
    const md = appendFeedbackQuestion("**What to learn next**\n\nTips here.");
    expect(md).toContain(FEEDBACK_QUESTION);
    expect(appendFeedbackQuestion(md).split(FEEDBACK_QUESTION)).toHaveLength(2);
  });

  it("exposes rating and reason chips in plain English", () => {
    expect(feedbackRatingChips().map((c) => c.label)).toEqual([
      "Yes, helpful",
      "Not really",
      "Show me different ones",
    ]);
    expect(feedbackReasonChips().some((c) => c.label === "Skip")).toBe(true);
  });

  it("parses chip and typed feedback (EN + DE)", () => {
    expect(parseLearningFeedbackText("Yes, helpful")?.rating).toBe("helpful");
    expect(parseLearningFeedbackText("that helped")?.rating).toBe("helpful");
    expect(parseLearningFeedbackText("hilfreich")?.rating).toBe("helpful");
    expect(parseLearningFeedbackText("Not really")?.rating).toBe("not_helpful");
    expect(parseLearningFeedbackText("nicht hilfreich")?.rating).toBe("not_helpful");
    expect(parseLearningFeedbackText("too basic")?.reason).toBe("too_basic");
    expect(parseLearningFeedbackText("zu einfach")?.reason).toBe("too_basic");
    expect(parseLearningFeedbackText("these are too long")?.reason).toBe("too_long");
    expect(parseLearningFeedbackText("Show me different ones")?.rating).toBe("different");
    expect(parseLearningFeedbackText("zeig mir andere")?.rating).toBe("different");
    expect(parseLearningFeedbackText("Skip", "reason")?.skipReason).toBe(true);
    expect(parseLearningFeedbackText("Prefer articles", "format")?.preferredFormat).toBe("article");
    expect(parseLearningFeedbackText("Show my top matches")).toBeNull();
  });

  it("acks in plain English without developer words", () => {
    expect(feedbackAck({ rating: "not_helpful", reason: "too_basic" })).toBe(
      "Thanks, I'll skip those and look for something more in-depth next time.",
    );
    expect(differentTipsIntro(["Quantifying impact"], "too_basic")).toBe(
      "Here are different tips for Quantifying impact (you said the last ones were too basic):",
    );
    for (const line of allLearningFeedbackUserStrings()) {
      expect(line).not.toMatch(/Mira|local graph|sync|interviewCoach|freemium|agents\b/i);
    }
  });

  it("builds a final feedback doc (ids + enums only) and treats Skip as final not_helpful", () => {
    expect(isFinalLearningFeedback({ rating: "not_helpful" })).toBe(false);
    expect(isFinalLearningFeedback({ rating: "not_helpful", reason: "format" })).toBe(false);
    expect(isFinalLearningFeedback({ rating: "not_helpful", skipReason: true })).toBe(true);
    expect(isFinalLearningFeedback({ rating: "helpful" })).toBe(true);

    const doc = buildLearningFeedbackDoc({
      uid: "u1",
      planId: "plan_1",
      gapIds: ["gap_tailoring-to-the-job"],
      gapLabels: ["Tailoring to the job"],
      resourceIds: ["mit-resumes"],
      formats: ["article"],
      rating: "not_helpful",
      reason: "too_basic",
      source: "chip",
      now: 1,
    });
    expect(doc).toMatchObject({
      uid: "u1",
      planId: "plan_1",
      rating: "not_helpful",
      reason: "too_basic",
      source: "chip",
      resourceIds: ["mit-resumes"],
    });
    expect(JSON.stringify(doc)).not.toMatch(/http|Siemens|interview notes/i);
    expect(feedbackSourceFromText("Yes, helpful")).toBe("chip");
    expect(feedbackSourceFromText("that helped a lot")).toBe("text");
    expect(wrongTopicAck({ origin: "stage_template", company: "Siemens (demo)", stage: "CV screening" })).toMatch(
      /CV screening rejection at Siemens \(demo\)/,
    );
    expect(wrongTopicAck({ origin: "your_notes" })).toMatch(/interview notes/);
    expect(differentTipsIntro(["Quantifying impact"], "too_basic")).toMatch(/too basic/);
  });
});
