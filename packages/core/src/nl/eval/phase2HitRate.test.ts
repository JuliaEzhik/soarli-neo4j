import { describe, expect, it } from "vitest";
import { routeByRules } from "../../agents/router.ts";
import { NL_COMPANIES, NL_CORPUS, type CorpusCase } from "../corpus.ts";

function matches(c: CorpusCase, agent: string, intent: string, graphKind?: string): boolean {
  if (c.agent === "graph") {
    if (agent === "manager" && graphKind === c.graphKind) return true;
    // Phase 2: keep a few older unit-test routes until Phase 6 unifies rejection/learn/duplicate.
    if (c.graphKind === "whatToLearnNext" && agent === "learningCoach") return true;
    if (c.graphKind === "alreadyApplied" && agent === "tracker" && intent === "check_duplicate") return true;
    return false;
  }
  if (agent !== c.agent) return false;
  if (!c.intent) return true;
  return intent === c.intent;
}

describe("Phase 2 corpus hit rate", () => {
  it("routes ≥70% of the paraphrase corpus to the expected agent/intent", () => {
    expect(NL_CORPUS.length).toBeGreaterThanOrEqual(110);
    const misses: string[] = [];
    let hits = 0;
    for (const c of NL_CORPUS) {
      const d = routeByRules(c.phrase, { companies: NL_COMPANIES });
      const graphKind = typeof d.args.graphKind === "string" ? d.args.graphKind : undefined;
      if (matches(c, d.agent, d.intent, graphKind)) hits++;
      else {
        const want = c.agent === "graph" ? `graph/${c.graphKind}` : `${c.agent}${c.intent ? `:${c.intent}` : ""}`;
        misses.push(`${want} ← ${d.agent}/${d.intent}${graphKind ? `@${graphKind}` : ""} · ${c.phrase.slice(0, 60)}`);
      }
    }
    const rate = hits / NL_CORPUS.length;
    if (rate < 0.7) {
      // Helpful when tuning: show the worst misses first.
      console.error(`Phase 2 hit rate ${(rate * 100).toFixed(1)}% (${hits}/${NL_CORPUS.length})\n` + misses.slice(0, 40).join("\n"));
    }
    expect(rate).toBeGreaterThanOrEqual(0.7);
  });
});
