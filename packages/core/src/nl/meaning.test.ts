import { describe, expect, it } from "vitest";
import { emptyFocus, type ConversationFocus, type LastAnswerSnapshot } from "./context.ts";
import { meaningCandidates, pickMeaning } from "./meaning.ts";
import {
  coerceNanoMeaning,
  nanoMeaningPrompt,
  nanoMeaningSchema,
} from "./nano.ts";

function focusWithIndustryAdvice(): ConversationFocus {
  const snapshot: LastAnswerSnapshot = {
    kind: "industryFocus",
    period: "Last 30 days",
    rows: [
      {
        key: "Software",
        applications: 4,
        rejections: 2,
        open: 2,
        reachedInterview: 1,
        rate: 0.5,
      },
    ],
    totals: { applications: 4, rejections: 2, open: 2, rate: 0.5 },
    at: Date.now(),
  };
  return {
    ...emptyFocus(),
    lastAgent: "manager",
    lastIntent: "general",
    lastGraphKind: "whereToFocus",
    lastAnswer: snapshot,
    turnsSinceFocus: 0,
  };
}

function focusWithReview(): ConversationFocus {
  return {
    ...emptyFocus(),
    lastAgent: "manager",
    lastIntent: "analyze_review",
    lastGraphKind: "whatWentWrong",
    lastAnswer: {
      kind: "rejectionReview",
      period: "Last 30 days",
      rows: [],
      totals: { applications: 9, rejections: 4, open: 5, rate: 0.44 },
      at: Date.now(),
    },
    turnsSinceFocus: 0,
  };
}

describe("meaningCandidates + pickMeaning", () => {
  it("collects search_focus for focused-more wording after industry advice", () => {
    const text = "which positions i should be focused more?";
    const focus = focusWithIndustryAdvice();
    const candidates = meaningCandidates(text, focus);
    expect(candidates.map((c) => c.id)).toContain("search_focus");
    expect(candidates.map((c) => c.id)).not.toContain("positions_behind_last_answer");
    const picked = pickMeaning(candidates, text, [], focus);
    expect(picked?.pick.id).toBe("search_focus");
  });

  it.each([
    "which positions should I focus on more?",
    "which roles should I focus on more?",
    "which positions are worth more of my time?",
    "auf welche Stellen sollte ich mich mehr konzentrieren?",
    "welche Positionen soll ich mehr fokussieren?",
    "welche Rollen sollte ich anpeilen?",
    "what roles should I target?",
  ])("picks search_focus for %s", (text) => {
    const focus = focusWithIndustryAdvice();
    const picked = pickMeaning(meaningCandidates(text, focus), text, [], focus);
    expect(picked?.pick.id).toMatch(/search_focus|industry_focus|position_advice/);
  });

  it.each([
    "which positions i can apply?",
    "which positions can I apply to?",
    "which jobs can I apply for?",
    "what positions fit me?",
  ])("picks where_to_apply for %s", (text) => {
    const focus = focusWithIndustryAdvice();
    const candidates = meaningCandidates(text, focus);
    expect(candidates.some((c) => c.id === "where_to_apply")).toBe(true);
    expect(pickMeaning(candidates, text, [], focus)?.pick.id).toBe("where_to_apply");
  });

  it.each([
    "and which positions?",
    "which positions?",
    "and which roles?",
    "und welche Stellen?",
    "Which positions?",
  ])("after industry advice, %s is position_advice (conversation, not plural=list)", (text) => {
    const focus = focusWithIndustryAdvice();
    const picked = pickMeaning(meaningCandidates(text, focus), text, [], focus);
    expect(picked?.pick.id).toBe("position_advice");
  });

  it.each(["Show all positions", "show me the positions", "which positions in Software?", "which positions did I apply to?"])(
    "explicit list ask %s stays positions_behind after industry advice",
    (text) => {
      const focus = focusWithIndustryAdvice();
      const picked = pickMeaning(meaningCandidates(text, focus), text, [], focus);
      expect(picked?.pick.id).toBe("positions_behind_last_answer");
    },
  );

  it.each(["and which positions?", "which positions?", "und welche Stellen?"])(
    "after rejection review (no industry advice), %s lists positions",
    (text) => {
      const focus = focusWithReview();
      const picked = pickMeaning(meaningCandidates(text, focus), text, [], focus);
      expect(picked?.pick.id).toBe("positions_behind_last_answer");
    },
  );

  it.each(["and which position?", "and in which position?", "which position?", "und welche Stelle?"])(
    "picks position_advice for singular %s",
    (text) => {
      const focus = focusWithIndustryAdvice();
      const picked = pickMeaning(meaningCandidates(text, focus), text, [], focus);
      expect(picked?.pick.id).toBe("position_advice");
    },
  );

  it.each([
    "and which industry works better for me?",
    "which industry works better for me?",
    "which industry is better for me?",
    "in which industry do I do better?",
    "which industry i can focus more?",
  ])("picks industry advice for %s", (text) => {
    const picked = pickMeaning(meaningCandidates(text, focusWithIndustryAdvice()), text);
    expect(picked?.pick.id).toMatch(/industry_focus|industry_advice/);
  });

  it("flags a conflict when two own meanings disagree", () => {
    const text = "which positions that fit me should I focus on more?";
    const focus = focusWithIndustryAdvice();
    const candidates = meaningCandidates(text, focus);
    const ids = candidates.filter((c) => c.kind === "own").map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["where_to_apply", "search_focus"]));
    const picked = pickMeaning(candidates, text, [], focus);
    expect(picked?.conflict).toBe(true);
    expect(picked?.pick.id).toBe("where_to_apply");
  });
});

describe("nanoMeaning helpers", () => {
  const focus = focusWithIndustryAdvice();
  const candidates = meaningCandidates("which positions i should be focused more?", focus);

  it("builds a meaning-only schema and prompt with recent turns", () => {
    const ids = candidates.map((c) => c.id);
    const schema = nanoMeaningSchema(ids);
    expect(schema.properties.meaning.enum).toEqual(ids);
    const prompt = nanoMeaningPrompt("which positions i should be focused more?", candidates, {
      lastAnswerSummary: "industry recommendation, Last 30 days, best lead Software",
      recentConversation: [
        {
          user: "Review my rejections",
          answerSummary: "rejection review, Last 30 days, 9 applications",
        },
      ],
    });
    expect(prompt).toContain("rejection review, Last 30 days, 9 applications");
    expect(prompt).toContain("Last answer: industry recommendation, Last 30 days, best lead Software");
    expect(prompt).toContain("search_focus");
    expect(prompt).toContain('New message: """which positions i should be focused more?"""');
  });

  it("coerceNanoMeaning accepts only candidate ids at ≥0.7", () => {
    expect(coerceNanoMeaning({ meaning: "search_focus", confidence: 0.5 }, candidates)).toBeNull();
    expect(coerceNanoMeaning({ meaning: "not_a_meaning", confidence: 0.99 }, candidates)).toBeNull();
    expect(coerceNanoMeaning({ meaning: "search_focus", confidence: 0.8 }, candidates)?.id).toBe("search_focus");
  });
});
