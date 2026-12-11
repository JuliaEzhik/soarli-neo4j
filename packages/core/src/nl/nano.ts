/**
 * Phase 4 — Gemini Nano arbiter (on-device only).
 * Called only when scored rules are unsure; may pick solely among top-3 registry candidates + "none".
 * Meaning conflicts use nanoMeaningPrompt with a local conversation window (still ONLY_ON_DEVICE).
 */
import type { AgentId, RouteDecision } from "../agents/types.ts";
import type { ConversationTurnSnippet } from "./context.ts";
import { findCompanyMention } from "./guards.ts";
import type { MeaningCandidate, MeaningId } from "./meaning.ts";
import { INTENT_REGISTRY, intentById, registryPromptLines } from "./registry.ts";
import { scoreIntents, type RouteHints, type ScoredIntent } from "./score.ts";
import { isGraphRoute, type IntentDef } from "./types.ts";

export const NANO_ACCEPT_CONFIDENCE = 0.7;
/** Rules are "sure" when top score and margin clear these bars — skip Nano. */
export const RULES_SURE_SCORE = 0.85;
export const RULES_SURE_MARGIN = 0.15;

export interface NanoRouteContext {
  /** Last ≤4 turns as `agent/intent` (or registry id) labels — never raw message text. */
  recentIntentLabels?: string[];
  /** At most one company from ConversationFocus. */
  focusCompany?: string | null;
  companies?: string[];
  /** Phase 7 local lessons (utterance → intent), never raw CV/notes. */
  lessons?: Array<{ utterance: string; resolvedIntent: string }>;
}

export interface NanoRoutePick {
  intentId: string;
  confidence: number;
  company: string;
}

function decisionFromDef(
  def: IntentDef,
  confidence: number,
  company: string | null,
  reason: string,
): RouteDecision {
  const args: Record<string, unknown> = company ? { company } : {};
  if (isGraphRoute(def.route)) {
    return {
      agent: "manager",
      intent: "general",
      args: { ...args, graphKind: def.route.graph },
      confidence,
      source: "llm",
      reason,
    };
  }
  return {
    agent: def.route.agent,
    intent: def.route.intent,
    args,
    confidence,
    source: "llm",
    reason,
  };
}

/** Whether scored rules alone should route without calling Nano. */
export function rulesAreSure(top: ScoredIntent[]): boolean {
  const best = top[0];
  if (!best || best.score < RULES_SURE_SCORE) return false;
  const second = top[1];
  if (!second) return true;
  return best.score - second.score >= RULES_SURE_MARGIN;
}

/** Skip Nano when scored top-3 already clear (Phase 4: only arbiter when unsure). */
export function shouldSkipNano(text: string, hints: RouteHints = {}): boolean {
  return rulesAreSure(scoreIntents(text, hints));
}

/** Candidate ids for Nano: top-3 scorer hits, or a short fallback slate when nothing scored. */
export function nanoCandidateIds(text: string, hints: RouteHints = {}): string[] {
  const top = scoreIntents(text, hints);
  if (top.length) return top.map((s) => s.id);
  // Unsure fallback: common ambiguous intents Nano may still pick among.
  return ["chat.help", "manager.daily_plan", "jobScout.top_matches", "followUp.stale", "graph.rejection_review"].filter((id) =>
    INTENT_REGISTRY.some((i) => i.id === id),
  ).slice(0, 3);
}

export function nanoRouterSchema(candidateIds: string[]) {
  const ids = [...new Set([...candidateIds, "none"])];
  return {
    type: "object",
    properties: {
      intent: { type: "string", enum: ids },
      confidence: { type: "number" },
      company: { type: "string" },
    },
    required: ["intent", "confidence", "company"],
  } as const;
}

