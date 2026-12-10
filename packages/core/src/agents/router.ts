import { coerceNanoRoute, nanoRouterPrompt } from "../nl/nano.ts";
import { INTENT_REGISTRY } from "../nl/registry.ts";
import {
  findCompanyMention as findCompanyMentionFromNl,
  isSpecialistCommand as isSpecialistCommandFromNl,
  looksLikePastedLetter as looksLikePastedLetterFromNl,
  maskCompanyMentions as maskCompanyMentionsFromNl,
  reportsRejection as reportsRejectionFromNl,
} from "../nl/guards.ts";
import { asksRejectionInsight as asksRejectionInsightFromNl } from "../nl/rejectionIntent.ts";
import { routeByScoredRules, type RouteHints as NlRouteHints } from "../nl/score.ts";
import { AGENT_META, SPECIALIST_IDS, type AgentId, type RouteDecision, type SpecialistId } from "./types.ts";

export interface RouteHints {
  /** Company names from My applications, for extracting "follow up with Siemens". */
  companies?: string[];
}

export const findCompanyMention = findCompanyMentionFromNl;
export const maskCompanyMentions = maskCompanyMentionsFromNl;
export const isSpecialistCommand = isSpecialistCommandFromNl;
export const looksLikePastedLetter = looksLikePastedLetterFromNl;
/** @deprecated Prefer import from nl — kept for existing agent tests. */
export const asksRejectionInsight = asksRejectionInsightFromNl;
export const reportsRejection = reportsRejectionFromNl;

/**
 * Deterministic intent classifier. Used when Gemini Nano is unavailable, fails, or is unsure.
 * Phase 2: hard guarantees first, then scored INTENT_REGISTRY (no company catch-all).
 */
export function routeByRules(text: string, hints: RouteHints = {}): RouteDecision {
  return routeByScoredRules(text, hints as NlRouteHints);
}

/* ---------- LLM classification (Gemini Nano, on-device) — thin wrappers over nl/nano ---------- */

const ROUTABLE: AgentId[] = ["manager", ...SPECIALIST_IDS];

/** @deprecated Prefer nanoRouterSchema(candidateIds). Kept for callers that still expect agent/intent. */
export const ROUTER_SCHEMA = {
  type: "object",
  properties: {
    agent: { type: "string", enum: ROUTABLE },
    intent: { type: "string" },
    confidence: { type: "number" },
    company: { type: "string" },
  },
  required: ["agent", "intent", "confidence", "company"],
} as const;

/**
 * Full-catalogue Nano prompt (legacy). Prefer `nanoRouterPrompt(text, nanoCandidateIds(...), ctx)`.
 * Still teaches Use-when / Not-for from the registry and forbids a bare "What would you like to do?".
 */
export function routerPrompt(text: string, companies: string[] = []): string {
  const ids = INTENT_REGISTRY.map((i) => i.id);
  return nanoRouterPrompt(text, ids, { companies });
}

/** Validate a model answer; null when it isn't usable (unknown agent or intent, or low confidence). */
export function coerceRoute(data: unknown, minConfidence = 0.6): RouteDecision | null {
  if (!data || typeof data !== "object") return null;
  const d = data as { agent?: unknown; intent?: unknown; confidence?: unknown; company?: unknown };

  // Phase 4 shape: { intent: registryId, confidence, company }
  if (typeof d.intent === "string" && d.intent.includes(".")) {
    const ids = INTENT_REGISTRY.map((i) => i.id);
    if (ids.includes(d.intent)) {
      return coerceNanoRoute(data, ids, { minConfidence });
    }
  }

  const agent = typeof d.agent === "string" && (ROUTABLE as string[]).includes(d.agent) ? (d.agent as AgentId) : null;
  if (!agent) return null;
  const intents = AGENT_META[agent].intents;
  const intent = typeof d.intent === "string" && intents.includes(d.intent) ? d.intent : intents[0];
  const confidence = typeof d.confidence === "number" && Number.isFinite(d.confidence) ? Math.max(0, Math.min(1, d.confidence)) : 0;
  if (confidence < minConfidence) return null;
  const company = typeof d.company === "string" && d.company.trim() ? { company: d.company.trim().slice(0, 120) } : {};
  return { agent, intent, args: company, confidence, source: "llm", reason: "Gemini Nano intent classification" };
}

export function isSpecialist(id: AgentId): id is SpecialistId {
  return id !== "manager";
}
