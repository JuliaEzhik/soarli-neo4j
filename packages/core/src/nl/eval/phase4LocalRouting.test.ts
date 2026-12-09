/**
 * Phase 4 — job-history questions stay on the rules path (device unavailable / no cloud).
 */
import { describe, expect, it } from "vitest";
import { routeByRules } from "../../agents/router.ts";
import { NL_COMPANIES } from "../corpus.ts";
import { classifyRejectionIntent, detectGraphRead } from "../rejectionIntent.ts";

const companies = NL_COMPANIES;

describe("Phase 4 local routing (rules, device unavailable)", () => {
  it("period problem phrases → rejection review with period", () => {
    for (const [phrase, period] of [
      ["what was the problem this week?", "last week"],
      ["what went wrong with my applications last week?", "last week"],
      ["Was war diese Woche das Problem?", "last week"],
      ["Woran lag es diesen Monat?", "last 30 days"],
      ["Analysiere meine Absagen der letzten Woche", "last week"],
    ] as const) {
      const d = routeByRules(phrase, { companies });
      expect(d.agent, phrase).toBe("manager");
      expect(d.args.graphKind, phrase).toBe("whatWentWrong");
      expect(d.args.period, phrase).toBe(period);
      expect(d.confidence).toBeGreaterThanOrEqual(0.85);
      expect(detectGraphRead(phrase, { companies })).toBe("whatWentWrong");
    }
  });

  it("learning phrases → learningCoach locally", () => {
    for (const phrase of [
      "what should I learn from last week?",
      "tips for this month",
      "was soll ich als nächstes lernen?",
      "what skills would help me most right now",
      "Welche Skills fehlen mir?",
    ]) {
      const d = routeByRules(phrase, { companies });
      expect(d.agent, phrase).toBe("learningCoach");
      expect(d.intent, phrase).toBe("recommend");
    }
    expect(routeByRules("tips for this month", { companies }).args.period).toBe("last 30 days");
    expect(routeByRules("what should I learn from last week?", { companies }).args.period).toBe("last week");
  });

  it("What went wrong at Siemens? → interviewCoach from_application", () => {
    const d = routeByRules("What went wrong at Siemens?", { companies });
    expect(classifyRejectionIntent("What went wrong at Siemens?", { companies }).kind).toBe("from_company");
    expect(d).toMatchObject({ agent: "interviewCoach", intent: "from_application" });
    expect(String(d.args.company ?? "")).toMatch(/Siemens/i);
  });

  it("Show me everything connected to Siemens → local company graph kind", () => {
    const d = routeByRules("Show me everything connected to Siemens", { companies });
    expect(detectGraphRead("Show me everything connected to Siemens", { companies })).toBe("everythingForCompany");
    expect(d.agent).toBe("manager");
    expect(d.args.graphKind).toBe("everythingForCompany");
  });

  it("search online for a named gap → learningCoach search_online", () => {
    const d = routeByRules("search online for dbt", { companies });
    expect(d).toMatchObject({ agent: "learningCoach", intent: "search_online" });
    expect(d.args.gap).toBe("dbt");
    expect(routeByRules("find courses for SQL window functions", { companies }).intent).toBe("search_online");
  });
});
