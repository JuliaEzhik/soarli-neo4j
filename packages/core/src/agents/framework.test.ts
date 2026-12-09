import { describe, expect, it } from "vitest";
import { guardInventedNumbers, NUMBER_PLACEHOLDER, quoteInSource } from "./grounding.ts";
import { companyId, normalizeCompany, skillId } from "./ids.ts";
import { coerceRoute, findCompanyMention, routeByRules } from "./router.ts";
import { MemoryAgentStore, reportWeaknesses } from "./store.ts";
import type { WeaknessDoc } from "./model.ts";

describe("ids", () => {
  it("normalises companies across legal suffixes and city notes", () => {
    expect(normalizeCompany("Kranich Delivery GmbH (Berlin)")).toBe("kranich delivery");
    expect(companyId("Siemens AG")).toBe(companyId("siemens"));
  });
  it("gives skills and communication gaps stable ids", () => {
    expect(skillId("dbt")).toBe("sk_dbt");
    expect(skillId("postgres")).toBe(skillId("PostgreSQL"));
    expect(skillId("A/B testing")).toBe("sk_a-b-testing");
    expect(skillId("No metrics in answers", "communication")).toBe("gap_no-metrics-in-answers");
  });
});

describe("rule router", () => {
  const companies = ["Siemens AG", "Kranich Delivery"];
  const r = (t: string) => routeByRules(t, { companies });

  it.each([
    ["Which jobs fit my CV best?", "jobScout", "top_matches"],
    ["show me my top matches", "jobScout", "top_matches"],
    ["Show open positions", "jobScout", "legacy"],
    ["Archive my Siemens application", "tracker", "archive"],
    ["did I already apply to Kranich Delivery?", "tracker", "check_duplicate"],
    ["When is my next interview?", "tracker", "legacy"],
    ["Which applications need a follow-up?", "followUp", "stale"],
    ["Rate my cover letter for Siemens", "optimizer", "evaluate"],
    ["how am I improving? show my reply scores", "optimizer", "progress"],
    ["Write a cover letter for Siemens", "writer", "cover_letter"],
    ["Draft a reply to the recruiter", "writer", "recruiter_reply"],
    ["Why do I keep getting rejected?", "manager", "general"],
    ["Prep me for my Siemens interview", "interviewCoach", "legacy"],
    ["What should I learn next?", "learningCoach", "recommend"],
    ["thanks!", "manager", "general"],
  ])("%s → %s/%s", (text, agent, intent) => {
    const d = r(text);
    expect(d.agent).toBe(agent);
    expect(d.intent).toBe(intent);
    expect(d.source).toBe("rules");
    if (text === "Why do I keep getting rejected?") {
      expect(d.args.graphKind).toBe("whatWentWrong");
    }
  });

  it("extracts a known company", () => {
    expect(findCompanyMention("follow up with siemens please", companies)).toBe("Siemens AG");
    expect(r("Archive my Siemens application").args.company).toBe("Siemens AG");
  });

  it("chains Follow-up → Writer through the Manager when the user asks for a draft", () => {
    const d = r("Draft a follow-up email for Kranich Delivery");
    expect(d.agent).toBe("followUp");
    expect(d.followUps).toEqual([{ to: "writer", intent: "follow_up_email", args: { company: "Kranich Delivery" } }]);
  });

  it("sends a pasted rejection to the Tracker and queues the Interview Coach", () => {
    const mail =
      "Dear Julia,\nthank you for your interest in the Data Analyst role at Siemens. Unfortunately we decided not to move forward, as we were looking for more experience with dbt.\nBest regards, Anna";
    const d = r(mail);
    expect(d.agent).toBe("tracker");
    expect(d.followUps?.[0]).toMatchObject({ to: "interviewCoach", intent: "analyze_notes" });
  });

  it.each([
    "I've been rejected from Siemens",
    "Ive been rejected from Siemens",
    "Siemens rejected me",
    "I got rejected by Siemens",
    "I was rejected by Siemens",
  ])("routes rejection report %j to tracker (not follow-up)", (text) => {
    const d = r(text);
    expect(d.agent).toBe("tracker");
    expect(d.intent).toBe("legacy");
    expect(d.confidence).toBeGreaterThanOrEqual(0.9);
    expect(d.args.company).toBe("Siemens AG");
  });
});

describe("LLM route validation", () => {
  it("accepts a confident known agent and fixes unknown intents", () => {
    expect(coerceRoute({ agent: "writer", intent: "poem", confidence: 0.9, company: "" })).toMatchObject({ agent: "writer", intent: "cover_letter", source: "llm" });
  });
  it("rejects unknown agents and low confidence", () => {
    expect(coerceRoute({ agent: "travel", intent: "x", confidence: 1, company: "" })).toBeNull();
    expect(coerceRoute({ agent: "writer", intent: "cover_letter", confidence: 0.3, company: "" })).toBeNull();
  });
});

describe("grounding", () => {
  it("replaces numbers the user never wrote", () => {
    const out = guardInventedNumbers("I cut costs by 35% across 4 teams.", ["Led 4 teams at Acme"]);
    expect(out.text).toBe(`I cut costs by ${NUMBER_PLACEHOLDER} across 4 teams.`);
    expect(out.replaced).toEqual(["35%"]);
  });
  it("only accepts quotes that are really in the source", () => {
    expect(quoteInSource("struggled with the SQL window functions", "I struggled with the  SQL window functions question.")).toBe(true);
    expect(quoteInSource("great rapport with the CTO", "They asked about SQL.")).toBe(false);
  });
});

describe("shared weakness node", () => {
  it("merges reports from different agents on one doc per skill", async () => {
    const store = new MemoryAgentStore();
    await reportWeaknesses(store, "u1", [{ skillId: "sk_sql", label: "SQL", kind: "skill", agent: "jobScout", engine: "rules", ref: "w1" }]);
    await reportWeaknesses(store, "u1", [{ skillId: "sk_sql", label: "SQL", kind: "skill", agent: "optimizer", engine: "rules", ref: "e1" }]);
    const doc = await store.get<WeaknessDoc>("weaknesses", "sk_sql");
    expect(doc).toMatchObject({ occurrences: 2, reportedBy: { jobScout: 1, optimizer: 1 }, refs: ["e1", "w1"] });
  });
});
