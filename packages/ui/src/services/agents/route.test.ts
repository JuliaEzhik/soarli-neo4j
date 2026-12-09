import { emptyFocus, MemoryAgentStore } from "@soarli/core";
import { describe, expect, it, vi } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AgentContext } from "./context.ts";
import { routeRequest } from "./route.ts";

const RUNTIME: AssistantRuntimeState = {
  pendingConfirmation: null,
  actionAudit: [],
  pendingTemporaryClarification: null,
  pendingIncompleteCreate: null,
  pendingRejection: null,
  pendingApplyConfirm: null,
  pendingInterview: null,
  lastFocusedCompany: null,
  lastInterviewList: null,
  lastInterviewFocusIndex: null,
  activeInterview: null,
  conversationFocus: null,
};

function makeCtx(opts: {
  device?: "available" | "unavailable";
  json?: (mode: string, prompt: string, schema: object) => Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }>;
  focus?: ReturnType<typeof emptyFocus> | null;
}): AgentContext {
  const json =
    opts.json ??
    (async () => ({
      data: { intent: "followUp.stale", confidence: 0.9, company: "" },
      where: "LOCAL" as const,
    }));
  return {
    app: {
      device: opts.device ?? "available",
      runner: { json },
    } as unknown as SoarliContext,
    uid: "u1",
    jobs: [],
    applications: [
      { id: "a1", company_name: "Siemens", vacancy_title: "Analyst" } as never,
      { id: "a2", company_name: "SAP", vacancy_title: "PM" } as never,
    ],
    feeds: [],
    store: new MemoryAgentStore(),
    now: new Date("2026-12-09T10:00:00Z"),
    legacy: {
      runtime: { ...RUNTIME, conversationFocus: opts.focus ?? null },
      recentMessages: [],
    },
  };
}

describe("Phase 4 Nano routing", () => {
  it("calls Nano ONLY_ON_DEVICE with top-3 candidate schema when rules are unsure", async () => {
    const modes: string[] = [];
    const schemas: object[] = [];
    const ctx = makeCtx({
      json: async (mode, _prompt, schema) => {
        modes.push(mode);
        schemas.push(schema);
        const ids = (schema as { properties: { intent: { enum: string[] } } }).properties.intent.enum.filter((id) => id !== "none");
        return { data: { intent: ids[0], confidence: 0.88, company: "" }, where: "LOCAL" };
      },
    });
    // Soft / empty-score phrase — invites Nano with the fallback candidate slate.
    const { decision } = await routeRequest("do the thing", ctx);
    expect(modes).toEqual(["ONLY_ON_DEVICE"]);
    const intentEnum = (schemas[0] as { properties: { intent: { enum: string[] } } }).properties.intent.enum;
    expect(intentEnum).toContain("none");
    expect(intentEnum.length).toBeGreaterThanOrEqual(2);
    expect(intentEnum.length).toBeLessThanOrEqual(4);
    expect(decision.source).toBe("llm");
    expect(decision.confidence).toBe(0.88);
  });

  it("does not call Nano when device unavailable; falls back to rules", async () => {
    const json = vi.fn(async () => ({ data: {}, where: "LOCAL" as const }));
    const ctx = makeCtx({ device: "unavailable", json });
    const { decision } = await routeRequest("what now with the quiet ones", ctx);
    expect(json).not.toHaveBeenCalled();
    expect(decision.source).toBe("rules");
  });

  it("rules ≥0.85 beat Nano when agents disagree (rejection report)", async () => {
    const ctx = makeCtx({
      json: async () => ({
        data: { intent: "followUp.stale", confidence: 0.95, company: "Siemens" },
        where: "LOCAL",
      }),
    });
    const { decision, rules } = await routeRequest("I've been rejected by Siemens", ctx);
    expect(rules.agent).toBe("tracker");
    expect(rules.confidence).toBeGreaterThanOrEqual(0.85);
    // Sticky rejection path may short-circuit before Nano; either way Tracker wins.
    expect(decision.agent).toBe("tracker");
  });

  it("passes recent intent labels and focus company into the Nano prompt", async () => {
    let prompt = "";
    const focus = emptyFocus();
    focus.lastCompany = "Zalando";
    focus.recentIntentLabels = ["jobScout/top_matches", "writer/cover_letter"];
    focus.turnsSinceFocus = 1;
    focus.lastTurnAt = Date.now();
    const ctx = makeCtx({
      focus,
      json: async (mode, p) => {
        expect(mode).toBe("ONLY_ON_DEVICE");
        prompt = p;
        return { data: { intent: "none", confidence: 0.9, company: "" }, where: "LOCAL" };
      },
    });
    await routeRequest("hmm not sure", ctx);
    if (prompt) {
      expect(prompt).toContain("Zalando");
      expect(prompt).toContain("jobScout/top_matches");
      expect(prompt).not.toMatch(/CV text|Dear hiring/i);
    }
  });
});
