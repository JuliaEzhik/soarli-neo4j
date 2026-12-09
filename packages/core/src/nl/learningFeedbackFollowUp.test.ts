import { describe, expect, it } from "vitest";
import { emptyFocus, type ConversationFocus } from "./context.ts";
import { resolveFollowUp } from "./resolveFollowUp.ts";

function focus(partial: Partial<ConversationFocus>): ConversationFocus {
  return {
    ...emptyFocus(),
    lastAgent: "learningCoach",
    lastIntent: "recommend",
    turnsSinceFocus: 0,
    lastTurnAt: Date.now(),
    lastLearningPlanId: "plan_abc",
    lastLearningResourceIds: ["mit-resumes", "harvard-resume"],
    lastLearningFormats: ["article"],
    lastLearningGapIds: ["gap_tailoring-to-the-job"],
    lastLearningGapLabels: ["Tailoring to the job"],
    pendingLearningFeedback: "rate",
    ...partial,
  };
}

describe("resolveFollowUp — learning tip feedback", () => {
  it("routes tip ratings to learningCoach/feedback when a plan is pending", () => {
    for (const phrase of [
      "Yes, helpful",
      "that helped",
      "Not really",
      "not useful",
      "nicht hilfreich",
      "Show me different ones",
      "show me something else",
      "zeig mir andere",
    ]) {
      const r = resolveFollowUp(phrase, focus({}), { companies: ["Siemens"] });
      expect(r?.decision.agent, phrase).toBe("learningCoach");
      expect(r?.decision.intent, phrase).toBe("feedback");
      expect(r?.decision.args.planId, phrase).toBe("plan_abc");
      expect(r?.decision.args.resourceIds).toEqual(["mit-resumes", "harvard-resume"]);
    }
  });

  it("routes reason chips when waiting for what was off", () => {
    const r = resolveFollowUp("Too basic", focus({ pendingLearningFeedback: "reason" }), { companies: [] });
    expect(r?.decision.args.rating).toBe("not_helpful");
    expect(r?.decision.args.reason).toBe("too_basic");
  });

  it("does not treat feedback phrases as tip ratings without a learning plan in focus", () => {
    const plain = focus({
      lastLearningPlanId: null,
      pendingLearningFeedback: null,
      lastAgent: "jobScout",
      lastIntent: "top_matches",
    });
    expect(resolveFollowUp("that helped", plain, { companies: [] })).toBeNull();
    expect(resolveFollowUp("too basic", plain, { companies: [] })).toBeNull();
  });
});
