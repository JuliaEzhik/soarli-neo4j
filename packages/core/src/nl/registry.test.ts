import { describe, expect, it } from "vitest";
import { AGENT_META } from "../agents/types.ts";
import { INTENT_EXAMPLES, INTENT_REGISTRY, intentById, registryPromptLines } from "./registry.ts";
import { isAgentRoute, isGraphRoute } from "./types.ts";

describe("INTENT_REGISTRY (Phase 1)", () => {
  it("has unique ids and required fields", () => {
    const ids = INTENT_REGISTRY.map((i) => i.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const i of INTENT_REGISTRY) {
      expect(i.useWhen.length).toBeGreaterThan(10);
      expect(i.notFor.length).toBeGreaterThan(5);
      expect(i.examples.length).toBeGreaterThanOrEqual(2);
      expect(i.positive.length).toBeGreaterThan(0);
    }
  });

  it("agent routes only use intents declared in AGENT_META", () => {
    for (const i of INTENT_REGISTRY) {
      if (!isAgentRoute(i.route)) continue;
      expect(AGENT_META[i.route.agent].intents).toContain(i.route.intent);
    }
  });

  it("includes the core graph and specialist intents from the design table", () => {
    for (const id of [
      "chat.greeting",
      "chat.help",
      "manager.daily_plan",
      "graph.rejection_review",
      "graph.rejections_by_industry",
      "graph.where_to_focus",
      "graph.what_to_learn_next",
      "jobScout.top_matches",
      "tracker.status_update",
      "followUp.stale",
      "interviewCoach.from_application",
      "writer.cover_letter",
      "learningCoach.recommend",
      "learningCoach.search_online",
      "optimizer.evaluate",
    ]) {
      expect(intentById(id), id).toBeDefined();
    }
    expect(intentById("graph.rejection_review")?.route).toEqual({ graph: "whatWentWrong" });
    expect(isGraphRoute(intentById("graph.where_to_focus")!.route)).toBe(true);
  });

  it("exports examples for tests and a Nano prompt fragment", () => {
    expect(INTENT_EXAMPLES.length).toBeGreaterThan(80);
    const lines = registryPromptLines(2).join("\n");
    expect(lines).toContain("Use when:");
    expect(lines).toContain("Not for:");
    expect(lines).toContain("graph.rejection_review");
  });
});
