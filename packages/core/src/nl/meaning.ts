/**
 * Collect every candidate meaning a message matches, then pick by specificity
 * (own request beats context reuse). Pattern order must not decide the route.
 */
import type { AgentId, RouteDecision } from "../agents/types.ts";
import {
  isExplainLastQuestion,
  isPositionsAsk,
} from "../industryBreakdown.ts";
import { asksWhereToApply } from "./applyAsk.ts";
import type { ConversationFocus } from "./context.ts";
import { isSpecialistCommand } from "./guards.ts";
import { hasLeadIn, isElliptical } from "./ownIntent.ts";
import { asksIndustryFit, asksIndustryFocus, asksSearchFocus, isLearningAsk } from "./registry.ts";

export type MeaningId =
  | "positions_behind_last_answer"
  | "search_focus"
  | "where_to_apply"
  | "learning"
  | "specialist_command"
  | "explain_last"
  | "industry_focus";

export type MeaningKind = "own" | "context";

export interface MeaningCandidate {
  id: MeaningId;
  kind: MeaningKind;
  /** One-line description for on-device Nano. */
  description: string;
  agent: AgentId;
  intent: string;
  args: Record<string, unknown>;
}

export interface MeaningPick {
  pick: MeaningCandidate;
  /** True when ≥2 remaining candidates lead to different routes and the message is not clearly elliptical. */
  conflict: boolean;
  candidates: MeaningCandidate[];
}

const OWN_ORDER: MeaningId[] = [
  "specialist_command",
  "learning",
  "where_to_apply",
  "industry_focus",
  "search_focus",
];

const CONTEXT_ORDER: MeaningId[] = ["positions_behind_last_answer", "explain_last"];

const DESCRIPTIONS: Record<MeaningId, string> = {
  positions_behind_last_answer: "List job titles/positions behind the last analytic answer",
  search_focus: "Recommend which industries/roles to focus the search on next",
  where_to_apply: "Job Scout: which open roles fit / can I apply to",
  learning: "Learning Coach: what to learn or practise next",
  specialist_command: "Specialist command (cover letter, follow-up email, interview prep, …)",
  explain_last: "Explain or filter a row of the last analytic answer",
  industry_focus: "Recommend which industry to focus on (industry-only)",
};

function routeKey(c: MeaningCandidate): string {
  const gk = typeof c.args.graphKind === "string" ? c.args.graphKind : "";
  return `${c.agent}/${c.intent}${gk ? `:${gk}` : ""}`;
}

function preferOrder(list: MeaningCandidate[], order: MeaningId[]): MeaningCandidate {
  for (const id of order) {
    const hit = list.find((c) => c.id === id);
    if (hit) return hit;
  }
  return list[0]!;
}

/** Bare / lead-in positions follow-ups that reuse the last answer. */
export function isBarePositionsFollowUp(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    /^(?:(?:and|so|und)\s+)?(?:in\s+)?(?:which|what)\s+(?:job\s+titles?|positions?|roles?|jobs?)(?:\s+in\s+[\w &/+.-]+)?\??$/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/^(?:(?:and|so|und)\s+)?in\s+(?:which|what|welchen?)\s+(?:position|positions|role|roles|stelle|stellen)\??$/i.test(t)) {
    return true;
  }
  if (/^(?:und\s+)?welche[nrs]?\s+(?:Stellen|Positionen|Rollen)\??$/i.test(t)) return true;
  return false;
}

/** Prefer context reuse only for genuinely elliptical follow-ups. */
export function prefersContextReuse(text: string, companies: string[] = []): boolean {
  if (isElliptical(text, companies)) return true;
  if (hasLeadIn(text) && isPositionsAsk(text)) return true;
  if (isBarePositionsFollowUp(text)) return true;
  return false;
}

/**
 * All meanings the message matches (detectors do not decide — they only nominate).
 */
export function meaningCandidates(
  text: string,
  focus: ConversationFocus | null | undefined,
  hints: { companies?: string[] } = {},
): MeaningCandidate[] {
  const raw = text.trim();
  if (!raw) return [];
  const companies = hints.companies ?? [];
  const out: MeaningCandidate[] = [];

  if (isSpecialistCommand(raw)) {
    out.push({
      id: "specialist_command",
      kind: "own",
      description: DESCRIPTIONS.specialist_command,
      agent: "manager",
      intent: "general",
      args: {},
    });
  }

  if (asksWhereToApply(raw)) {
    out.push({
      id: "where_to_apply",
      kind: "own",
      description: DESCRIPTIONS.where_to_apply,
      agent: "jobScout",
      intent: "top_matches",
      args: {},
    });
  }

  if (isLearningAsk(raw)) {
    out.push({
      id: "learning",
      kind: "own",
      description: DESCRIPTIONS.learning,
      agent: "learningCoach",
      intent: "recommend",
      args: {},
    });
  }

  if (asksIndustryFocus(raw) || asksIndustryFit(raw)) {
    out.push({
      id: "industry_focus",
      kind: "own",
      description: DESCRIPTIONS.industry_focus,
      agent: "manager",
      intent: "general",
      args: { graphKind: "whereToFocus", industryOnly: true },
    });
  } else if (asksSearchFocus(raw)) {
    out.push({
      id: "search_focus",
      kind: "own",
      description: DESCRIPTIONS.search_focus,
      agent: "manager",
      intent: "general",
      args: { graphKind: "whereToFocus", industryOnly: false },
    });
  }

  // Candidate only — exemptions removed from isPositionsAsk; specificity decides later.
  if (isPositionsAsk(raw)) {
    out.push({
      id: "positions_behind_last_answer",
      kind: "context",
      description: DESCRIPTIONS.positions_behind_last_answer,
      agent: "manager",
      intent: "list_positions",
      args: {},
    });
  }

  if (isExplainLastQuestion(raw, focus, { companies })) {
    out.push({
      id: "explain_last",
      kind: "context",
      description: DESCRIPTIONS.explain_last,
      agent: "manager",
      intent: "explain_last",
      args: {
        kind: focus?.lastAnswer?.kind ?? focus?.lastGraphKind ?? undefined,
      },
    });
  }

  return out;
}

/**
 * Resolve by specificity: own request beats context reuse; context only for elliptical follow-ups.
 */
export function pickMeaning(
  candidates: MeaningCandidate[],
  text: string,
  companies: string[] = [],
): MeaningPick | null {
  if (!candidates.length) return null;

  const elliptical = prefersContextReuse(text, companies);
  const own = candidates.filter((c) => c.kind === "own");
  const context = candidates.filter((c) => c.kind === "context");

  let remaining: MeaningCandidate[];
  if (elliptical && context.length) {
    remaining = context;
  } else if (own.length) {
    remaining = own;
  } else {
    remaining = context;
  }

  if (!remaining.length) return null;

  const order = remaining[0]!.kind === "own" ? OWN_ORDER : CONTEXT_ORDER;
  const pick = preferOrder(remaining, order);
  const distinct = new Set(remaining.map(routeKey));
  const conflict = remaining.length >= 2 && distinct.size >= 2 && !elliptical;

  return { pick, conflict, candidates };
}

/** Build a RouteDecision from a meaning candidate (follow-up / early route). */
export function decisionFromMeaning(
  meaning: MeaningCandidate,
  reason: string,
): RouteDecision {
  return {
    agent: meaning.agent,
    intent: meaning.intent,
    args: { ...meaning.args },
    confidence: 1,
    source: "context",
    reason,
  };
}
