import { describe, expect, it } from "vitest";
import { emptyFocus, type ConversationFocus } from "../context.ts";
import { resolveFollowUp } from "../resolveFollowUp.ts";

const companies = ["Siemens", "SAP", "Zalando"];

function focus(partial: Partial<ConversationFocus>): ConversationFocus {
  return {
    ...emptyFocus(),
    lastTurnAt: Date.now(),
    turnsSinceFocus: 1,
    ...partial,
  };
}

/** Appendix follow-ups: previous answer → phrase → expected resolution. Target ≥ 10/13. */
const CASES: Array<{
  name: string;
  focus: ConversationFocus;
  phrase: string;
  expect: (r: NonNullable<ReturnType<typeof resolveFollowUp>>) => boolean;
}> = [
  {
    name: "ordinal second from top matches",
    focus: focus({
      lastAgent: "jobScout",
      lastIntent: "top_matches",
      lastListItems: [
        { label: "Role A at Acme", ref: "j1", company: "Acme" },
        { label: "Role B at Contoso", ref: "j2", company: "Contoso" },
      ],
    }),
    phrase: "and the second one?",
    expect: (r) => r.decision.args.listRef === "j2" && r.note.includes("resolved from context"),
  },
  {
    name: "cv tips for focused list item",
    focus: focus({
      lastAgent: "jobScout",
      lastIntent: "top_matches",
      lastListItems: [{ label: "Data Analyst at Zalando", ref: "j9", company: "Zalando" }],
    }),
    phrase: "make my cv fit that one",
    expect: (r) => r.decision.agent === "jobScout" && r.decision.intent === "cv_tips",
  },
  {
    name: "interview for focused company",
    focus: focus({ lastAgent: "tracker", lastIntent: "legacy", lastCompany: "SAP" }),
    phrase: "and when is the interview?",
    expect: (r) => r.decision.agent === "tracker" && r.decision.args.company === "SAP",
  },
  {
    name: "period on last tracker list",
    focus: focus({ lastAgent: "tracker", lastIntent: "legacy" }),
    phrase: "what about last week?",
    expect: (r) => r.decision.args.period === "last week" || r.note.includes("last week"),
  },
  {
    name: "yes do it accepts Writer offer",
    focus: focus({
      lastAgent: "followUp",
      lastIntent: "stale",
      lastCompany: "Siemens",
      lastOffer: { label: "Draft a nudge", value: "Draft a nudge", to: "writer", intent: "follow_up_email", args: { company: "Siemens" } },
    }),
    phrase: "yes do it",
    expect: (r) => r.decision.agent === "writer" && r.decision.intent === "follow_up_email",
  },
  {
    name: "draft for first stale item",
    focus: focus({
      lastAgent: "followUp",
      lastIntent: "stale",
      lastListItems: [
        { label: "Analyst at SAP", ref: "a1", company: "SAP" },
        { label: "PM at Zalando", ref: "a2", company: "Zalando" },
      ],
    }),
    phrase: "draft it for the first one",
    expect: (r) => r.decision.agent === "followUp" && Boolean(r.decision.followUps?.[0]),
  },
  {
    name: "make cover letter shorter",
    focus: focus({ lastAgent: "writer", lastIntent: "cover_letter", lastDraftRef: "draft1", lastCompany: "SAP" }),
    phrase: "make it shorter",
    expect: (r) => r.decision.agent === "writer" && r.decision.args.style === "shorter",
  },
  {
    name: "more casual rewrite",
    focus: focus({ lastAgent: "writer", lastIntent: "cover_letter", lastDraftRef: "draft1" }),
    phrase: "more casual please",
    expect: (r) => r.decision.args.style === "casual",
  },
  {
    name: "fintech filter on rejection review",
    focus: focus({ lastAgent: "manager", lastIntent: "general", lastGraphKind: "whatWentWrong", lastPeriod: "all history" }),
    phrase: "and what about fintech?",
    expect: (r) => r.decision.args.graphKind === "whatWentWrong" && r.decision.args.industry === "FinTech",
  },
  {
    name: "which ones expands evidence",
    focus: focus({ lastAgent: "manager", lastIntent: "general", lastGraphKind: "whatWentWrong" }),
    phrase: "which ones?",
    expect: (r) => r.decision.args.expandEvidence === true,
  },
  {
    name: "same coach intent for SAP",
    focus: focus({ lastAgent: "interviewCoach", lastIntent: "from_application", lastCompany: "Siemens" }),
    phrase: "and for the SAP one?",
    expect: (r) => r.decision.agent === "interviewCoach" && r.decision.args.company === "SAP",
  },
  {
    name: "learning video format",
    focus: focus({ lastAgent: "learningCoach", lastIntent: "recommend" }),
    phrase: "anything shorter, like a video?",
    expect: (r) => r.decision.agent === "learningCoach" && r.decision.args.format === "video",
  },
  {
    name: "rewrite after optimizer",
    focus: focus({ lastAgent: "optimizer", lastIntent: "evaluate", lastDraftRef: "paste1" }),
    phrase: "ok rewrite it then",
    expect: (r) => (r.decision.agent === "writer" || r.decision.agent === "optimizer") && r.decision.args.rewrite === true,
  },
  {
    name: "watch instead after learning",
    focus: focus({
      lastAgent: "learningCoach",
      lastIntent: "recommend",
      lastLearningPlanId: "plan1",
      lastLearningGapLabels: ["dbt"],
    }),
    phrase: "Something I can watch instead?",
    expect: (r) => r.decision.agent === "learningCoach" && r.decision.args.format === "video",
  },
  {
    name: "yep send that version after writer",
    focus: focus({
      lastAgent: "writer",
      lastIntent: "cover_letter",
      lastCompany: "Zalando",
      lastOffer: {
        label: "Use this version",
        value: "Use this version",
        to: "writer",
        intent: "cover_letter",
        args: { company: "Zalando" },
      },
    }),
    phrase: "Yep, send that version",
    expect: (r) => r.decision.agent === "writer" && /accepted offer/i.test(r.note),
  },
  {
    name: "their interview process after company focus",
    focus: focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastCompany: "N26",
      lastGraphKind: "everythingForCompany",
    }),
    phrase: "What about their interview process?",
    expect: (r) => r.decision.agent === "interviewCoach" && r.decision.args.company === "N26",
  },
  {
    name: "cv tips for this role after top matches",
    focus: focus({
      lastAgent: "jobScout",
      lastIntent: "top_matches",
      lastCompany: "Tempelhof Health",
      lastListItems: [{ label: "Product Analyst at Tempelhof Health", ref: "j1", company: "Tempelhof Health" }],
    }),
    phrase: "Can you tell me what to tweak on my CV for this role?",
    expect: (r) => r.decision.agent === "jobScout" && r.decision.intent === "cv_tips",
  },
  {
    name: "stages after Miro company focus",
    focus: focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastCompany: "Miro",
      lastGraphKind: "everythingForCompany",
    }),
    phrase: "How many stages do they usually have?",
    expect: (r) => r.decision.agent === "interviewCoach" && r.decision.args.company === "Miro",
  },
];

