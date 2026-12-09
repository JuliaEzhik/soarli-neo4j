import { describe, expect, it } from "vitest";
import { buildLearningFeedbackDoc } from "./learningFeedback.ts";
import { buildLearningPlan } from "./learningPlan.ts";
import type { LearningFeedbackDoc, WeaknessDoc } from "./model.ts";
import { deriveTipPreferences, feedbackForScope } from "./optimizer.ts";
import { skillId } from "./ids.ts";

function w(label: string, apps: string[]): WeaknessDoc {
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
    reportedBy: { interviewCoach: apps.length },
    occurrences: apps.length,
    lastSeenAt: 1,
    refs: apps,
    evidence: apps.map((applicationId, i) => ({
      applicationId,
      company: `Co${i}`,
      origin: "your_notes" as const,
      at: 1,
    })),
  };
}

describe("Phase 5 — tip preferences stay separate from evidence", () => {
  it("stores scopePeriod on feedback docs", () => {
    const doc = buildLearningFeedbackDoc({
      uid: "u1",
      planId: "plan_1",
      gapIds: ["sk_sql"],
      gapLabels: ["SQL"],
      resourceIds: ["sqlbolt"],
      formats: ["docs"],
      rating: "not_helpful",
      reason: "too_basic",
      source: "chip",
      now: 100,
      scopePeriod: "last week",
      scopeRejectionIds: ["a1"],
    });
    expect(doc.scopePeriod).toBe("last week");
    expect(doc.scopeRejectionIds).toEqual(["a1"]);
  });

  it("deriveTipPreferences only uses matching (or legacy) scope rows for ranking", () => {
    const weekOnly: LearningFeedbackDoc = buildLearningFeedbackDoc({
      uid: "u1",
      planId: "p_week",
      gapIds: ["g1"],
      gapLabels: ["SQL"],
      resourceIds: ["res_week"],
      formats: ["article"],
      rating: "not_helpful",
      source: "chip",
      now: 1,
      scopePeriod: "last week",
    });
    const allHistory: LearningFeedbackDoc = buildLearningFeedbackDoc({
      uid: "u1",
      planId: "p_all",
      gapIds: ["g1"],
      gapLabels: ["SQL"],
      resourceIds: ["res_all"],
      formats: ["course"],
      rating: "not_helpful",
      source: "chip",
      now: 2,
      scopePeriod: "all history",
    });
    const scoped = feedbackForScope([weekOnly, allHistory], { scopePeriod: "last week" });
    expect(scoped.map((d) => d.resourceIds[0])).toEqual(["res_week"]);
    const prefs = deriveTipPreferences([weekOnly, allHistory], { scopePeriod: "last week" });
    expect(prefs.excludedResourceIds).toContain("res_week");
    expect(prefs.excludedResourceIds).not.toContain("res_all");
  });

  it("preferences re-rank resources but never change evidence levels or counts", () => {
    const weaknesses = [w("SQL", ["a1", "a2", "a3"])];
    const base = buildLearningPlan({ rejectedCount: 3, weaknesses, forChat: true });
    expect(base.items[0]?.level).toBe("pattern");
    expect(base.items[0]?.count).toBe(3);

    const prefs = deriveTipPreferences([
      buildLearningFeedbackDoc({
        uid: "u1",
        planId: base.id,
        gapIds: [base.items[0]!.gap.gapId],
        gapLabels: ["SQL"],
        resourceIds: base.uniqueResources.map((r) => r.resource.id),
        formats: base.uniqueResources.map((r) => r.resource.format),
        rating: "not_helpful",
        reason: "too_basic",
        source: "chip",
        now: 10,
        scopePeriod: "all history",
      }),
    ]);
    const ranked = buildLearningPlan({
      rejectedCount: 3,
      weaknesses,
      forChat: true,
      preferences: prefs,
      excludeResourceIds: prefs.excludedResourceIds,
    });
    expect(ranked.items[0]?.level).toBe("pattern");
    expect(ranked.items[0]?.count).toBe(3);
    expect(ranked.items[0]?.gap.label).toBe("SQL");
  });
});
