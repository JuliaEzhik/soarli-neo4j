import { describe, expect, it } from "vitest";
import { skillId } from "./ids.ts";
import {
  formatRecommendationMarkdown,
  groupByWeakness,
  matchResources,
  rankWeaknesses,
  resourceSkillIds,
  verifiedCatalog,
} from "./learningCoach.ts";
import type { WeaknessDoc } from "./model.ts";
import { routeByRules } from "./router.ts";

function weakness(label: string, kind: WeaknessDoc["kind"], occurrences = 1): WeaknessDoc {
  const id = skillId(label, kind);
  return {
    id,
    uid: "u1",
    createdAt: 1,
    source: "jobScout",
    engine: "rules",
    skillId: id,
    label,
    kind,
    reportedBy: { jobScout: occurrences },
    occurrences,
    lastSeenAt: 1,
    refs: ["x"],
  };
}

describe("Learning Coach catalog", () => {
  it("only exposes verified URLs", () => {
    const all = verifiedCatalog();
    expect(all.length).toBeGreaterThan(40);
    expect(all.every((r) => r.url.startsWith("https://") && r.verifiedAt)).toBe(true);
  });

  it("maps catalog skills to stable skill ids", () => {
    const sql = resourceSkillIds({
      id: "sqlbolt",
      title: "SQLBolt",
      url: "https://sqlbolt.com/",
      expect: "SQL",
      provider: "SQLBolt",
      format: "course",
      free: true,
      skills: ["SQL"],
      why: "x",
    });
    expect(sql).toContain(skillId("SQL"));
  });

  it("matches SQL and STAR gaps to real resources", () => {
    const rows = [weakness("SQL", "skill", 3), weakness("Concrete examples (STAR)", "communication", 2)];
    const matches = matchResources(rows, { perWeakness: 2 });
    expect(matches.length).toBeGreaterThanOrEqual(2);
    expect(matches.every((m) => m.resource.url.startsWith("https://"))).toBe(true);
    expect(matches.every((m) => m.whyByGap && Object.keys(m.whyByGap).length > 0)).toBe(true);
    const groups = groupByWeakness(rows, matches);
    expect(groups.map((g) => g.weakness.label)).toEqual(["SQL", "Concrete examples (STAR)"]);
    expect(groups[0].resources.length).toBeGreaterThan(0);
    expect(formatRecommendationMarkdown(groups)).toMatch(/SQLBolt|sqlbolt|SQL/i);
  });

  it("keeps a correct per-gap why when MIT CAPD matches two CV gaps (never swaps labels)", () => {
    const rows = [weakness("Quantifying impact", "communication", 1), weakness("Tailoring to the job", "communication", 1)];
    const matches = matchResources(rows, { perWeakness: 3 });
    const mit = matches.find((m) => m.resource.id === "mit-resumes");
    expect(mit).toBeTruthy();
    expect(mit!.weaknessIds.length).toBe(2);
    const qId = skillId("Quantifying impact", "communication");
    const tId = skillId("Tailoring to the job", "communication");
    expect(mit!.whyByGap[qId]).toBeTruthy();
    expect(mit!.whyByGap[tId]).toBeTruthy();
    expect(mit!.whyByGap[qId]).not.toMatch(/^For Quantifying impact:/);
    expect(mit!.whyByGap[tId]).not.toMatch(/^For Tailoring to the job:/);
    expect(mit!.whyByGap[qId]).not.toMatch(/Addresses/);
    expect(mit!.whyByGap[tId]).not.toMatch(/Addresses/);
    const groups = groupByWeakness(rows, matches);
    const quant = groups.find((g) => g.weakness.label === "Quantifying impact");
    const mitUnderQuant = quant?.resources.find((r) => r.resource.id === "mit-resumes");
    expect(mitUnderQuant?.why).toBe(mit!.whyByGap[qId]);
    expect(mitUnderQuant?.why).not.toMatch(/Addresses/);
  });

  it("ranks by occurrences", () => {
    const ranked = rankWeaknesses([weakness("Python", "skill", 1), weakness("SQL", "skill", 5)]);
    expect(ranked[0].label).toBe("SQL");
  });

  it("explains when there are no weaknesses yet in plain English", () => {
    const empty = formatRecommendationMarkdown([]);
    expect(empty).toMatch(/Nothing to base this on yet|Top matches/i);
    expect(empty).not.toMatch(/Mira|local graph|sync|interviewCoach|freemium|agents/i);
  });
});

describe("Learning Coach routing", () => {
  it("routes learn-next questions to learningCoach", () => {
    expect(routeByRules("What should I learn next?")).toMatchObject({ agent: "learningCoach", intent: "recommend" });
    expect(routeByRules("Recommend courses for my gaps")).toMatchObject({ agent: "learningCoach", intent: "recommend" });
  });
});