describe("Phase 3 follow-up resolver", () => {
  it("resolves ≥14/18 appendix follow-ups from ConversationFocus", () => {
    let hits = 0;
    const misses: string[] = [];
    for (const c of CASES) {
      const r = resolveFollowUp(c.phrase, c.focus, { companies });
      if (r && c.expect(r)) hits++;
      else misses.push(`${c.name}: ${r ? r.note : "null"}`);
    }
    if (hits < 14) console.error(misses.join("\n"));
    expect(hits).toBeGreaterThanOrEqual(14);
    expect(CASES).toHaveLength(18);
  });

  it("ignores follow-ups when focus is stale or topic clearly changes", () => {
    const f = focus({ lastAgent: "writer", lastIntent: "cover_letter", turnsSinceFocus: 9 });
    expect(resolveFollowUp("make it shorter", f, { companies })).toBeNull();
    const fresh = focus({ lastAgent: "followUp", lastIntent: "stale", lastCompany: "SAP" });
    expect(resolveFollowUp("Write a cover letter for Siemens", fresh, { companies })).toBeNull();
  });

  it("keeps last week when filtering a period review follow-up", () => {
    const f = focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastGraphKind: "whatWentWrong",
      lastPeriod: "last week",
    });
    const r = resolveFollowUp("and what about fintech?", f, { companies });
    expect(r?.decision.args).toMatchObject({
      graphKind: "whatWentWrong",
      industry: "FinTech",
      period: "last week",
    });
  });

  it("elliptical period follow-ups re-run the review for month / overall", () => {
    const f = focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastGraphKind: "whatWentWrong",
      lastPeriod: "last week",
    });
    expect(resolveFollowUp("and for the month?", f, { companies })?.decision.args).toMatchObject({
      graphKind: "whatWentWrong",
      period: "last 30 days",
    });
    expect(resolveFollowUp("and this month?", f, { companies })?.decision.args.period).toBe("last 30 days");
    expect(resolveFollowUp("und im letzten Monat?", f, { companies })?.decision.args.period).toBe(
      "last 30 days",
    );
    expect(resolveFollowUp("and overall?", f, { companies })?.decision.args.period).toBe("all history");
  });

  it("does not hijack normal messages that merely mention month/week/everything", () => {
    const f = focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastGraphKind: "whatWentWrong",
      lastPeriod: "last week",
    });
    expect(resolveFollowUp("my Siemens interview moved to next month", f, { companies })).toBeNull();
    expect(resolveFollowUp("Ist alles gut?", f, { companies })).toBeNull();
    // After a review, list everything applied (tracker) — never create.
    expect(resolveFollowUp("show me everything I applied to", f, { companies })?.decision.agent).toBe("tracker");
    // New focus ask — not an elliptical period switch.
    expect(resolveFollowUp("what should I focus on this month?", f, { companies })).toBeNull();
  });

  it("explains the last industry breakdown instead of filtering or creating", () => {
    const f = focus({
      lastAgent: "manager",
      lastIntent: "general",
      lastGraphKind: "rejectionsByIndustry",
      lastAnswer: {
        kind: "rejectionsByIndustry",
        period: "all history",
        rows: [
          { key: "Software", applications: 9, rejections: 7, open: 2, reachedInterview: 1, rate: 7 / 9 },
          { key: "FinTech", applications: 7, rejections: 6, open: 1, reachedInterview: 0, rate: 6 / 7 },
        ],
        totals: { applications: 25, rejections: 22, open: 3, rate: 22 / 25 },
        at: Date.now(),
      },
    });
    const r = resolveFollowUp(
      "so do you think software is not good field for me, or i just applied there the most?",
      f,
      { companies },
    );
    expect(r?.decision.intent).toBe("explain_last");
    expect(r?.decision.agent).toBe("manager");
    expect(resolveFollowUp("is FinTech better for me?", f, { companies })?.decision.intent).toBe("explain_last");
    expect(resolveFollowUp("which industry should I focus on then?", f, { companies })?.decision.args.graphKind).toBe(
      "whereToFocus",
    );
  });

  it("elliptical period after learning switches learning scope", () => {
    const f = focus({
      lastAgent: "learningCoach",
      lastIntent: "recommend",
      lastPeriod: "last week",
      lastLearningPlanId: "plan1",
    });
    expect(resolveFollowUp("and for the month?", f, { companies })?.decision).toMatchObject({
      agent: "learningCoach",
      intent: "recommend",
      args: { period: "last 30 days" },
    });
  });
});
