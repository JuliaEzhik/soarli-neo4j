/**
 * Collect every candidate meaning a message matches, then pick by specificity
 * (own request beats context reuse). Pattern order must not decide the route.
 * On-device Nano may choose from the full catalog; word lists are the fallback.
 */
import type { AgentId, RouteDecision } from "../agents/types.ts";
import {
  isExplainLastQuestion,
  isPositionsAsk,
} from "../industryBreakdown.ts";
import { asksWhereToApply } from "./applyAsk.ts";
import type { ConversationFocus } from "./context.ts";
import { isSpecialistCommand } from "./guards.ts";
import { hasLeadIn, isElliptical, refersToLastAnswer } from "./ownIntent.ts";
import {
  asksIndustryFit,
  asksIndustryFocus,
  asksPositionAdvice,
  asksSearchFocus,
  isLearningAsk,
} from "./registry.ts";

export type MeaningId =
  | "positions_behind_last_answer"
  | "search_focus"
  | "where_to_apply"
  | "learning"
  | "specialist_command"
  | "explain_last"
  | "industry_focus"
  | "position_advice"
  /** Nano-catalog aliases / extras (map to routes via candidateFromCatalogId). */
  | "industry_advice"
  | "positions_list"
  | "rejection_review"
  | "industry_rejections"
  | "draft"
  | "tracker"
  | "interview_prep"
  | "cv_advice"
  | "greeting";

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
  "draft",
  "learning",
  "where_to_apply",
  "industry_focus",
  "industry_advice",
  "search_focus",
  "position_advice",
];

const CONTEXT_ORDER: MeaningId[] = ["positions_behind_last_answer", "positions_list", "explain_last"];

const ADVICE_OWN = new Set<MeaningId>(["industry_focus", "industry_advice", "search_focus", "position_advice"]);

const DESCRIPTIONS: Record<MeaningId, string> = {
  positions_behind_last_answer: "List job titles/positions behind the last analytic answer (plural)",
  positions_list: "Show the positions behind the previous answer (plural list)",
  search_focus: "Recommend which industries/roles to focus the search on next",
  where_to_apply: "Job Scout: which open roles fit / can I apply to",
  learning: "Learning Coach: what to learn or practise next",
  specialist_command: "Specialist command (cover letter, follow-up email, interview prep, …)",
  draft: "Draft a cover letter, follow-up, or recruiter reply",
  explain_last: "Explain or filter a row of the last analytic answer (why?, and FinTech?)",
  industry_focus: "Which industry works better / should I focus on (outcome ranking)",
  industry_advice: "Which industry works better / is better / gives more interviews / should I focus on",
  position_advice: "Which position or role works better / should I focus on; bare singular which position?",
  rejection_review: "Cross-application rejection review / what went wrong",
  industry_rejections: "Where am I rejected most by industry",
  tracker: "Tracker status update or list applications",
  interview_prep: "Interview Coach prep",
  cv_advice: "CV tips / what to tweak on the CV",
  greeting: "Hello / thanks / small talk",
};

function mk(
  id: MeaningId,
  kind: MeaningKind,
  agent: AgentId,
  intent: string,
  args: Record<string, unknown> = {},
): MeaningCandidate {
  return { id, kind, description: DESCRIPTIONS[id], agent, intent, args };
}

/** Full Nano catalog — every meaning with a one-line description. */
export function meaningCatalog(): MeaningCandidate[] {
  return [
    mk("industry_advice", "own", "manager", "general", { graphKind: "whereToFocus", industryOnly: true }),
    mk("position_advice", "own", "manager", "general", {
      graphKind: "whereToFocus",
      industryOnly: false,
      positionAdvice: true,
    }),
    mk("positions_list", "context", "manager", "list_positions", {}),
    mk("where_to_apply", "own", "jobScout", "top_matches", {}),
    mk("rejection_review", "own", "manager", "general", { graphKind: "whatWentWrong" }),
    mk("industry_rejections", "own", "manager", "general", { graphKind: "rejectionsByIndustry" }),
    mk("learning", "own", "learningCoach", "recommend", {}),
    mk("explain_last", "context", "manager", "explain_last", {}),
    mk("draft", "own", "writer", "cover_letter", {}),
    mk("tracker", "own", "tracker", "legacy", {}),
    mk("interview_prep", "own", "interviewCoach", "prep", {}),
    mk("cv_advice", "own", "jobScout", "cv_tips", {}),
    mk("greeting", "own", "manager", "general", {}),
    mk("search_focus", "own", "manager", "general", { graphKind: "whereToFocus", industryOnly: false }),
    mk("industry_focus", "own", "manager", "general", { graphKind: "whereToFocus", industryOnly: true }),
    mk("positions_behind_last_answer", "context", "manager", "list_positions", {}),
    mk("specialist_command", "own", "manager", "general", {}),
  ];
}

