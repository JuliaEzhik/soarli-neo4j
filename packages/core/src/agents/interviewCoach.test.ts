import { describe, expect, it } from "vitest";
import { analyzeNotesLocally, countPatterns, mergeModelInsights } from "./interviewCoach.ts";
import { routeByRules } from "./router.ts";

const NOTES = `Second round with the analytics lead at Kranich. The intro went really well and they liked my dashboard project.
I struggled with the SQL window functions question and rambled for too long on the stakeholder story.
I had no concrete example for the A/B test question. Next time I need to practise answers with numbers.`;

const REJECTION = `Dear Julia, thank you for your interest in the Data Analyst role. Unfortunately we have decided not to move forward.
We were looking for someone with more hands-on experience with dbt. We wish you all the best.`;

describe("Interview Coach (rules)", () => {
  it("finds what went well, weak answers and suggestions — each with a verbatim quote", () => {
    const a = analyzeNotesLocally(NOTES);
    expect(a.isRejection).toBe(false);
    const byKind = (k: string) => a.insights.filter((i) => i.kind === k);
    expect(byKind("went_well")[0].evidence).toBe("The intro went really well and they liked my dashboard project.");
    expect(byKind("weak_answer").map((i) => i.gap?.label)).toEqual(expect.arrayContaining(["SQL", "Concrete examples (STAR)"]));
    expect(byKind("suggestion")[0]).toMatchObject({ gap: { label: "Quantifying impact", kind: "communication" } });
    for (const i of a.insights) expect(NOTES).toContain(i.evidence);
  });

  it("extracts the rejection reason and the skill behind it", () => {
    const a = analyzeNotesLocally(REJECTION);
    expect(a.isRejection).toBe(true);
    expect(a.insights).toEqual([]);
    expect(a.rejections[0]).toMatchObject({ reason: "skill_gap", label: "Missing a required skill: dbt", gap: { label: "dbt", kind: "skill" } });
    expect(REJECTION).toContain(a.rejections[0].evidence);
  });

  it("records 'no reason given' instead of guessing", () => {
    const a = analyzeNotesLocally("Hi, unfortunately we will not be moving forward with your application. Best of luck in your search!");
    expect(a.rejections).toEqual([{ reason: "unspecified", label: "No specific reason given", evidence: expect.stringMatching(/^Hi, unfortunately/), gap: null }]);
  });

  it("drops model findings whose quote isn't in the notes", () => {
    const local = analyzeNotesLocally(NOTES).insights;
    const { insights, kept } = mergeModelInsights(NOTES, local, {
      insights: [
        { kind: "weak_answer", label: "Invented", quote: "I could not explain Kubernetes at all.", skill: "Kubernetes" },
        { kind: "went_well", label: "Rapport with the lead", quote: "Second round with the analytics lead at Kranich", skill: "" },
      ],
    });
    expect(kept).toBe(1);
    expect(insights.some((i) => i.label === "Invented")).toBe(false);
    expect(insights.at(-1)).toMatchObject({ label: "Rapport with the lead" });
  });

  it("counts recurring patterns", () => {
    const rows = [{ k: "sk_sql", e: "a" }, { k: "sk_sql", e: "b" }, { k: "gap_x", e: "c" }];
    expect(countPatterns(rows, (r) => r.k, (r) => r.k, (r) => r.e)[0]).toEqual({ key: "sk_sql", label: "sk_sql", count: 2, examples: ["a", "b"] });
  });

  it("routes pasted notes and pattern questions to the Interview Coach", () => {
    expect(routeByRules(NOTES)).toMatchObject({ agent: "interviewCoach", intent: "analyze_notes" });
    expect(routeByRules("Why do I keep getting rejected?")).toMatchObject({ agent: "manager", intent: "general", args: { graphKind: "whatWentWrong" } });
    expect(routeByRules(REJECTION)).toMatchObject({ agent: "tracker", followUps: [{ to: "interviewCoach", intent: "analyze_notes" }] });
  });

  it("routes rejection insight questions to the Manager (graph), not Tracker status updates", () => {
    expect(routeByRules("what should i improve based on my rejections?")).toMatchObject({ agent: "manager", intent: "general" });
    expect(routeByRules("from which industries i was rejected?")).toMatchObject({ agent: "manager", intent: "general" });
    expect(routeByRules("I've been rejected from Siemens")).toMatchObject({ agent: "tracker", intent: "legacy" });
  });
});
