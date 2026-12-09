/**
 * Phase 6 checklist for tip feedback: chips, NL, Skip, preferences, exhausted, no fetch.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { skillId } from "./ids.ts";
import {
  allLearningFeedbackUserStrings,
  buildLearningFeedbackDoc,
  parseLearningFeedbackText,
} from "./learningFeedback.ts";
import { buildLearningPlan, exhaustedTipsMessage } from "./learningPlan.ts";
import type { LearningFeedbackDoc, WeaknessDoc, WeaknessEvidenceOrigin } from "./model.ts";
import { deriveTipPreferences } from "./optimizer.ts";
import { emptyFocus } from "../nl/context.ts";
import { resolveFollowUp } from "../nl/resolveFollowUp.ts";

function w(label: string, kind: WeaknessDoc["kind"], apps = 1): WeaknessDoc {
  const id = skillId(label, kind);
  const evidence = Array.from({ length: apps }, (_, i) => {
    const origin: WeaknessEvidenceOrigin = kind === "communication" ? "stage_template" : "your_notes";
    return {
      applicationId: `a${i + 1}`,
      company: `Co${i + 1}`,
      stage: kind === "communication" ? "CV screening" : undefined,
      origin,
      at: i + 1,
    };
  });
  return {
    id,
    uid: "u1",
    createdAt: 1,
    source: "interviewCoach",
    engine: "rules",
    skillId: id,
    label,
    kind,
    reportedBy: { interviewCoach: apps },
    occurrences: apps,
    lastSeenAt: 1,
    refs: evidence.map((e) => e.applicationId),
    evidence,
  };
}

describe("Phase 6 — learning tip feedback checklist", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("typed feedback phrases resolve only with a learning plan in focus", () => {
    const withPlan = {
      ...emptyFocus(),
      lastAgent: "learningCoach" as const,
      lastIntent: "recommend",
      turnsSinceFocus: 0,
      lastLearningPlanId: "plan_1",
      lastLearningResourceIds: ["mit-resumes"],
      lastLearningFormats: ["article"],
      lastLearningGapIds: [skillId("Tailoring to the job", "communication")],
      lastLearningGapLabels: ["Tailoring to the job"],
      pendingLearningFeedback: "rate" as const,
    };
    for (const phrase of ["not useful", "too basic", "show me something else", "zeig mir andere"]) {
      const r = resolveFollowUp(phrase, withPlan, { companies: [] });
      expect(r?.decision.agent, phrase).toBe("learningCoach");
      expect(r?.decision.intent, phrase).toBe("feedback");
    }
    const noPlan = { ...withPlan, lastLearningPlanId: null, pendingLearningFeedback: null, lastAgent: "jobScout" as const };
    expect(resolveFollowUp("not useful", noPlan, { companies: [] })).toBeNull();
    expect(resolveFollowUp("zeig mir andere", noPlan, { companies: [] })).toBeNull();
    expect(parseLearningFeedbackText("show me something else")?.rating).toBe("different");
  });

  it("Skip is final not_helpful without a reason field", () => {
    const parsed = parseLearningFeedbackText("Skip", "reason");
    expect(parsed).toMatchObject({ rating: "not_helpful", skipReason: true });
    const doc = buildLearningFeedbackDoc({
      uid: "u1",
      planId: "plan_1",
      gapIds: ["gap_x"],
      gapLabels: ["X"],
      resourceIds: ["mit-resumes"],
      formats: ["article"],
      rating: "not_helpful",
      source: "chip",
      now: 1,
    });
    expect(doc.reason).toBeUndefined();
  });

  it("deriveTipPreferences: exclude, format scores, biases, later helpful clears", () => {
    const rows: LearningFeedbackDoc[] = [
      {
        id: "1",
        uid: "u1",
        createdAt: 1,
        planId: "p",
        gapIds: ["gap_q"],
        gapLabels: ["Q"],
        resourceIds: ["mit-resumes"],
        formats: ["article"],
        rating: "not_helpful",
        reason: "too_basic",
        source: "chip",
      },
      {
        id: "2",
        uid: "u1",
        createdAt: 2,
        planId: "p2",
        gapIds: ["gap_q"],
        gapLabels: ["Q"],
        resourceIds: ["r4ds"],
        formats: ["book"],
        rating: "not_helpful",
        reason: "too_long",
        source: "chip",
      },
      {
        id: "3",
        uid: "u1",
        createdAt: 3,
        planId: "p3",
        gapIds: ["gap_q"],
        gapLabels: ["Q"],
        resourceIds: ["mit-resumes"],
        formats: ["article"],
        rating: "helpful",
        source: "chip",
      },
    ];
    const prefs = deriveTipPreferences(rows);
    expect(prefs.excludedResourceIds).toEqual(["r4ds"]);
    expect(prefs.shownHelpfulIds).toContain("mit-resumes");
    expect(prefs.levelBias.gap_q).toBe(1);
    expect(prefs.lengthBias.gap_q).toBe(-1);
    expect(prefs.formatScore.book).toBe(-1);
  });

  it("next plan excludes rejected tips, prefers liked format; levels unchanged", () => {
    const weaknesses = [w("Tailoring to the job", "communication")];
    const before = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true });
    const levelBefore = before.items.map((i) => i.level);
    const prefs = deriveTipPreferences([
      {
        id: "1",
        uid: "u1",
        createdAt: 1,
        planId: before.id,
        gapIds: [skillId("Tailoring to the job", "communication")],
        gapLabels: ["Tailoring to the job"],
        resourceIds: before.uniqueResources.slice(0, 1).map((r) => r.resource.id),
        formats: ["article"],
        rating: "not_helpful",
        source: "chip",
      },
      {
        id: "2",
        uid: "u1",
        createdAt: 2,
        planId: "p2",
        gapIds: [skillId("Tailoring to the job", "communication")],
        gapLabels: ["Tailoring to the job"],
        resourceIds: ["harvard-cover-letter"],
        formats: ["article"],
        rating: "helpful",
        preferredFormat: "article",
        source: "chip",
      },
    ]);
    const after = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true, preferences: prefs });
    expect(after.uniqueResources.every((r) => !prefs.excludedResourceIds.includes(r.resource.id))).toBe(true);
    expect(after.items.map((i) => i.level)).toEqual(levelBefore);
    if (after.uniqueResources.length && prefs.preferredFormat) {
      // Prefer article when preferredFormat is article (all resume tips are articles — still no exclusion leak).
      expect(after.uniqueResources.every((r) => r.resource.format === "article" || r.resource.free)).toBe(true);
    }
  });

  it("catalogue exhausted → honest message; no invented urls", () => {
    const weaknesses = [w("SQL", "skill")];
    const first = buildLearningPlan({ rejectedCount: 1, weaknesses, forChat: true, maxResourcesTotal: 50 });
    const allIds = first.uniqueResources.map((r) => r.resource.id);
    // Exclude everything that matched, plus force exclude of common sql ids.
    const empty = buildLearningPlan({
      rejectedCount: 1,
      weaknesses,
      forChat: true,
      excludeResourceIds: allIds,
      preferences: { ...deriveTipPreferences([]), excludedResourceIds: allIds },
    });
    expect(empty.uniqueResources).toHaveLength(0);
    expect(empty.stateNote).toMatch(/I've shown all the tips I have for SQL/);
    expect(empty.stateNote).toBe(exhaustedTipsMessage(["SQL"]));
    expect(JSON.stringify(empty)).not.toMatch(/example\.com|localhost|http:\/\//i);
  });

  it("wrong topic preference never changes evidence level", () => {
    const weaknesses = [w("SQL", "skill", 3)];
    const before = buildLearningPlan({ rejectedCount: 3, weaknesses, forChat: true });
    expect(before.items[0]?.level).toBe("pattern");
    const prefs = deriveTipPreferences([
      {
        id: "1",
        uid: "u1",
        createdAt: 1,
        planId: before.id,
        gapIds: [skillId("SQL")],
        gapLabels: ["SQL"],
        resourceIds: ["sqlbolt"],
        formats: ["course"],
        rating: "not_helpful",
        reason: "wrong_topic",
        source: "chip",
      },
    ]);
    expect(prefs.wrongTopicGaps).toContain(skillId("SQL"));
    const after = buildLearningPlan({ rejectedCount: 3, weaknesses, forChat: true, preferences: prefs });
    expect(after.items[0]?.level).toBe("pattern");
    expect(after.items[0]?.count).toBe(3);
  });

  it("forbidden words stay out of user strings; feedback path never calls fetch", () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    for (const line of allLearningFeedbackUserStrings()) {
      expect(line).not.toMatch(/Mira|local graph|sync|interviewCoach|freemium|\bagents\b/i);
    }
    // Pure builders used during feedback — no network.
    buildLearningFeedbackDoc({
      uid: "u1",
      planId: "p",
      gapIds: [],
      gapLabels: [],
      resourceIds: ["sqlbolt"],
      formats: ["course"],
      rating: "helpful",
      source: "text",
      now: 1,
    });
    deriveTipPreferences([]);
    buildLearningPlan({ rejectedCount: 0, weaknesses: [] });
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