/** Resolve a Nano meaning id to a catalog candidate (aliases included). */
export function candidateFromCatalogId(id: string): MeaningCandidate | null {
  const catalog = meaningCatalog();
  const direct = catalog.find((c) => c.id === id);
  if (direct) return direct;
  if (id === "industry_focus") {
    return catalog.find((c) => c.id === "industry_advice") ?? null;
  }
  if (id === "positions_behind_last_answer") {
    return catalog.find((c) => c.id === "positions_list") ?? null;
  }
  if (id === "specialist_command") {
    return catalog.find((c) => c.id === "draft") ?? null;
  }
  return null;
}

function routeKey(c: MeaningCandidate): string {
  const gk = typeof c.args.graphKind === "string" ? c.args.graphKind : "";
  const pa = c.args.positionAdvice ? ":pos" : "";
  return `${c.agent}/${c.intent}${gk ? `:${gk}` : ""}${pa}`;
}

function preferOrder(list: MeaningCandidate[], order: MeaningId[]): MeaningCandidate {
  for (const id of order) {
    const hit = list.find((c) => c.id === id);
    if (hit) return hit;
  }
  return list[0]!;
}

/** Bare plural positions follow-ups that reuse the last answer (not singular advice). */
export function isBarePositionsFollowUp(text: string): boolean {
  const t = text.trim();
  if (!t) return false;
  if (
    /^(?:(?:and|so|und)\s+)?(?:in\s+)?(?:which|what)\s+(?:job\s+titles?|positions|roles|jobs)(?:\s+in\s+[\w &/+.-]+)?\??$/i.test(
      t,
    )
  ) {
    return true;
  }
  if (/^(?:(?:and|so|und)\s+)?in\s+(?:which|what|welchen?)\s+(?:positions|roles|stellen)\??$/i.test(t)) {
    return true;
  }
  if (/^(?:und\s+)?welche[nrs]?\s+(?:Stellen|Positionen|Rollen)\??$/i.test(t)) return true;
  // Chip wording: label and value are "Show all positions"
  if (
    /^(?:(?:and|so|und)\s+)?(?:please\s+)?(?:show(?:\s+me)?|list)(?:\s+all)?(?:\s+the)?\s+(?:job\s+titles?|positions|roles|jobs|stellen|positionen|rollen)\??$/i.test(
      t,
    )
  ) {
    return true;
  }
  return false;
}

/** Prefer context reuse only for genuinely elliptical follow-ups. */
export function prefersContextReuse(text: string, companies: string[] = []): boolean {
  if (isElliptical(text, companies)) return true;
  if (hasLeadIn(text) && isPositionsAsk(text) && !asksPositionAdvice(text) && isBarePositionsFollowUp(text)) {
    return true;
  }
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
    out.push(mk("specialist_command", "own", "manager", "general"));
  }

  if (asksWhereToApply(raw)) {
    out.push(mk("where_to_apply", "own", "jobScout", "top_matches"));
  }

  if (isLearningAsk(raw)) {
    out.push(mk("learning", "own", "learningCoach", "recommend"));
  }

  if (asksIndustryFocus(raw) || asksIndustryFit(raw)) {
    out.push(
      mk("industry_focus", "own", "manager", "general", { graphKind: "whereToFocus", industryOnly: true }),
    );
  } else if (asksSearchFocus(raw)) {
    out.push(
      mk("search_focus", "own", "manager", "general", { graphKind: "whereToFocus", industryOnly: false }),
    );
  } else if (asksPositionAdvice(raw)) {
    out.push(
      mk("position_advice", "own", "manager", "general", {
        graphKind: "whereToFocus",
        industryOnly: false,
        positionAdvice: true,
      }),
    );
  }

  // Candidate only — exemptions removed from isPositionsAsk; specificity decides later.
  if (isPositionsAsk(raw) && !asksPositionAdvice(raw)) {
    out.push(mk("positions_behind_last_answer", "context", "manager", "list_positions"));
  }

  if (isExplainLastQuestion(raw, focus, { companies })) {
    out.push(
      mk("explain_last", "context", "manager", "explain_last", {
        kind: focus?.lastAnswer?.kind ?? focus?.lastGraphKind ?? undefined,
      }),
    );
  }

  return out;
}

/**
 * Resolve by specificity: own request beats context reuse; context only for elliptical follow-ups.
 * Own advice meanings win even after "and/so/und" unless the message refers back to the last answer.
 */
export function pickMeaning(
  candidates: MeaningCandidate[],
  text: string,
  companies: string[] = [],
): MeaningPick | null {
  if (!candidates.length) return null;

  const own = candidates.filter((c) => c.kind === "own");
  const context = candidates.filter((c) => c.kind === "context");
  const hasAdviceOwn = own.some((c) => ADVICE_OWN.has(c.id));
  let elliptical = prefersContextReuse(text, companies);
  if (hasAdviceOwn && !refersToLastAnswer(text)) {
    elliptical = false;
  }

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
