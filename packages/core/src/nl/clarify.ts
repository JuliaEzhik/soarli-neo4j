/**
 * Phase 5 — one clarifying question + 2–3 chips from real data (never repeat; second unclear → assume).
 */
import { findCompanyMention } from "./guards.ts";
import type { ConversationFocus } from "./context.ts";
import { normalizeText } from "./normalize.ts";
import type { RouteDecision } from "../agents/types.ts";

export interface ClarifyChip {
  id: string;
  label: string;
  value: string;
}

export interface ClarifyAsk {
  kind: "ask";
  question: string;
  chips: ClarifyChip[];
  /** First chip is the best guess. */
  bestGuess: string;
}

export interface ClarifyAssume {
  kind: "assume";
  /** Prefixed onto the eventual reply. */
  assumption: string;
  /** Re-route / act as if the user said this. */
  viaText: string;
}

export type ClarifyResult = ClarifyAsk | ClarifyAssume | null;

export interface ClarifyApp {
  company_name: string;
  vacancy_title: string;
  status?: string;
}

export interface ClarifyData {
  companies: string[];
  applications?: ClarifyApp[];
  /** Best job feed hit for “improve CV for …”. */
  topJob?: { company: string; title: string } | null;
  hasDraft?: boolean;
  lang?: "en" | "de";
  /** When >0, “where am I going wrong?” can offer Review my rejections. */
  rejectedCount?: number;
  /** Phase 6 maybe-rejection path. */
  maybeRejection?: boolean;
}

function isDe(text: string, lang?: "en" | "de"): boolean {
  if (lang === "de") return true;
  if (lang === "en") return false;
  return /[äöüß]|^\s*(hilfe|was jetzt|ich stecke)\b/i.test(text);
}

function chips(...labels: string[]): ClarifyChip[] {
  return labels.slice(0, 3).map((label, i) => ({
    id: `clarify-${i}`,
    label,
    value: label,
  }));
}

function companyOnly(text: string, companies: string[]): string | null {
  const t = text.trim().replace(/[.!?]+$/, "");
  if (!t || t.split(/\s+/).length > 3) return null;
  const hit = findCompanyMention(t, companies);
  if (hit && normalizeText(t) === normalizeText(hit)) return hit;
  // Exact case-insensitive match against a known company
  const exact = companies.find((c) => normalizeText(c) === normalizeText(t));
  return exact ?? null;
}