/** Prompt for ONLY_ON_DEVICE Nano: candidates only + intent labels + optional focus company + user sentence. */
export function nanoRouterPrompt(text: string, candidateIds: string[], ctx: NanoRouteContext = {}): string {
  const defs = candidateIds.map((id) => intentById(id)).filter(Boolean) as IntentDef[];
  const catalogue = defs.length
    ? defs.map((i) => {
        const route = isGraphRoute(i.route) ? `graph:${i.route.graph}` : `${i.route.agent}/${i.route.intent}`;
        const ex = i.examples.slice(0, 3).map((e) => JSON.stringify(e)).join("; ");
        return `- ${i.id} → ${route}\n  Use when: ${i.useWhen}\n  Not for: ${i.notFor}\n  Examples: ${ex}`;
      })
    : registryPromptLines(2).slice(0, 6);

  const recent = (ctx.recentIntentLabels ?? []).slice(-4);
  const company =
    (ctx.focusCompany && ctx.focusCompany.trim()) ||
    findCompanyMention(text, ctx.companies) ||
    "";
  const lessons = (ctx.lessons ?? []).slice(0, 3);

  return [
    "You route a job seeker's message to exactly one Soarli intent id from the candidates below, or \"none\".",
    "Read meaning, not keywords. Never invent an intent outside the list.",
    "Never answer with only \"What would you like to do?\".",
    "Hard rules: status reports (I got rejected / I applied / I got the offer) and pasted recruiting emails → tracker.* ; never followUp for a rejection report.",
    "Candidates:",
    ...catalogue,
    `- none → not job-search / unclear among candidates`,
    recent.length ? `Recent turns (intent labels only): ${recent.join(" → ")}.` : "",
    company ? `Company in focus: ${company}.` : "",
    lessons.length
      ? `Local corrections (on-device only): ${lessons.map((l) => `"${l.utterance}" → ${l.resolvedIntent}`).join("; ")}.`
      : "",
    "Return JSON: intent (one of the candidate ids or none), confidence (0–1), company (named company or empty string).",
    "",
    `Message: """${text.slice(0, 1500)}"""`,
  ]
    .filter(Boolean)
    .join("\n");
}

/**
 * Validate Nano JSON. Accepts only candidate ids (not "none") at confidence >= 0.7.
 * Returns a RouteDecision with source "llm", or null.
 */
export function coerceNanoRoute(
  data: unknown,
  candidateIds: string[],
  opts: { minConfidence?: number; focusCompany?: string | null; companies?: string[]; text?: string } = {},
): RouteDecision | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { intent?: unknown; confidence?: unknown; company?: unknown; agent?: unknown };
  const min = opts.minConfidence ?? NANO_ACCEPT_CONFIDENCE;
  const confidence =
    typeof d.confidence === "number" && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0;
  if (confidence < min) return null;

  let intentId = typeof d.intent === "string" ? d.intent.trim() : "";
  if (!intentId || intentId === "none") return null;
  if (!candidateIds.includes(intentId)) {
    // Legacy agent/intent shape from older prompts — map if unique match.
    if (typeof d.agent === "string") {
      const agent = d.agent as AgentId;
      const match = INTENT_REGISTRY.find(
        (i) =>
          !isGraphRoute(i.route) &&
          i.route.agent === agent &&
          (typeof d.intent === "string" ? i.route.intent === d.intent : candidateIds.includes(i.id)),
      );
      if (match && candidateIds.includes(match.id)) intentId = match.id;
      else return null;
    } else return null;
  }

  const def = intentById(intentId);
  if (!def) return null;

  const named =
    (typeof d.company === "string" && d.company.trim() && d.company.trim().slice(0, 120)) ||
    opts.focusCompany?.trim() ||
    (opts.text ? findCompanyMention(opts.text, opts.companies) : null) ||
    null;

  return decisionFromDef(def, confidence, named, `Gemini Nano → ${intentId}`);
}

/** Legacy full-catalogue prompt (thin wrapper). Prefer nanoRouterPrompt with top-3. */
export function routerPromptFull(text: string, companies: string[] = []): string {
  return nanoRouterPrompt(
    text,
    INTENT_REGISTRY.slice(0, 12).map((i) => i.id),
    { companies },
  );
}

