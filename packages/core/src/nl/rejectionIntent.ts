/**
 * Phase 6 — single source for rejection-review vs one-company coaching vs status reports.
 * Used by the scorer, asksRejectionInsight, and detectGraphRead.
 */
import { parsePeriod } from "../period.ts";
import { findCompanyMention, looksLikePastedLetter, reportsRejection } from "./guards.ts";
import { normalizeText } from "./normalize.ts";
import type { GraphReadKind } from "./types.ts";

export interface RejectionHints {
  companies?: string[];
}

/** REJECTION noun (EN + DE). */
const REJECTION_NOUN =
  /\b(reject\w*|turned[\s-]?down|declin\w*|ghosted|absage\w*|abgelehnt)\b|\b(all my|these|my) no'?s?\b|\ball my nos\b|\bnot (getting|get) interviews\b|\bnobody (hires|invites|calls) me\b|\bmy applications?\b/i;

/** DIAGNOSE / IMPROVE — split patterns (one giant alternation was dropping `learn`). */
function hasDiagnose(t: string): boolean {
  return (
    /\b(improve|better|learn|lesson|pattern|patterns|common|why|reason|wrong|mistake|feedback|review|fewer|problem|verbessern|warum|falsch|muster|gemeinsam|analysiere|analysiere|problem)\b/i.test(
      t,
    ) ||
    /\b(holding me back|not working|go through|get past|woran liegt|woran lag)\b/i.test(t) ||
    /\banalys[ee]|analy[sz]e\b/i.test(t) ||
    /\bwhat (am i|is|was) (doing|going|the problem)\b/i.test(t) ||
    /\bwas war .{0,30}das problem\b/i.test(t) ||
    /\bwhat'?s holding\b/i.test(t)
  );
}

const SELF = /\b(i|i'?m|i'?ve|my|me|ich|mein|meine|mir)\b/i;

const IMPROVE_ARTIFACT = /\bimprove my (cv|resume|lebenslauf|letter|reply|cover)\b|\btweak my cv\b|\bcv tip/i;
const LEARN_NEXT_ONLY =
  /\bwhat should i learn next\b|\blearn next\b|\bwas soll ich als nächstes lernen\b|\bwelche skills fehlen\b|\bskills would help me\b/i;
const FOCUS_SEARCH = /\bwhere should i focus\b|\bwhere to focus\b|\bdepriorit/i;
const INDUSTRY =
  /\b(from which|which) (industr|sector)|\breject\w*.{0,40}(industr|sector)|(industr|sector)\w*.{0,40}reject|\bbranchen.{0,20}absage|\bnos in \w+ than|\bsector has rejected\b|\brejection rates?\b.{0,40}\bversus\b|\bversus\b.{0,40}\brejection|\bcompare .{0,48}rejection rates?\b|\brejection rates?\b.{0,40}\b(retail|saas|fintech|health|software)\b/i;
/** One named company — not "what went wrong with my applications". */
const FROM_COMPANY =
  /\bwhy (was|am) i rejected by\b|\bwhy did \w[\w.-]* reject(?: me)?\b|\bwhy did .{0,40} reject me\b|\bwhat went wrong (?:with|at) (?!my applications)\b|\bcoach me on (that |the )?(last )?rejection\b|\bwarum hat \w+ abgesagt\b|\bwarum hat .{0,40} abgesagt\b/i;
const PERIOD_PROBLEM =
  /\b(what was the problem|was war .{0,40}das problem|woran lag es)\b/i;
const APPS_WENT_WRONG = /\bwhat went wrong with my applications?\b/i;

export type RejectionIntentKind = "review" | "maybe" | "industry" | "from_company" | null;

export interface RejectionIntentResult {
  kind: RejectionIntentKind;
  /** 0–1 confidence for review/maybe. */
  confidence: number;
  company?: string | null;
}

/**
 * Classify rejection-related meaning. Hard negatives (status report, paste, CV improve, learn-next-only,
 * focus search) return null so other intents can win.
 */