/** Short ambiguous utterances that should not silently fall through. */
export function isAmbiguousUtterance(text: string): boolean {
  const t = normalizeText(text).replace(/[.!?]+$/g, "").trim();
  if (!t) return false;
  if (/^(help|hilfe)$/.test(t)) return false; // capability ask, not clarify
  if (/^(what should i do today|whats next|what is next|what's next|plan for today)$/.test(t)) return false;
  return (
    /^(improve it|is it good|do the thing|tomorrow|im stuck|i am stuck|can you check it|check it)$/.test(t) ||
    /^(verbessern|was jetzt|steck fest)$/.test(t)
  );
}

function improveChips(data: ClarifyData): ClarifyChip[] {
  const job = data.topJob;
  const cv = job
    ? `Improve my CV for ${job.title} at ${job.company}`
    : data.applications?.[0]
      ? `Improve my CV for ${data.applications[0].vacancy_title} at ${data.applications[0].company_name}`
      : "Improve my CV for this role";
  return chips(cv, "Rate my last draft", "Review my rejections");
}

function companyChips(company: string): ClarifyChip[] {
  return chips(`Status of ${company}`, `Follow up with ${company}`, `Prep for ${company}`);
}

function defaultPlateChips(): ClarifyChip[] {
  return chips("What's on my plate today", "Show best matches", "Who should I chase");
}

function checkChips(data: ClarifyData): ClarifyChip[] {
  const draft = data.hasDraft !== false ? "Rate my last draft" : "Is my CV strong enough";
  return chips(draft, "Is my CV strong enough", "Review my rejections");
}

function tomorrowChips(): ClarifyChip[] {
  return chips("Prep me for tomorrow", "Show my interview schedule", "What's on my plate today");
}

function stuckChips(): ClarifyChip[] {
  return chips("What's on my plate today", "Review my rejections", "Show best matches");
}

function pickScenario(
  text: string,
  data: ClarifyData,
): { questionEn: string; questionDe: string; chips: ClarifyChip[] } | null {
  const t = normalizeText(text).replace(/[.!?]+$/g, "").trim();
  const company = companyOnly(text, data.companies);
  if (company) {
    return {
      questionEn: `What about ${company}?`,
      questionDe: `Was soll ich zu ${company} machen?`,
      chips: companyChips(company),
    };
  }
  if (/^improve it$/.test(t) || /^verbessern$/.test(t)) {
    return {
      questionEn: "What should we improve?",
      questionDe: "Was sollen wir verbessern?",
      chips: improveChips(data),
    };
  }
  if (/^(is it good|can you check it|check it)$/.test(t)) {
    return {
      questionEn: "What should I check?",
      questionDe: "Was soll ich prüfen?",
      chips: checkChips(data),
    };
  }
  if (/^do the thing$/.test(t) || /^was jetzt$/.test(t)) {
    return {
      questionEn: "Which of these did you mean?",
      questionDe: "Was meintest du?",
      chips: defaultPlateChips(),
    };
  }
  if (/^tomorrow$/.test(t)) {
    return {
      questionEn: "About tomorrow — what do you need?",
      questionDe: "Wegen morgen — was brauchst du?",
      chips: tomorrowChips(),
    };
  }
  if (/^(im stuck|i am stuck|steck fest)$/.test(t)) {
    return {
      questionEn: "Where should we start?",
      questionDe: "Wo sollen wir anfangen?",
      chips: stuckChips(),
    };
  }
  return null;
}

function maybeRejectionChips(data: ClarifyData): ClarifyChip[] {
  if ((data.rejectedCount ?? 0) >= 1) {
    return chips("Review my rejections", "Improve my CV", "Something else");
  }
  return chips("Improve my CV", "Show best matches", "Something else");
}

/**
 * Decide whether to ask a clarifying question, assume a best guess, or do nothing (caller routes normally).
 */
export function buildClarification(
  text: string,
  focus: ConversationFocus | null | undefined,
  data: ClarifyData,
  decision?: RouteDecision | null,
): ClarifyResult {
  const t = text.trim();
  if (!t) return null;

  // Capability / plan / greetings / strong routes — never clarify.
  if (/^(help|hilfe)[.!?]*$/i.test(t)) return null;
  if (decision?.reason === "greeting/thanks" || decision?.reason === "help") return null;
  if (decision?.intent === "daily_plan" && (decision.confidence ?? 0) >= 0.7) return null;
  if (decision?.source === "sticky" || decision?.source === "context" || decision?.source === "ui") return null;
  // Confirmed rejection review — Manager handles it.
  if (decision?.args && typeof decision.args.graphKind === "string" && decision.args.graphKind === "whatWentWrong" && (decision.confidence ?? 0) >= 0.85) {
    return null;
  }
  // A clear specialist/hard route must not be interrupted by chips.
  if (decision && decision.confidence >= 0.8 && !isAmbiguousUtterance(t) && !companyOnly(t, data.companies) && !data.maybeRejection) {
    return null;
  }

  const de = isDe(t, data.lang);
  let scenario = pickScenario(t, data);
  if (data.maybeRejection) {
    scenario = {
      questionEn: "What should we look at?",
      questionDe: "Worauf sollen wir schauen?",
      chips: maybeRejectionChips(data),
    };
  }
  if (!scenario) return null;

  const question = de ? scenario.questionDe : scenario.questionEn;
  const best = scenario.chips[0]?.value ?? "What's on my plate today";

  // Second unclear turn, or same question already asked → assume best guess.
  const alreadyAsked = Boolean(focus?.pendingClarification) || focus?.lastClarifyQuestion === question;
  const secondUnclear = (focus?.clarifyCount ?? 0) >= 1 && alreadyAsked;
  if (secondUnclear || (focus?.lastClarifyQuestion === question && (focus?.clarifyCount ?? 0) >= 1)) {
    return {
      kind: "assume",
      assumption: de
        ? `Ich gehe von „${best}“ aus — sag Bescheid, wenn du etwas anderes meintest.`
        : `I assumed “${best}” — tell me if you meant something else.`,
      viaText: best,
    };
  }

  // First unclear with pending but different question still open → assume previous best to avoid loops.
  if (focus?.pendingClarification && focus.lastClarifyQuestion && focus.lastClarifyQuestion !== question) {
    const prevBest = focus.pendingClarification.options[0] ?? best;
    return {
      kind: "assume",
      assumption: de
        ? `Ich gehe von „${prevBest}“ aus — sag Bescheid, wenn du etwas anderes meintest.`
        : `I assumed “${prevBest}” — tell me if you meant something else.`,
      viaText: prevBest,
    };
  }

  return {
    kind: "ask",
    question,
    chips: scenario.chips,
    bestGuess: best,
  };
}

/** True when the user message matches a pending clarify chip (tap or typed). */
export function matchesClarifyChip(text: string, focus: ConversationFocus | null | undefined): string | null {
  const pending = focus?.pendingClarification;
  if (!pending?.options?.length) return null;
  const t = normalizeText(text).replace(/[.!?]+$/g, "").trim();
  for (const opt of pending.options) {
    if (normalizeText(opt) === t) return opt;
  }
  return null;
}

/** Mark focus after emitting a clarify question. */
export function focusAfterClarifyAsk(
  prev: ConversationFocus | null | undefined,
  ask: ClarifyAsk,
  now = Date.now(),
): ConversationFocus {
  const base = prev ?? {
    lastAgent: null,
    lastIntent: null,
    lastGraphKind: null,
    lastCompany: null,
    lastListItems: [],
    lastDraftRef: null,
    lastPeriod: null,
    lastFilter: null,
    pendingClarification: null,
    clarifyCount: 0,
    lastClarifyQuestion: null,
    lastTurnAt: null,
    turnsSinceFocus: 99,
    lastOffer: null,
    recentIntentLabels: [],
  };
  return {
    ...base,
    pendingClarification: { question: ask.question, options: ask.chips.map((c) => c.value) },
    clarifyCount: (base.clarifyCount ?? 0) + 1,
    lastClarifyQuestion: ask.question,
    lastTurnAt: now,
    turnsSinceFocus: 0,
  };
}

/** Clear pending clarification after the user answered or we assumed. */
export function focusAfterClarifyResolved(prev: ConversationFocus | null | undefined): ConversationFocus | null {
  if (!prev) return null;
  return { ...prev, pendingClarification: null };
}
