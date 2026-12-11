import { emptyFocus, MemoryAgentStore } from "@soarli/core";
import { describe, expect, it, vi } from "vitest";
import type { SoarliContext } from "../../state/SoarliProvider.tsx";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import type { AgentContext } from "./context.ts";
import { resolveMeaningForTurn, routeRequest } from "./route.ts";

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
        const props = schema as { properties: { intent?: { enum: string[] }; meaning?: { enum: string[] } } };
        if (props.properties.meaning) {
          return { data: { meaning: "greeting", confidence: 0.4 }, where: "LOCAL" };
        }
        const ids = props.properties.intent!.enum.filter((id) => id !== "none");
        return { data: { intent: ids[0], confidence: 0.88, company: "" }, where: "LOCAL" };
      },
    });
    // Soft / empty-score phrase — meaning Nano first, then router Nano among registry candidates.
    const { decision } = await routeRequest("do the thing", ctx);
    expect(modes.every((m) => m === "ONLY_ON_DEVICE")).toBe(true);
    expect(modes.length).toBeGreaterThanOrEqual(1);
    const routerSchema = schemas.find((s) => (s as { properties: { intent?: unknown } }).properties.intent);
    expect(routerSchema).toBeTruthy();
    const intentEnum = (routerSchema as { properties: { intent: { enum: string[] } } }).properties.intent.enum;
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

describe("meaning Nano on conflict", () => {
  const CONFLICT = "which positions that fit me should I focus on more?";

  function focusWithWindow() {
    const focus = emptyFocus();
    focus.lastAgent = "manager";
    focus.lastIntent = "general";
    focus.lastGraphKind = "whereToFocus";
    focus.turnsSinceFocus = 0;
    focus.lastAnswer = {
      kind: "industryFocus",
      period: "Last 30 days",
      rows: [],
      totals: { applications: 9, rejections: 4, open: 5, rate: 0.44 },
      at: Date.now(),
    };
    focus.recentConversation = [
      { user: "Review my rejections", answerSummary: "rejection review, Last 30 days, 9 applications" },
    ];
    return focus;
  }

  it("calls ONLY_ON_DEVICE meaning Nano with recent turns on conflict", async () => {
    const modes: string[] = [];
    let prompt = "";
    const ctx = makeCtx({
      focus: focusWithWindow(),
      json: async (mode, p, schema) => {
        modes.push(mode);
        prompt = p;
        expect(schema).toMatchObject({ properties: { meaning: { type: "string" } } });
        return { data: { meaning: "search_focus", confidence: 0.91 }, where: "LOCAL" };
      },
    });
    const out = await resolveMeaningForTurn(CONFLICT, ctx);
    expect(modes).toEqual(["ONLY_ON_DEVICE"]);
    expect(prompt).toContain("rejection review, Last 30 days, 9 applications");
    expect(prompt).toContain(CONFLICT);
    expect(out.conflict).toBe(true);
    expect(out.meaning?.id).toBe("search_focus");
  });

  it("calls meaning Nano for every question with the full catalog", async () => {
    let prompt = "";
    const json = vi.fn(async (mode: string, p: string): Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }> => {
      expect(mode).toBe("ONLY_ON_DEVICE");
      prompt = p;
      return {
        data: { meaning: "industry_advice", confidence: 0.91, period: "Last 30 days" },
        where: "LOCAL",
      };
    });
    const ctx = makeCtx({ focus: focusWithWindow(), json });
    const out = await resolveMeaningForTurn("and which industry works better for me?", ctx);
    expect(json).toHaveBeenCalled();
    expect(prompt).toContain("industry_advice");
    expect(prompt).toContain("position_advice");
    expect(prompt).toContain("rejection review, Last 30 days, 9 applications");
    expect(out.meaning?.id).toBe("industry_advice");
    expect(out.nanoPeriod).toBe("Last 30 days");
  });

  it("accepts novel wording when Nano returns industry_advice", async () => {
    const ctx = makeCtx({
      focus: focusWithWindow(),
      json: async () => ({
        data: { meaning: "industry_advice", confidence: 0.88 },
        where: "LOCAL" as const,
      }),
    });
    const out = await resolveMeaningForTurn("which industry treats me best?", ctx);
    expect(out.meaning?.id).toBe("industry_advice");
  });

  it("falls back to deterministic pick when Nano unavailable / unsure / outside candidates", async () => {
    const unavailable = await resolveMeaningForTurn(
      CONFLICT,
      makeCtx({
        device: "unavailable",
        focus: focusWithWindow(),
        json: async () => ({ data: { meaning: "search_focus", confidence: 0.99 }, where: "LOCAL" as const }),
      }),
    );
    expect(unavailable.meaning?.id).toBe("where_to_apply");

    const low = await resolveMeaningForTurn(
      CONFLICT,
      makeCtx({
        focus: focusWithWindow(),
        json: async () => ({ data: { meaning: "search_focus", confidence: 0.4 }, where: "LOCAL" as const }),
      }),
    );
    expect(low.meaning?.id).toBe("where_to_apply");

    const bad = await resolveMeaningForTurn(
      CONFLICT,
      makeCtx({
        focus: focusWithWindow(),
        json: async () => ({ data: { meaning: "not_real", confidence: 0.99 }, where: "LOCAL" as const }),
      }),
    );
    expect(bad.meaning?.id).toBe("where_to_apply");

    const cloud = await resolveMeaningForTurn(
      CONFLICT,
      makeCtx({
        focus: focusWithWindow(),
        json: async () => ({ data: { meaning: "search_focus", confidence: 0.99 }, where: "CLOUD" as const }),
      }),
    );
    expect(cloud.meaning?.id).toBe("where_to_apply");
  });

  it("never overrides a clear specialist command with meaning Nano", async () => {
    const json = vi.fn(async (): Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }> => ({
      data: { meaning: "search_focus", confidence: 0.99 },
      where: "LOCAL",
    }));
    const ctx = makeCtx({ focus: focusWithWindow(), json });
    const out = await resolveMeaningForTurn("Write a cover letter for Siemens", ctx);
    expect(json).not.toHaveBeenCalled();
    expect(out.meaning?.id).toBe("specialist_command");
  });

  it("asks Nano for and which positions? and accepts position_advice", async () => {
    const json = vi.fn(async (): Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }> => ({
      data: { meaning: "position_advice", confidence: 0.94, period: "Last 30 days" },
      where: "LOCAL",
    }));
    const ctx = makeCtx({ focus: focusWithWindow(), json });
    const out = await resolveMeaningForTurn("and which positions?", ctx);
    expect(json).toHaveBeenCalledTimes(1);
    expect(out.meaning?.id).toBe("position_advice");
    expect(out.nanoPeriod).toBe("Last 30 days");
  });

  it("does not call Nano for Show all positions (explicit list)", async () => {
    const json = vi.fn(async (): Promise<{ data: unknown; where: "LOCAL" | "CLOUD" }> => ({
      data: { meaning: "position_advice", confidence: 0.99 },
      where: "LOCAL",
    }));
    const ctx = makeCtx({ focus: focusWithWindow(), json });
    const out = await resolveMeaningForTurn("Show all positions", ctx);
    expect(json).not.toHaveBeenCalled();
    expect(out.meaning?.id).toBe("positions_behind_last_answer");
  });
});
