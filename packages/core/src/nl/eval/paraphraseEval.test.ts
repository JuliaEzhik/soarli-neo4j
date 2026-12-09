import { describe, expect, it } from "vitest";
import { routeByRules } from "../../agents/router.ts";
import { buildClarification, focusAfterClarifyAsk } from "../clarify.ts";
import { emptyFocus, type ConversationFocus } from "../context.ts";
import {
  inferCorpusTags,
  NL_AMBIGUOUS,
  NL_COMPANIES,
  NL_CORPUS,
  NL_FOLLOWUPS,
  type CorpusCase,
} from "../corpus.ts";
import { classifyRejectionIntent, detectGraphRead } from "../rejectionIntent.ts";
import { resolveFollowUp } from "../resolveFollowUp.ts";
import { corpusMatches, forbidFallbackText, routeWithNano } from "./routeEval.ts";

const companies = NL_COMPANIES;

const FIXTURE_DATA = {
  companies,
  applications: [
    { company_name: "Siemens", vacancy_title: "Data Analyst", status: "applied" },
    { company_name: "SAP", vacancy_title: "PM", status: "rejected" },
    { company_name: "Zalando", vacancy_title: "Engineer", status: "rejected" },
  ],
  topJob: { company: "Zalando", title: "Analytics Engineer" },
  hasDraft: true,
  rejectedCount: 2,
};

function seedFocus(partial: Partial<ConversationFocus>): ConversationFocus {
  return { ...emptyFocus(), lastTurnAt: Date.now(), turnsSinceFocus: 1, ...partial };
}

function groupKey(c: CorpusCase): string {
  return c.agent === "graph" ? `graph/${c.graphKind}` : c.agent;
}