export interface NanoMeaningWindow {
  /** Last answer kind / graph label (legacy). */
  lastAnswerKind?: string | null;
  /** Plain-language last answer for Nano (preferred over lastAnswerKind). */
  lastAnswerSummary?: string | null;
  /** Local conversation snippets — on-device only. */
  recentConversation?: ConversationTurnSnippet[];
}

export function nanoMeaningSchema(candidateIds: string[]) {
  const ids = [...new Set(candidateIds)];
  return {
    type: "object",
    properties: {
      meaning: { type: "string", enum: ids },
      period: {
        type: "string",
        description: "Period named in the message, from the last answer, or all history",
      },
      confidence: { type: "number" },
    },
    required: ["meaning", "confidence"],
  } as const;
}

/** On-device prompt: recent turns + full meaning catalog. Never for cloud. */
export function nanoMeaningPrompt(
  text: string,
  candidates: MeaningCandidate[],
  window: NanoMeaningWindow = {},
): string {
  const lines = candidates.map((c) => `- ${c.id}: ${c.description}`);
  const turns = (window.recentConversation ?? []).slice(-3);
  const turnLines = turns.length
    ? turns.map((t, i) => `  ${i + 1}. User: """${t.user.slice(0, 240)}""" → ${t.answerSummary}`).join("\n")
    : "  (none)";
  return [
    "You choose what the job seeker's new message means. Meanings are listed below with one-line descriptions.",
    "Use the recent conversation. Prefer a meaning that names its own request over reusing the previous answer, unless the message is a short follow-up (why?, and FinTech?).",
    "Return only a meaning id from the list.",
    "Also return period: the period named in the message, the period of the last answer, or \"all history\".",
    window.lastAnswerSummary
      ? `Last answer: ${window.lastAnswerSummary}.`
      : window.lastAnswerKind
        ? `Last answer kind: ${window.lastAnswerKind}.`
        : "",
    "Recent turns (local, on-device only):",
    turnLines,
    "Meanings:",
    ...lines,
    'Return JSON: { "meaning": "<id>", "period": "<period or all history>", "confidence": 0-1 }.',
    "",
    `New message: """${text.slice(0, 1500)}"""`,
  ]
    .filter(Boolean)
    .join("\n");
}

export type CoerceNanoMeaningResult = {
  meaning: MeaningCandidate;
  period?: string | null;
};

/**
 * Accept a known catalog meaning at confidence ≥ 0.7 (coerceNanoRoute style).
 * Resolves via candidates first, then optional catalog resolver for full-catalog Nano.
 */
export function coerceNanoMeaning(
  data: unknown,
  candidates: MeaningCandidate[],
  opts: {
    minConfidence?: number;
    resolveId?: (id: string) => MeaningCandidate | null;
  } = {},
): MeaningCandidate | null {
  return coerceNanoMeaningDetailed(data, candidates, opts)?.meaning ?? null;
}

/** Same as coerceNanoMeaning, also returns Nano's period when present. */
export function coerceNanoMeaningDetailed(
  data: unknown,
  candidates: MeaningCandidate[],
  opts: {
    minConfidence?: number;
    resolveId?: (id: string) => MeaningCandidate | null;
  } = {},
): CoerceNanoMeaningResult | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { meaning?: unknown; confidence?: unknown; period?: unknown };
  const min = opts.minConfidence ?? NANO_ACCEPT_CONFIDENCE;
  const confidence =
    typeof d.confidence === "number" && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0;
  if (confidence < min) return null;
  const id = typeof d.meaning === "string" ? (d.meaning.trim() as MeaningId) : "";
  if (!id) return null;
  const meaning = candidates.find((c) => c.id === id) ?? opts.resolveId?.(id) ?? null;
  if (!meaning) return null;
  const period = typeof d.period === "string" && d.period.trim() ? d.period.trim() : null;
  return { meaning, period };
}
