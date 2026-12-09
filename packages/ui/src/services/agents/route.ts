import { coerceRoute, reportsRejection, routeByRules, routerPrompt, ROUTER_SCHEMA, type RouteDecision } from "@soarli/core";
import type { AssistantRuntimeState } from "../assistant/orchestrator.ts";
import { looksLikePastedRecruitingEmail } from "../assistant/emailIntel.ts";
import type { AgentContext } from "./context.ts";

export function hasPendingTrackerFlow(r: AssistantRuntimeState | undefined): boolean {
  if (!r) return false;
  return Boolean(r.pendingConfirmation || r.pendingTemporaryClarification || r.pendingIncompleteCreate || r.pendingRejection || r.pendingApplyConfirm || r.pendingInterview);
}

/** Tracked companies first (exact names for tracker actions), then companies from the job feed. */
export function companyHints(ctx: Pick<AgentContext, "applications" | "jobs">): string[] {
  const feed = ctx.jobs.map((j) => j.company.replace(/\s*\(demo\)\s*$/i, "").trim());
  return [...new Set([...ctx.applications.map((a) => a.company_name), ...feed].filter(Boolean))];
}

/** Gemini Nano classification (on-device only). Null when Nano is unavailable, fails or is unsure. */
async function classifyOnDevice(text: string, companies: string[], ctx: AgentContext): Promise<RouteDecision | null> {
  if (ctx.app.device !== "available") return null;
  try {
    const res = await ctx.app.runner.json("ONLY_ON_DEVICE", routerPrompt(text, companies), ROUTER_SCHEMA);
    if (res.where !== "LOCAL") return null;
    return coerceRoute(res.data);
  } catch {
    return null;
  }
}

/**
 * Manager routing: (1) sticky overrides for multi-step tracker flows, rejection reports, and pasted
 * recruiting emails, (2) Gemini Nano intent classification, (3) deterministic rules as fallback.
 * High-confidence rules win when Nano disagrees (Nano often mislabels “I’ve been rejected” as follow-up).
 */
export async function routeRequest(text: string, ctx: AgentContext): Promise<{ decision: RouteDecision; rules: RouteDecision }> {
  const companies = companyHints(ctx);
  const rules = routeByRules(text, { companies });

  if (hasPendingTrackerFlow(ctx.legacy?.runtime)) {
    return { decision: { agent: "tracker", intent: "legacy", args: {}, confidence: 1, source: "sticky", reason: "continuing a multi-step tracker flow" }, rules };
  }
  if (reportsRejection(text) && rules.agent === "tracker") {
    return { decision: { ...rules, source: "sticky", reason: rules.reason || "user reports a rejection" }, rules };
  }
  if (looksLikePastedRecruitingEmail(text) && rules.agent !== "writer" && rules.agent !== "optimizer") {
    const decision: RouteDecision =
      rules.agent === "tracker" ? { ...rules, source: "sticky" } : { agent: "tracker", intent: "legacy", args: rules.args, confidence: 0.9, source: "sticky", reason: "pasted recruiting email" };
    return { decision, rules };
  }

  const llm = await classifyOnDevice(text, companies, ctx);
  if (llm) {
    if (rules.confidence >= 0.85 && llm.agent !== rules.agent) {
      return { decision: rules, rules };
    }
    const sameAgent = llm.agent === rules.agent;
    return {
      decision: {
        ...llm,
        intent: sameAgent && llm.intent !== rules.intent && rules.confidence >= 0.8 ? rules.intent : llm.intent,
        args: { ...(sameAgent ? rules.args : {}), ...llm.args },
        followUps: sameAgent ? rules.followUps : undefined,
      },
      rules,
    };
  }
  return { decision: rules, rules };
}
