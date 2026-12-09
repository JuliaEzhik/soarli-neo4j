import { describe, expect, it } from "vitest";
import { routeByRules } from "../../agents/router.ts";
import { buildClarification } from "../clarify.ts";
import { emptyFocus } from "../context.ts";
import { NL_COMPANIES } from "../corpus.ts";
import { classifyRejectionIntent, detectGraphRead, maybeRejectionReview } from "../rejectionIntent.ts";

const companies = NL_COMPANIES;

describe("Phase 6 rejection intent", () => {
  it("routes cross-application review phrases to whatWentWrong", () => {
    const phrases = [
      "What should I improve based on my rejections?",
      "why do I keep getting rejected?",
      "what can I do better after all these rejections?",
      "is there a pattern in my rejections",
      "how can i get fewer rejections",
      "what do all my no's have in common",
      "what should I learn from my rejections?",
      "warum bekomme ich ständig Absagen?",
    ];
    for (const phrase of phrases) {
      const d = routeByRules(phrase, { companies });
      expect(d.agent, phrase).toBe("manager");
      expect(d.args.graphKind, phrase).toBe("whatWentWrong");
      expect(detectGraphRead(phrase, { companies }), phrase).toBe("whatWentWrong");
    }
  });

  it("treats diagnose-without-noun as maybe (clarify when she has rejections)", () => {
    expect(classifyRejectionIntent("where am I going wrong?", { companies }).kind).toBe("maybe");
    expect(maybeRejectionReview("where am I going wrong?")).toBe(true);
    expect(detectGraphRead("where am I going wrong?", { companies })).toBeNull();

    const decision = routeByRules("where am I going wrong?", { companies });
    const withRejections = buildClarification(
      "where am I going wrong?",
      emptyFocus(),
      { companies, rejectedCount: 3, maybeRejection: true },
      decision,
    );
    expect(withRejections?.kind).toBe("ask");
    if (withRejections?.kind === "ask") {
      expect(withRejections.chips.map((c) => c.value)).toEqual([
        "Review my rejections",
        "Improve my CV",
        "Something else",
      ]);
    }

    const none = buildClarification(
      "where am I going wrong?",
      emptyFocus(),
      { companies, rejectedCount: 0, maybeRejection: true },
      decision,
    );
    expect(none?.kind).toBe("ask");
    if (none?.kind === "ask") {
      expect(none.chips[0].value).not.toBe("Review my rejections");
    }
  });

  it("keeps hard negatives off the review path", () => {
    expect(routeByRules("I got rejected by Siemens", { companies }).agent).toBe("tracker");
    expect(routeByRules("why was i rejected by Siemens", { companies })).toMatchObject({
      agent: "interviewCoach",
      intent: "from_application",
    });
    expect(routeByRules("improve my CV", { companies }).agent).toBe("jobScout");
    expect(routeByRules("which industries reject me most", { companies }).args.graphKind).toBe("rejectionsByIndustry");
    expect(detectGraphRead("and what about fintech?", { companies })).toBeNull();
  });

  it("maps Review my rejections chip back to whatWentWrong", () => {
    expect(detectGraphRead("Review my rejections", { companies })).toBe("whatWentWrong");
    expect(routeByRules("Review my rejections", { companies }).args.graphKind).toBe("whatWentWrong");
  });
});
