import {
  coerceNanoMeaning,
  coerceNanoRoute,
  isSpecialistCommand,
  meaningCandidates,
  nanoCandidateIds,
  nanoMeaningPrompt,
  nanoMeaningSchema,
  nanoRouterPrompt,
  nanoRouterSchema,
  pickMeaning,
  reportsRejection,
  resolveFollowUp,
  routeByRules,
  shouldSkipNano,
  type MeaningCandidate,
  type RouteDecision,
} from "@soarli/core";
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

/**
 * Gemini Nano arbiter (on-device only). Null when Nano is unavailable, skipped as sure,
 * fails, picks "none", or confidence < 0.7. May only choose among top-3 registry candidates.
 */
async function classifyOnDevice(text: string, companies: string[], ctx: AgentContext): Promise<RouteDecision | null> {
  if (ctx.app.device !== "available") return null;
  if (shouldSkipNano(text, { companies })) return null;

  const focus = ctx.legacy?.runtime?.conversationFocus;
  const candidates = nanoCandidateIds(text, { companies });
  if (!candidates.length) return null;

  try {
    const prompt = nanoRouterPrompt(text, candidates, {
      companies,
      focusCompany: focus?.lastCompany ?? null,
      recentIntentLabels: focus?.recentIntentLabels ?? [],
    });
    const schema = nanoRouterSchema(candidates);
    const res = await ctx.app.runner.json("ONLY_ON_DEVICE", prompt, schema);
    if (res.where !== "LOCAL") return null;
    return coerceNanoRoute(res.data, candidates, {
      focusCompany: focus?.lastCompany ?? null,
      companies,
      text,
    });
  } catch {
    return null;
  }
}

/**
 * When meaning candidates conflict, ask on-device Nano with the local conversation window.
 * Never overrides specialist commands or pending tracker flows. Falls back to deterministic pick.
 */
export async function resolveMeaningForTurn(
  text: string,
  ctx: AgentContext,
): Promise<{ meaning: MeaningCandidate | null; conflict: boolean; candidates: MeaningCandidate[] }> {
  const companies = companyHints(ctx);
  const focus = ctx.legacy?.runtime?.conversationFocus;
  const candidates = meaningCandidates(text, focus, { companies });
  const picked = pickMeaning(candidates, text, companies);
  if (!picked) return { meaning: null, conflict: false, candidates };

  if (
    picked.conflict &&
    ctx.app.device === "available" &&
    !isSpecialistCommand(text) &&
    !hasPendingTrackerFlow(ctx.legacy?.runtime)
  ) {
    try {
      const prompt = nanoMeaningPrompt(text, picked.candidates, {
        lastAnswerKind: focus?.lastAnswer?.kind ?? focus?.lastGraphKind ?? focus?.lastIntent ?? null,
        recentConversation: focus?.recentConversation ?? [],
      });
      const schema = nanoMeaningSchema(picked.candidates.map((c) => c.id));
      const res = await ctx.app.runner.json("ONLY_ON_DEVICE", prompt, schema);
      if (res.where === "LOCAL") {
        const nano = coerceNanoMeaning(res.data, picked.candidates);
        if (nano) return { meaning: nano, conflict: true, candidates };
      }
    } catch {
      /* deterministic fallback */
    }
  }

  return { meaning: picked.pick, conflict: picked.conflict, candidates };
}

/**
 * Manager routing: (0) conversation follow-ups, (1) sticky tracker flows / rejection reports / pasted
 * emails, (2) scored rules; when unsure, Gemini Nano arbiter among top-3. High-confidence rules beat
 * Nano when they disagree.
 */
export async function routeRequest(text: string, ctx: AgentContext): Promise<{ decision: RouteDecision; rules: RouteDecision }> {
  const companies = companyHints(ctx);
  const rules = routeByRules(text, { companies });

  if (hasPendingTrackerFlow(ctx.legacy?.runtime)) {
    return { decision: { agent: "tracker", intent: "legacy", args: {}, confidence: 1, source: "sticky", reason: "continuing a multi-step tracker flow" }, rules };
  }

  const { meaning } = await resolveMeaningForTurn(text, ctx);
  const follow = resolveFollowUp(text, ctx.legacy?.runtime?.conversationFocus, { companies, meaning });
  if (follow) {
    return { decision: { ...follow.decision, reason: follow.note }, rules };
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