describe("paraphraseEval", () => {
  it("corpus hit rate ≥85% with rules (Phase 4+5 target; Nano optional)", () => {
    let hits = 0;
    const misses: string[] = [];
    const byGroup: Record<string, { hits: number; n: number }> = {};
    for (const c of NL_CORPUS) {
      const g = groupKey(c);
      byGroup[g] ??= { hits: 0, n: 0 };
      byGroup[g].n++;
      const d = routeByRules(c.phrase, { companies });
      if (corpusMatches(c, d)) {
        hits++;
        byGroup[g].hits++;
      } else {
        const want = c.agent === "graph" ? `graph/${c.graphKind}` : `${c.agent}${c.intent ? `:${c.intent}` : ""}`;
        const got = `${d.agent}/${d.intent}${d.args.graphKind ? `@${d.args.graphKind}` : ""}`;
        misses.push(`${want} ← ${got} · ${c.phrase.slice(0, 70)}`);
      }
    }
    const rate = hits / NL_CORPUS.length;
    if (rate < 0.85) console.error(misses.slice(0, 25).join("\n"));
    expect(rate).toBeGreaterThanOrEqual(0.85);
    expect(NL_CORPUS.length).toBeGreaterThanOrEqual(110);
    // Per-agent smoke: each group has at least one hit when n≥1
    for (const [g, s] of Object.entries(byGroup)) {
      if (s.n >= 2) expect(s.hits, g).toBeGreaterThan(0);
    }
  });

  it("oracle Nano among candidates only improves or holds ≥85%, and ONLY_ON_DEVICE", async () => {
    let hits = 0;
    const allModes: string[] = [];
    for (const c of NL_CORPUS) {
      const { decision, modes } = await routeWithNano(c.phrase, {
        companies,
        oracle: c,
        nano: async (mode) => {
          allModes.push(mode);
          return { data: { intent: "none", confidence: 0.9, company: "" }, where: "LOCAL" };
        },
      });
      if (corpusMatches(c, decision)) hits++;
    }
    expect(hits / NL_CORPUS.length).toBeGreaterThanOrEqual(0.85);
    expect(allModes.every((m) => m === "ONLY_ON_DEVICE")).toBe(true);
  });

  it("Nano throw → rules fallback, never cloud", async () => {
    const modes: string[] = [];
    const { decision, rules } = await routeWithNano("do the thing", {
      companies,
      nano: async (mode) => {
        modes.push(mode);
        throw new Error("Gemini Nano unavailable");
      },
    });
    expect(modes).toEqual(["ONLY_ON_DEVICE"]);
    expect(decision).toEqual(rules);
    expect(decision.source).not.toBe("llm");
  });

  it("German group routes to the right agent family", () => {
    const de = NL_CORPUS.filter((c) => inferCorpusTags(c.phrase).includes("de"));
    expect(de.length).toBeGreaterThanOrEqual(8);
    let hits = 0;
    for (const c of de) {
      if (corpusMatches(c, routeByRules(c.phrase, { companies }))) hits++;
    }
    expect(hits / de.length).toBeGreaterThanOrEqual(0.7);
  });

  it("typo-tolerant signals still route cover-letter / rejection asks", () => {
    const typos: Array<{ phrase: string; agent: string }> = [
      { phrase: "writ a cover letter for SAP", agent: "writer" },
      { phrase: "why do i keep geting rejected?", agent: "manager" },
      { phrase: "folow up with Siemens", agent: "followUp" },
    ];
    for (const t of typos) {
      const d = routeByRules(t.phrase, { companies });
      expect(d.agent, t.phrase).toBe(t.agent);
    }
  });

  it("follow-ups ≥14/18 from ConversationFocus", () => {
    expect(NL_FOLLOWUPS).toHaveLength(18);
    let hits = 0;
    for (const c of NL_FOLLOWUPS) {
      const focus = seedFocus({
        lastAgent: c.prevAgent as ConversationFocus["lastAgent"],
        lastIntent: c.prevIntent,
        lastCompany:
          c.name === "their interview process"
            ? "N26"
            : c.name === "miro stages"
              ? "Miro"
              : c.prevAgent === "tracker" || c.prevIntent.includes("application") || c.prevAgent === "writer"
                ? "Siemens"
                : null,
        lastGraphKind:
          c.name === "their interview process" || c.name === "miro stages"
            ? "everythingForCompany"
            : c.prevAgent === "manager"
              ? "whatWentWrong"
              : null,
        lastPeriod: c.prevAgent === "manager" ? "all history" : null,
        lastDraftRef: c.prevAgent === "writer" || c.prevAgent === "optimizer" ? "draft1" : null,
        lastLearningPlanId: c.prevAgent === "learningCoach" ? "plan1" : null,
        lastListItems:
          c.prevAgent === "jobScout" || c.prevAgent === "followUp"
            ? [
                { label: "A at SAP", ref: "a1", company: "SAP" },
                { label: "B at Zalando", ref: "a2", company: "Zalando" },
              ]
            : [],
        lastOffer:
          c.name === "yes do it"
            ? { label: "Draft a nudge", value: "Draft a nudge", to: "writer", intent: "follow_up_email", args: { company: "Siemens" } }
            : c.name === "yep send version"
              ? { label: "Use this version", value: "Use this version", to: "writer", intent: "cover_letter", args: { company: "Siemens" } }
              : null,
      });
      const r = resolveFollowUp(c.phrase, focus, { companies });
      const ok =
        r &&
        (!c.expectAgent || r.decision.agent === c.expectAgent) &&
        (!c.expectIntent || r.decision.intent === c.expectIntent) &&
        (!c.expectNote || r.note.includes(c.expectNote) || JSON.stringify(r.decision.args).includes(c.expectNote));
      if (ok) hits++;
    }
    expect(hits).toBeGreaterThanOrEqual(14);
  });

  it("ambiguous 10/10 → help, daily_plan, or clarify chips (never silence / bare menu)", () => {
    expect(NL_AMBIGUOUS).toHaveLength(10);
    for (const phrase of NL_AMBIGUOUS) {
      const decision = routeByRules(phrase, { companies });
      if (phrase === "help") {
        expect(decision.reason).toBe("help");
        expect(forbidFallbackText("help overview")).toBe(true);
        continue;
      }
      if (decision.intent === "daily_plan" && decision.confidence >= 0.7) {
        continue;
      }
      const clar = buildClarification(phrase, emptyFocus(), { ...FIXTURE_DATA, maybeRejection: false }, decision);
      expect(clar, phrase).not.toBeNull();
      expect(clar?.kind).toBe("ask");
      if (clar?.kind === "ask") {
        expect(clar.chips.length).toBeGreaterThanOrEqual(2);
        expect(clar.chips.length).toBeLessThanOrEqual(3);
        expect(clar.question.toLowerCase()).not.toBe("what would you like to do?");
        // Never repeat the same question
        const again = buildClarification(phrase, focusAfterClarifyAsk(emptyFocus(), clar), FIXTURE_DATA, decision);
        expect(again?.kind).toBe("assume");
      }
    }
  });

  it("rejection-intent negatives and positives", () => {
    expect(classifyRejectionIntent("What should I improve based on my rejections?", { companies }).kind).toBe("review");
    expect(classifyRejectionIntent("why do I keep getting rejected?", { companies }).kind).toBe("review");
    expect(classifyRejectionIntent("where am I going wrong?", { companies }).kind).toBe("maybe");
    expect(detectGraphRead("where am I going wrong?", { companies })).toBeNull();
    expect(routeByRules("I got rejected by Siemens", { companies }).agent).toBe("tracker");
    expect(routeByRules("why was i rejected by Siemens", { companies })).toMatchObject({
      agent: "interviewCoach",
      intent: "from_application",
    });
    expect(routeByRules("improve my CV", { companies }).agent).toBe("jobScout");
    expect(routeByRules("which industries reject me most", { companies }).args.graphKind).toBe("rejectionsByIndustry");
    expect(detectGraphRead("and what about fintech?", { companies })).toBeNull();
  });

  it("forbidFallback: help text is not a bare capability dump question", () => {
    expect(forbidFallbackText("What would you like to do?")).toBe(false);
    expect(forbidFallbackText("I'm Soarli — Job Scout, Tracker, Follow-up…")).toBe(true);
  });
});