export function classifyRejectionIntent(text: string, hints: RejectionHints = {}): RejectionIntentResult {
  const raw = text.trim();
  if (!raw) return { kind: null, confidence: 0 };
  const t = normalizeText(raw);
  const company = findCompanyMention(raw, hints.companies);

  if (looksLikePastedLetter(raw)) return { kind: null, confidence: 0 };

  if (IMPROVE_ARTIFACT.test(t)) return { kind: null, confidence: 0 };
  // Learn-next / tips with a period → Learning Coach (not rejection review).
  if (
    (LEARN_NEXT_ONLY.test(t) || /\btips for\b|\blearn from (last|this|the)\b/i.test(t)) &&
    !/\bfrom my rejection/i.test(t) &&
    !/\bbased on my rejection/i.test(t)
  ) {
    return { kind: null, confidence: 0 };
  }
  if (FOCUS_SEARCH.test(t)) return { kind: null, confidence: 0 };
  // Writing / interview themes are Optimizer / Interview Coach — not rejection clarify.
  if (/\bin my letters?\b|\bwrong in my letters?\b|\bwriting scores?\b/.test(t)) {
    return { kind: null, confidence: 0 };
  }
  if (/\bin my interviews?\b|\bkeeps going wrong in my interviews\b|\bhow did i do in the\b/.test(t) && !REJECTION_NOUN.test(t)) {
    return { kind: null, confidence: 0 };
  }

  // Industry / one-company before status-report hard negative ("was rejected" substrings).
  if (INDUSTRY.test(t) || INDUSTRY.test(raw)) {
    return { kind: "industry", confidence: 0.9, company };
  }

  if (APPS_WENT_WRONG.test(t) || APPS_WENT_WRONG.test(raw)) {
    return { kind: "review", confidence: 0.93, company };
  }

  // Period + problem phrasing (EN/DE) is a cross-application review even without "my".
  if ((PERIOD_PROBLEM.test(t) || PERIOD_PROBLEM.test(raw)) && parsePeriod(raw)) {
    return { kind: "review", confidence: 0.92, company };
  }

  if (FROM_COMPANY.test(t) || FROM_COMPANY.test(raw)) {
    // Require a company (named or hinted) — otherwise treat as review when period/apps present.
    if (company || /\b(?:by|at|bei)\s+[A-ZÄÖÜ][\wÄÖÜäöüß-]+/u.test(raw)) {
      return { kind: "from_company", confidence: 0.9, company };
    }
  }

  if (reportsRejection(raw) && !hasDiagnose(t) && !hasDiagnose(raw)) return { kind: null, confidence: 0 };

  const hasNoun = REJECTION_NOUN.test(t) || REJECTION_NOUN.test(raw);
  const diagnosed = hasDiagnose(t) || hasDiagnose(raw);
  const hasSelf = SELF.test(t) || SELF.test(raw);

  if (hasNoun && diagnosed && (hasSelf || parsePeriod(raw))) {
    if (
      company &&
      !/\b(all|these|my) rejection/i.test(t) &&
      !/\bkeep getting rejected\b/i.test(t) &&
      !/\bunsuccessful applications\b/i.test(t) &&
      !/\bmy applications?\b/i.test(t) &&
      (/\brejected by\b|\babsage (von|bei)\b|\bwhat went wrong (?:at|with)\b/i.test(t) ||
        /\bwhat went wrong at\b/i.test(raw) ||
        /\bwhy did\b.{0,40}\breject/i.test(t) ||
        /\b(by|from|at|bei)\s+\w+/i.test(raw))
    ) {
      return { kind: "from_company", confidence: 0.88, company };
    }
    return { kind: "review", confidence: 0.92, company };
  }

  // Cross-app themes without the word "rejection" ("unsuccessful applications", "keeps repeating").
  if (
    /\bunsuccessful applications\b|\bkeeps? repeating\b|\bwhat keeps repeating\b/i.test(t) &&
    (hasSelf || /\bmy\b|\bacross\b/i.test(t))
  ) {
    return { kind: "review", confidence: 0.9, company };
  }

  // maybe: diagnose + self, no rejection noun
  if (!hasNoun && diagnosed && hasSelf) {
    if (
      /\b(where am i going wrong|what am i doing wrong|what'?s holding me back|why isn'?t it working|woran liegt)\b/i.test(t)
    ) {
      return { kind: "maybe", confidence: 0.55, company };
    }
    if (/\b(going wrong|doing wrong|holding me back|not working)\b/i.test(t)) {
      return { kind: "maybe", confidence: 0.45, company };
    }
  }

  return { kind: null, confidence: 0 };
}

/** True for cross-application rejection insight (review or industry), not status / one-company. */
export function asksRejectionInsight(text: string, hints: RejectionHints = {}): boolean {
  const k = classifyRejectionIntent(text, hints).kind;
  return k === "review" || k === "industry";
}

/** Diagnose-without-rejection-noun: clarify or Nano; only offer review when she has rejections. */
export function maybeRejectionReview(text: string, hints: RejectionHints = {}): boolean {
  return classifyRejectionIntent(text, hints).kind === "maybe";
}

/**
 * Graph read kind — rejection path via classifier; other kinds via registry-aligned patterns
 * (same meanings as INTENT_REGISTRY graph.* entries).
 */
export function detectGraphRead(text: string, hints: RejectionHints = {}): GraphReadKind | null {
  const rej = classifyRejectionIntent(text, hints);
  if (rej.kind === "review") return "whatWentWrong";
  if (rej.kind === "industry") return "rejectionsByIndustry";

  const t = text.trim();
  if (/\bwhere should i focus\b|\bwhere to focus\b|\bdepriorit|\bgetting traction\b/i.test(t)) return "whereToFocus";
  if (
    /\bwhat should i learn next\b|\blearn next\b|\bwhat to learn\b|\bskills would help me\b|\bskill gap\b|\bholding back my search\b|\bwas soll ich als nächstes lernen\b|\bwelche skills fehlen\b|\btips for\b/i.test(
      t,
    ) &&
    !/\bfrom my rejection/i.test(normalizeText(t))
  ) {
    return "whatToLearnNext";
  }
  if (
    /\b(show |everything |what do you know |give me the full history|full history|conversations with).{0,48}(connected to|about|history with|with)\b|\beverything (about|for|on) \b|\bshow me everything connected to\b|\bfull history of my conversations\b/i.test(
      t,
    )
  ) {
    return "everythingForCompany";
  }
  if (
    /\balready applied\b|\bhave i (already )?applied\b|\bis this a repost\b|\bdid i already apply\b|\blooks familiar\b|\bsent an application already\b|\bhave i sent\b/i.test(
      t,
    )
  ) {
    return "alreadyApplied";
  }
  return null;
}
