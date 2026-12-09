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
    const groups = groupByWeakness(rows, matches);
    expect(groups.map((g) => g.weakness.label)).toEqual(["SQL", "Concrete examples (STAR)"]);
    expect(groups[0].resources.length).toBeGreaterThan(0);
    expect(formatRecommendationMarkdown(groups)).toMatch(/SQLBolt|sqlbolt|SQL/i);
  });

  it("ranks by occurrences", () => {
    const ranked = rankWeaknesses([weakness("Python", "skill", 1), weakness("SQL", "skill", 5)]);
    expect(ranked[0].label).toBe("SQL");
  });

  it("explains when there are no weaknesses yet", () => {
    expect(formatRecommendationMarkdown([])).toMatch(/Top matches|Coach/);
  });
});

describe("Learning Coach routing", () => {
  it("routes learn-next questions to learningCoach", () => {
    expect(routeByRules("What should I learn next?")).toMatchObject({ agent: "learningCoach", intent: "recommend" });
    expect(routeByRules("Recommend courses for my gaps")).toMatchObject({ agent: "learningCoach", intent: "recommend" });
  });
});
