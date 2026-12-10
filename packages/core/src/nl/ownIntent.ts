import { isStrictCreateApplicationCommand } from "../industryBreakdown.ts";
import { APPLY_ASK } from "./applyAsk.ts";
import { findCompanyMention, isSpecialistCommand } from "./guards.ts";
import { hardRoute, scoreIntents } from "./score.ts";

/**
 * "Intent first, context second."
 *
 * A message that carries its own clear request ("write a cover letter for X", "which jobs can I apply for?",
 * "how many applications are open?", "add application at Spotify…") is routed by what it says. The previous
 * answer is only used to resolve genuinely elliptical follow-ups ("and which positions?", "and FinTech?",
 * "is it the field or just volume?", "make it shorter", "the second one").
 */

/** Elliptical lead-ins that only make sense relative to the previous answer. */
const LEAD_IN =
  /^(?:and|und|so|or|oder|but|also|what about|how about|only|why|which ones?|is it|was it|is that|does that|do you think|liegt es an)\b/i;

/** Pronoun / list references to something already on screen ("that one", "the second one", "for it"). */
const DEICTIC =
  /\b(?:that|this|those|these|the (?:first|second|third|last|same|other))\s+(?:one|ones|role|job|jobs|position|positions|application|applications|company|draft|letter)\b|\bthe (?:first|second|third|last) one\b|\b(?:for|about|to|with) (?:it|them)\b|\b(?:it|them)\s*[?.!]*$|\bnumber \d\b|\b#\d\b|\b(?:they|their|them)\b/i;

/** Imperative commands that name an action (not "show"/"list", which are also used as chip follow-ups). */
const IMPERATIVE =
  /^(?:(?:please|bitte|can you|could you|kannst du|könntest du|help me)\s+)*(?:write|draft|compose|add|mark|move|delete|remove|prepare|schedule|create|log|update|apply|schreib\w*|verfasse\w*|erstelle\w*|füge\w*|markiere\w*|bereite\w*|plane?\w*)\b/i;

/** Wording that can only be about the rows of the last answer ("did I apply mostly to software?", "just volume?"). */
const ANSWER_CUE = /\b(?:mostly|the most|applied there|just volume|field or just|more than the others|compared to the others|am meisten|oder habe ich)\b/i;

export function hasLeadIn(raw: string): boolean {
  return LEAD_IN.test(raw.trim());
}
export function hasDeictic(raw: string): boolean {
  return DEICTIC.test(raw.trim());
}

/** True when the message points back at the last answer (deictic / answer-only cues). */
export function refersToLastAnswer(raw: string): boolean {
  const t = raw.trim();
  if (!t) return false;
  return DEICTIC.test(t) || ANSWER_CUE.test(t);
}
export interface OwnIntent {
  own: boolean;
  why: string | null;
}

/**
 * True when the message names its own action/question, so conversation context must not replace it.
 * False for elliptical follow-ups and for messages that point back at the last answer ("that one", "it").
 */
export function ownIntent(raw: string, companies: string[] = []): OwnIntent {
  const t = raw.trim();
  if (!t) return { own: false, why: null };
  if (DEICTIC.test(t) || ANSWER_CUE.test(t)) return { own: false, why: null };
  if (isSpecialistCommand(t)) return { own: true, why: "specialist command" };
  if (isStrictCreateApplicationCommand(t)) return { own: true, why: "create command" };
  if (APPLY_ASK.test(t)) return { own: true, why: "asks where to apply" };
  if (IMPERATIVE.test(t)) return { own: true, why: "imperative command" };
  if (LEAD_IN.test(t)) return { own: false, why: null };
  const hard = hardRoute(t, { companies });
  if (hard && !(hard.agent === "manager" && hard.intent === "general")) {
    return { own: true, why: `rule ${hard.agent}/${hard.intent}` };
  }
  const top = scoreIntents(t, { companies })[0];
  if (top && top.score >= 0.8 && !top.id.startsWith("chat.") && !top.id.startsWith("graph.")) {
    return { own: true, why: `score ${top.id} ${top.score.toFixed(2)}` };
  }
  // A named company plus a question is about that company, not about the previous answer's rows.
  if (findCompanyMention(t, companies) && /\?\s*$/.test(t) && !/\b(that|it|those|there)\b/i.test(t)) {
    return { own: true, why: "question about a named company" };
  }
  return { own: false, why: null };
}

/**
 * Short message that only makes sense relative to the previous answer ("and which positions?", "the second one?",
 * "why?", "und welche Stellen?"). Used by the legacy fallback that asks "Do you mean the … above?".
 */
export function isElliptical(raw: string, companies: string[] = []): boolean {
  const t = raw.trim();
  if (!t || t.split(/\s+/).length > 8) return false;
  if (ownIntent(t, companies).own) return false;
  return LEAD_IN.test(t) || DEICTIC.test(t) || /\b(?:above|you just (?:showed|said)|the (?:ranking|breakdown|review|list))\b/i.test(t);
}
