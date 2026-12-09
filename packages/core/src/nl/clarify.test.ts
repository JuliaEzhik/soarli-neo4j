import { describe, expect, it } from "vitest";
import {
  buildClarification,
  focusAfterClarifyAsk,
  isAmbiguousUtterance,
  matchesClarifyChip,
} from "./clarify.ts";
import { emptyFocus } from "./context.ts";
import { NL_AMBIGUOUS, NL_COMPANIES } from "./corpus.ts";
import { routeByScoredRules } from "./score.ts";

const data = {
  companies: NL_COMPANIES,
  applications: [
    { company_name: "Siemens", vacancy_title: "Data Analyst", status: "applied" },
    { company_name: "SAP", vacancy_title: "PM", status: "rejected" },
  ],
  topJob: { company: "Zalando", title: "Analytics Engineer" },
  hasDraft: true,
};

describe("Phase 5 clarify", () => {
  it("treats appendix ambiguous phrases as clarify, help, or stated daily_plan — never silence", () => {
    expect(NL_AMBIGUOUS).toHaveLength(10);
    const outcomes: string[] = [];
    for (const phrase of NL_AMBIGUOUS) {
      const decision = routeByScoredRules(phrase, { companies: NL_COMPANIES });
      if (phrase === "help" || /^help$/i.test(phrase.trim())) {
        expect(decision.reason).toBe("help");
        outcomes.push("help");
        continue;
      }
      if (decision.intent === "daily_plan" && decision.confidence >= 0.7) {
        outcomes.push("daily_plan");
        continue;
      }
      const clar = buildClarification(phrase, emptyFocus(), data, decision);
      expect(clar, phrase).not.toBeNull();
      if (clar?.kind === "ask") {
        expect(clar.chips.length).toBeGreaterThanOrEqual(2);
        expect(clar.chips.length).toBeLessThanOrEqual(3);
        expect(clar.question.toLowerCase()).not.toBe("what would you like to do?");
        outcomes.push("ask");
      } else if (clar?.kind === "assume") {
        expect(clar.assumption).toMatch(/assumed|gehe von/i);
        outcomes.push("assume");
      }
    }
    expect(outcomes.filter((o) => o === "help")).toHaveLength(1);
    expect(outcomes.filter((o) => o === "daily_plan").length).toBeGreaterThanOrEqual(2);
    expect(outcomes.filter((o) => o === "ask").length).toBeGreaterThanOrEqual(6);
  });

  it("never repeats the same clarify question — second unclear assumes best guess", () => {
    const decision = routeByScoredRules("improve it", { companies: NL_COMPANIES });
    const first = buildClarification("improve it", emptyFocus(), data, decision);
    expect(first?.kind).toBe("ask");
    if (first?.kind !== "ask") return;
    const after = focusAfterClarifyAsk(emptyFocus(), first);
    const second = buildClarification("improve it", after, data, decision);
    expect(second?.kind).toBe("assume");
    if (second?.kind === "assume") {
      expect(second.viaText).toBe(first.bestGuess);
      expect(second.assumption).toMatch(/assumed/i);
    }
  });

  it("builds company chips from real company names", () => {
    const decision = routeByScoredRules("Siemens", { companies: NL_COMPANIES });
    const clar = buildClarification("Siemens", emptyFocus(), data, decision);
    expect(clar?.kind).toBe("ask");
    if (clar?.kind === "ask") {
      expect(clar.chips.map((c) => c.value)).toEqual([
        "Status of Siemens",
        "Follow up with Siemens",
        "Prep for Siemens",
      ]);
    }
  });

  it("matches pending chip values for the next turn", () => {
    const focus = emptyFocus();
    focus.pendingClarification = {
      question: "What about Siemens?",
      options: ["Status of Siemens", "Follow up with Siemens", "Prep for Siemens"],
    };
    expect(matchesClarifyChip("Status of Siemens", focus)).toBe("Status of Siemens");
    expect(matchesClarifyChip("something else", focus)).toBeNull();
  });

  it("does not mark help / daily plan as ambiguous", () => {
    expect(isAmbiguousUtterance("help")).toBe(false);
    expect(isAmbiguousUtterance("what should I do today")).toBe(false);
    expect(isAmbiguousUtterance("improve it")).toBe(true);
  });
});
