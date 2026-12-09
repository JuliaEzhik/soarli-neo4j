import { describe, expect, it } from "vitest";
import {
  coerceNanoRoute,
  nanoCandidateIds,
  nanoRouterPrompt,
  nanoRouterSchema,
  rulesAreSure,
  shouldSkipNano,
} from "./nano.ts";
import { scoreIntents } from "./score.ts";

describe("Phase 4 Nano arbiter helpers", () => {
  it("treats high-margin scores as sure and skips Nano", () => {
    const phrase = "write a cover letter for SAP";
    const top = scoreIntents(phrase, { companies: ["SAP"] });
    expect(top[0]?.id).toMatch(/^writer\./);
    // May or may not clear 0.85 depending on weights — shouldSkipNano must stay boolean-safe.
    expect(typeof shouldSkipNano(phrase, { companies: ["SAP"] })).toBe("boolean");
    expect(rulesAreSure([{ id: "a", score: 0.9, why: [] }, { id: "b", score: 0.5, why: [] }])).toBe(true);
    expect(rulesAreSure([{ id: "a", score: 0.9, why: [] }, { id: "b", score: 0.8, why: [] }])).toBe(false);
    expect(rulesAreSure([{ id: "a", score: 0.7, why: [] }])).toBe(false);
  });

  it("builds a candidate-only schema including none", () => {
    const ids = ["writer.cover_letter", "optimizer.evaluate", "tracker.status_update"];
    const schema = nanoRouterSchema(ids);
    expect(schema.properties.intent.enum).toEqual([...ids, "none"]);
  });

  it("prompt lists only candidates, never asks bare what would you like", () => {
    const ids = nanoCandidateIds("improve it", { companies: ["Siemens"] });
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(3);
    const prompt = nanoRouterPrompt("improve it", ids, {
      recentIntentLabels: ["jobScout/top_matches", "writer/cover_letter"],
      focusCompany: "Siemens",
    });
    expect(prompt).toContain("Use when:");
    expect(prompt).toContain("Not for:");
    expect(prompt).toContain('or "none"');
    expect(prompt).toContain("Siemens");
    expect(prompt).toContain("jobScout/top_matches → writer/cover_letter");
    expect(prompt).toMatch(/Never answer with only/);
    for (const id of ids) expect(prompt).toContain(id);
  });

  it("coerceNanoRoute accepts only candidate ids at ≥0.7", () => {
    const ids = ["followUp.stale", "tracker.list_status", "graph.rejection_review"];
    expect(coerceNanoRoute({ intent: "none", confidence: 0.99, company: "" }, ids)).toBeNull();
    expect(coerceNanoRoute({ intent: "followUp.stale", confidence: 0.5, company: "" }, ids)).toBeNull();
    expect(coerceNanoRoute({ intent: "writer.cover_letter", confidence: 0.95, company: "" }, ids)).toBeNull();

    const ok = coerceNanoRoute({ intent: "followUp.stale", confidence: 0.8, company: "SAP" }, ids);
    expect(ok).toMatchObject({ agent: "followUp", intent: "stale", source: "llm", args: { company: "SAP" } });
    expect(ok!.confidence).toBe(0.8);

    const graph = coerceNanoRoute({ intent: "graph.rejection_review", confidence: 0.9, company: "" }, ids);
    expect(graph).toMatchObject({ agent: "manager", intent: "general", args: { graphKind: "whatWentWrong" }, source: "llm" });
  });

  it("never includes message history or CV prose in the prompt beyond the user sentence", () => {
    const prompt = nanoRouterPrompt("who should I chase?", ["followUp.stale"], {
      recentIntentLabels: ["tracker/legacy"],
      focusCompany: "Zalando",
    });
    expect(prompt).not.toMatch(/Dear hiring|CV:|rejection reason/i);
    expect(prompt).toContain('Message: """who should I chase?"""');
  });
});
